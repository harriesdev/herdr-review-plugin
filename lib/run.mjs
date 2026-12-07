import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const EXTRA_PATH = [join(homedir(), ".local", "bin"), join(homedir(), "bin"), "/usr/local/bin", "/usr/bin", "/bin"];

export function run(command, args, { cwd, env, timeout = 120000, input } = {}) {
  return new Promise((resolvePromise) => {
    const child = execFile(command, args, {
      cwd,
      timeout,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PATH: [process.env.PATH, ...EXTRA_PATH].filter(Boolean).join(":"), ...env },
    }, (error, stdout, stderr) => {
      resolvePromise({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr: stderr || (error && !stdout ? String(error.message) : "") });
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

export async function runOk(command, args, options) {
  const result = await run(command, args, options);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split("\n").slice(-6).join("\n");
    throw new Error(`${command} ${args[0] ?? ""} failed: ${detail || `exit ${result.code}`}`);
  }
  return result.stdout;
}
