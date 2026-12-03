import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const analyticsDir = path.join(rootDir, "apps", "analytics");

function resolvePythonExecutable() {
  const candidates =
    process.platform === "win32"
      ? [path.join(analyticsDir, ".venv", "Scripts", "python.exe")]
      : [path.join(analyticsDir, ".venv", "bin", "python")];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === "win32" ? "python" : "python3";
}

const mode = process.argv[2] ?? "dev";
const extraArgs = process.argv.slice(3);
const pythonExe = resolvePythonExecutable();

let args;
if (mode === "dev") {
  args = [
    "-m",
    "uvicorn",
    "app.main:app",
    "--reload",
    "--host",
    "0.0.0.0",
    "--port",
    "8000",
    ...extraArgs,
  ];
} else if (mode === "start") {
  args = [
    "-m",
    "uvicorn",
    "app.main:app",
    "--host",
    "0.0.0.0",
    "--port",
    "8000",
    ...extraArgs,
  ];
} else if (mode === "test") {
  args = ["-m", "pytest", ...extraArgs];
} else {
  console.error(`Unknown analytics command mode: ${mode}`);
  process.exit(1);
}

const child = spawn(pythonExe, args, {
  cwd: analyticsDir,
  stdio: "inherit",
});

child.on("error", (err) => {
  console.error(`Failed to launch Python analytics command (${pythonExe}):`, err.message);
  process.exit(1);
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
