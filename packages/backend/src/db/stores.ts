import {
  AnswerBankEntrySchema,
  LogEntrySchema,
  ProfileSchema,
  type AnswerBankEntry,
  type LogEntry,
  type Profile,
  type ProfileInput,
} from "@applypilot/shared";
import { randomUUID } from "node:crypto";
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

export const DOCUMENT_KINDS = ["resume", "coverLetter", "transcript"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export interface StoredDocument {
  id: string;
  kind: DocumentKind;
  filename: string;
  mime: string;
  bytes: Buffer;
}

export class DocumentStore {
  constructor(
    private db: DB,
    private profiles: ProfileStore,
  ) {}

  /** Stores the file and points profile.documents[kind] at it (replacing any previous one). */
  put(kind: DocumentKind, filename: string, mime: string, bytes: Buffer): StoredDocument {
    const profile = this.profiles.get();
    if (!profile) throw Object.assign(new Error("create a profile first"), { statusCode: 409 });
    const id = randomUUID();
    const previous = profile.documents[kind]?.id;
    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO documents (id, kind, filename, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, kind, filename, mime, bytes, new Date().toISOString());
      if (previous) this.db.prepare("DELETE FROM documents WHERE id = ?").run(previous);
      this.profiles.save({ ...profile, documents: { ...profile.documents, [kind]: { id, filename, mime } } });
    })();
    return { id, kind, filename, mime, bytes };
  }

  get(id: string): StoredDocument | null {
    const row = this.db.prepare("SELECT id, kind, filename, mime, bytes FROM documents WHERE id = ?").get(id) as StoredDocument | undefined;
    return row ?? null;
  }
}
