import { extractText, getDocumentProxy } from "unpdf";
import mammoth from "mammoth";

export type ResumeFormat = "pdf" | "docx" | "txt";

export function detectFormat(bytes: Uint8Array, filename = "", mime = ""): ResumeFormat {
  // magic bytes beat names: "%PDF" and the ZIP header used by .docx
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "pdf";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "docx"; // ZIP container
  if ((bytes[0] === 0xd0 && bytes[1] === 0xcf) || /\.doc$/i.test(filename) || mime === "application/msword") {
    throw new Error("legacy .doc files are not supported: save as .docx or PDF");
  }
  return "txt";
}

/** Plain text of a resume, locally (PDF.js / mammoth). Lines are trimmed; runs of blank lines collapsed. */
export async function resumeText(bytes: Uint8Array, filename = "", mime = ""): Promise<{ text: string; format: ResumeFormat }> {
  const format = detectFormat(bytes, filename, mime);
  let raw: string;
  if (format === "pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      raw = (await extractText(pdf, { mergePages: true })).text;
    } finally {
      await pdf.loadingTask.destroy();
    }
  } else if (format === "docx") {
    raw = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  } else {
    raw = new TextDecoder("utf-8").decode(bytes);
  }
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]/g, " ")
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < 40) throw new Error("could not read any text from this file (scanned image PDF?)");
  return { text, format };
}
