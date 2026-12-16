import type { KeyMapper } from "@applypilot/core";
import { loadConfig } from "./config";
import { openDb } from "./db/db";
import { ollamaMapper } from "./llm";
import { buildServer } from "./server";

const config = loadConfig();
const db = openDb(config.dbPath);
const defaultModel = process.env.APPLYPILOT_MODEL ?? "qwen3:4b";
const mappers = new Map<string, KeyMapper>();
const getMapper = (model = defaultModel) => {
  if (!mappers.has(model)) mappers.set(model, ollamaMapper({ model, ...(process.env.OLLAMA_URL ? { baseUrl: process.env.OLLAMA_URL } : {}) }));
  return { mapper: mappers.get(model)!, model };
};
const app = buildServer({ db, token: config.token, logger: true, getMapper });

await app.listen({ host: config.host, port: config.port });
console.log(`ApplyPilot backend on http://${config.host}:${config.port} (data: ${config.dataDir})`);
console.log(`Extension token is stored in ${config.dataDir}/token`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    void app.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
}
