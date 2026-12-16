import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export interface Config {
  host: "127.0.0.1";
  port: number;
  dataDir: string;
  dbPath: string;
  token: string;
}

/** Per-install secret the extension must send as x-applypilot-token. Created on first start. */
export function loadOrCreateToken(dataDir: string): string {
  const file = join(dataDir, "token");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const token = randomBytes(24).toString("base64url");
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}

export function loadConfig(env = process.env): Config {
  const dataDir = env.APPLYPILOT_DATA_DIR ?? join(REPO_ROOT, ".data");
  mkdirSync(dataDir, { recursive: true });
  return {
    host: "127.0.0.1", // never 0.0.0.0: the backend must not be reachable from the network
    port: Number(env.APPLYPILOT_PORT ?? 4317),
    dataDir,
    dbPath: join(dataDir, "applypilot.db"),
    token: loadOrCreateToken(dataDir),
  };
}
