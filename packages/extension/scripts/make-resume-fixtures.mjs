// Generates fixtures/profiles/test-persona-resume.{pdf,docx} from the fake persona's plain-text resume.
// PDF: printed by Playwright's Chromium. DOCX: a minimal WordprocessingML package zipped by hand (no deps).
// Run: node packages/extension/scripts/make-resume-fixtures.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { chromium } from "@playwright/test";

const dir = new URL("../../../fixtures/profiles/", import.meta.url);
const text = readFileSync(new URL("test-persona-resume.txt", dir), "utf8").trim();
const lines = text.split("\n");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const isHeading = (l) => /^[A-Z][A-Z &]+$/.test(l) && l.length < 30 && l !== lines[0];

// ---------------- PDF ----------------
const html = `<!doctype html><meta charset="utf-8"><style>
  body{font:11pt/1.35 Helvetica,Arial,sans-serif;margin:0} h1{font-size:18pt;margin:0 0 4pt} h2{font-size:11pt;border-bottom:1px solid #999;margin:12pt 0 4pt}
  p{margin:1pt 0} li{margin:1pt 0}</style>
  ${lines
    .map((l, i) => {
      if (i === 0) return `<h1>${esc(l)}</h1>`;
      if (isHeading(l)) return `<h2>${esc(l)}</h2>`;
      if (l.startsWith("- ")) return `<ul><li>${esc(l.slice(2))}</li></ul>`;
      return l ? `<p>${esc(l)}</p>` : "";
    })
    .join("\n")}`;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
writeFileSync(new URL("test-persona-resume.pdf", dir), await page.pdf({ format: "Letter", margin: { top: "0.6in", bottom: "0.6in", left: "0.7in", right: "0.7in" } }));
await browser.close();

// ---------------- DOCX ----------------
const para = (l, i) => {
  if (!l) return "";
  const bold = i === 0 || isHeading(l);
  const bullet = l.startsWith("- ");
  const t = esc(bullet ? `• ${l.slice(2)}` : l);
  return `<w:p><w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
};
const files = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map(para).join("")}</w:body></w:document>`,
};

/** Minimal ZIP (stored, no compression). */
function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34); c.writeUInt16LE(0, 36);
    c.writeUInt32LE(0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += h.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...local, cd, end]);
}
writeFileSync(new URL("test-persona-resume.docx", dir), zip(files));
console.log("wrote test-persona-resume.pdf and .docx");
