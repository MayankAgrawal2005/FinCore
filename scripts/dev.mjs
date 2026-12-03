import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

const services = [
  { name: "frontend", command: npmCmd, args: ["run", "dev:frontend"] },
  { name: "backend", command: npmCmd, args: ["run", "dev:backend"] },
  { name: "analytics", command: process.execPath, args: [path.join(__dirname, "analytics.mjs"), "dev"] },
];

const children = [];
let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[fincore] Received ${signal}, stopping all services...`);
  for (const child of children) {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  }
  setTimeout(() => process.exit(0), 500);
}

for (const service of services) {
  const child = spawn(service.command, service.args, {
    cwd: rootDir,
    stdio: "inherit",
    shell: process.platform === "win32" && service.command.endsWith(".cmd"),
  });

  child.on("exit", (code) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[fincore] Service "${service.name}" exited with code ${code}`);
    }
  });

  children.push(child);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
