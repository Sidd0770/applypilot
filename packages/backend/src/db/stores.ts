import {
  AnswerBankEntrySchema,
  LogEntrySchema,
  ProfileSchema,
  type AnswerBankEntry,
  type LogEntry,
  type Profile,
  type ProfileInput,
} from "@applypilot/shared";
import type { DB } from "./db";

export class ProfileStore {
  constructor(private db: DB) {}

  get(): Profile | null {
    const row = this.db.prepare("SELECT json FROM profile WHERE id = 1").get() as { json: string } | undefined;
    return row ? ProfileSchema.parse(JSON.parse(row.json)) : null;
  }

  /** Validates and replaces the whole profile. Throws ZodError on invalid input. */
  save(input: ProfileInput): Profile {
    const profile = ProfileSchema.parse(input);
    this.db
      .prepare("INSERT INTO profile (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at")
      .run(JSON.stringify(profile), new Date().toISOString());
    return profile;
  }

  delete(): void {
    this.db.prepare("DELETE FROM profile WHERE id = 1").run();
  }

  /** Save (or update) an answer the user approved, so similar questions are filled next time. */
  addAnswer(input: AnswerBankEntry): Profile {
    const profile = this.get();
    if (!profile) throw new Error("no profile");
    const entry = AnswerBankEntrySchema.parse({ ...input, savedAt: input.savedAt ?? new Date().toISOString() });
    const rest = profile.answerBank.filter((a) => a.question.trim().toLowerCase() !== entry.question.trim().toLowerCase());
    return this.save({ ...profile, answerBank: [...rest, entry] });
  }
}

export interface StoredLog {
  id: number;
  createdAt: string;
  entry: ReturnType<typeof LogEntrySchema.parse>;
}

export class LogStore {
  constructor(private db: DB) {}

  add(input: LogEntry): number {
    const e = LogEntrySchema.parse(input);
    const res = this.db
      .prepare(
        "INSERT INTO fill_logs (created_at, url, platform, model, latency_ms, fields_json, proposals_json, final_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        new Date().toISOString(),
        e.url ?? null,
        e.platform ?? null,
        e.model ?? null,
        e.latencyMs ?? null,
        JSON.stringify(e.fields),
        JSON.stringify(e.proposals),
        JSON.stringify(e.final),
      );
    return Number(res.lastInsertRowid);
  }

  list(limit = 50): StoredLog[] {
    const rows = this.db
      .prepare("SELECT * FROM fill_logs ORDER BY id DESC LIMIT ?")
      .all(Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as number,
      createdAt: r.created_at as string,
      entry: LogEntrySchema.parse({
        url: r.url ?? undefined,
        platform: r.platform ?? undefined,
        model: r.model ?? undefined,
        latencyMs: r.latency_ms ?? undefined,
        fields: JSON.parse(r.fields_json as string),
        proposals: JSON.parse(r.proposals_json as string),
        final: JSON.parse(r.final_json as string),
      }),
    }));
  }
}
