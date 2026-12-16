import { loadConfig } from "./config";
import { openDb } from "./db/db";
import { buildServer } from "./server";

const config = loadConfig();
const db = openDb(config.dbPath);
const app = buildServer({ db, token: config.token, logger: true });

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
