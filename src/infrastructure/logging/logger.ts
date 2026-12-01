import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import winston from "winston";

export const DEFAULT_LOG_FILE = "logs/bot.log";

export const DEFAULT_LOG_LEVEL = process.env["VITEST"] ? "silent" : "info";

export interface LoggerOptions {
  logFile?: string | null;
  level?: string;
  console?: boolean;
}

const lineFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ timestamp, level, message, stack }) => {
    const detail = typeof stack === "string" ? `\n${stack}` : "";
    return `${String(timestamp)} ${level} ${String(message)}${detail}`;
  }),
);

export function createLogger(options: LoggerOptions = {}): winston.Logger {
  const logFile = options.logFile === undefined ? DEFAULT_LOG_FILE : options.logFile;
  const level = options.level ?? DEFAULT_LOG_LEVEL;
  const transports: winston.transport[] = [];

  if (logFile) {
    mkdirSync(dirname(logFile), { recursive: true });
    transports.push(new winston.transports.File({ filename: logFile, level }));
  }

  if (options.console ?? logFile === null) {
    transports.push(new winston.transports.Console({ level }));
  }

  return winston.createLogger({ level, format: lineFormat, transports });
}
