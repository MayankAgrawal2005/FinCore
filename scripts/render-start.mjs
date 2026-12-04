import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function resolvePythonExecutable() {
  const candidates = [
    path.join(repoRoot, "apps", "analytics", ".venv", "bin", "python"),
    path.join(repoRoot, "apps", "analytics", ".venv", "Scripts", "python.exe"),
    "python3",
    "python",
  ];
  for (const candidate of candidates) {
    if (candidate === "python3" || candidate === "python" || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "python3";
}

async function waitForAnalyticsReady(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        return true;
      }
    } catch {
      // Analytics still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const analyticsPort = process.env.ANALYTICS_PORT || "8000";
const analyticsHealthUrl = `http://127.0.0.1:${analyticsPort}/health`;
const backendPort = process.env.PORT || "10000";

const children = new Map();
let shuttingDown = false;
let workerRestartCount = 0;
let lastWorkerStartAt = Date.now();

function spawnManaged(name, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd || repoRoot,
    env: { ...process.env, ...(options.env || {}) },
    stdio: "inherit",
  });
  children.set(name, child);
  return child;
}

function stopAll(exitCode) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  for (const [name, child] of children.entries()) {
    if (!child.killed && child.exitCode === null) {
      console.log(`[render-start] Stopping ${name} (SIGTERM)`);
      child.kill("SIGTERM");
    }
  }

  const deadlineTimer = setTimeout(() => {
    for (const [name, child] of children.entries()) {
      if (child.exitCode === null) {
        console.warn(`[render-start] Force-killing ${name} (SIGKILL)`);
        child.kill("SIGKILL");
      }
    }
    process.exit(exitCode);
  }, 9_000);
  deadlineTimer.unref();

  const waitLoop = setInterval(() => {
    const alive = Array.from(children.values()).some((c) => c.exitCode === null);
    if (!alive) {
      clearInterval(waitLoop);
      clearTimeout(deadlineTimer);
      process.exit(exitCode);
    }
  }, 150);
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function main() {
  const pythonBin = resolvePythonExecutable();
  console.log(`[render-start] Starting FastAPI analytics privately on 127.0.0.1:${analyticsPort}`);

  const analyticsChild = spawnManaged(
    "analytics",
    pythonBin,
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", analyticsPort, "--workers", "1"],
    {
      cwd: path.join(repoRoot, "apps", "analytics"),
      env: {
        APP_ENV: process.env.APP_ENV || (process.env.NODE_ENV === "production" ? "production" : "development"),
        HOST: "127.0.0.1",
        PORT: analyticsPort,
        FASTAPI_OTEL_AUTO_CONFIGURE: "false",
        OTEL_SDK_DISABLED: "true",
      },
    }
  );

  analyticsChild.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(`[render-start] Analytics exited unexpectedly (code=${code}, signal=${signal})`);
      stopAll(1);
    }
  });

  const analyticsReady = await waitForAnalyticsReady(analyticsHealthUrl);
  if (!analyticsReady && !shuttingDown) {
    console.warn("[render-start] Analytics readiness timed out during boot; starting Express anyway");
  }

  console.log(`[render-start] Starting Express Core API on 0.0.0.0:${backendPort}`);
  const backendChild = spawnManaged(
    "backend",
    "node",
    ["apps/backend/dist/server.js"],
    {
      cwd: repoRoot,
      env: {
        PORT: backendPort,
        ANALYTICS_SERVICE_URL: process.env.ANALYTICS_SERVICE_URL || `http://127.0.0.1:${analyticsPort}`,
      },
    }
  );

  backendChild.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(`[render-start] Express backend exited unexpectedly (code=${code}, signal=${signal})`);
      stopAll(1);
    }
  });

  function launchWorker() {
    if (shuttingDown) return;
    lastWorkerStartAt = Date.now();
    console.log("[render-start] Starting BullMQ notification & hold-expiration worker");
    const workerChild = spawnManaged("worker", "node", ["apps/backend/dist/workers/worker.js"], {
      cwd: repoRoot,
    });

    workerChild.on("exit", (code, signal) => {
      if (shuttingDown) return;
      const uptimeMs = Date.now() - lastWorkerStartAt;
      if (uptimeMs > 60_000) {
        workerRestartCount = 0;
      }
      workerRestartCount += 1;
      console.error(
        `[render-start] Worker exited unexpectedly (code=${code}, signal=${signal}, attempt=${workerRestartCount}); keeping Express API alive`
      );
      if (workerRestartCount <= 5) {
        setTimeout(() => launchWorker(), Math.min(30_000, workerRestartCount * 5_000)).unref();
      }
    });
  }

  launchWorker();
}

main().catch((err) => {
  console.error(`[render-start] Fatal startup error: ${err instanceof Error ? err.message : String(err)}`);
  stopAll(1);
});
