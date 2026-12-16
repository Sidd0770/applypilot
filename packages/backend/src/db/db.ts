import Database from "better-sqlite3";

export type DB = Database.Database;

/** Ordered migrations; index + 1 = schema version stored in PRAGMA user_version. */
const MIGRATIONS: string[] = [
  `CREATE TABLE profile (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     json TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE documents (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     filename TEXT NOT NULL,
     mime TEXT NOT NULL,
     bytes BLOB NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE fill_logs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     created_at TEXT NOT NULL,
     url TEXT,
     platform TEXT,
     model TEXT,
     latency_ms REAL,
     fields_json TEXT NOT NULL,
     proposals_json TEXT NOT NULL,
     final_json TEXT NOT NULL
   );`,
];

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}
