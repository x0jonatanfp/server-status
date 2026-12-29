import { execFile } from "node:child_process";

export interface ExecResult {
  stdout: string;
  stderr?: string;
}

export interface ExecFileOptions {
  timeout: number;
  input?: string;
  env?: NodeJS.ProcessEnv;
}

export type ExecFileFn = (
  file: string,
  args: string[],
  options: ExecFileOptions,
) => Promise<ExecResult>;

export const defaultExec: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        timeout: options.timeout,
        maxBuffer: 1024 * 1024,
        encoding: "utf8",
        env: options.env ?? process.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { stdout, stderr }));
          return;
        }
        resolve({ stdout, stderr });
      },
    );

    if (options.input !== undefined && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(options.input);
    }
  });

export function stdoutOf(error: unknown): string {
  return streamOf(error, "stdout");
}

export function stderrOf(error: unknown): string {
  return streamOf(error, "stderr");
}

function streamOf(error: unknown, key: "stdout" | "stderr"): string {
  const value = (error as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : "";
}
