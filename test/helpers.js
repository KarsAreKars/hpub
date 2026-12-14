"use strict";

const zlib = require("node:zlib");
const { crc32 } = require("../src/zip");

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

function writeZip(input) {
  const entries = Array.isArray(input)
    ? input
    : Object.entries(input).map(([name, data]) => ({ name, data }));
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const item of entries) {
    const name = typeof item === "object" && !Array.isArray(item) && !Buffer.isBuffer(item) ? item.name : item[0];
    const raw = typeof item === "object" && !Array.isArray(item) && !Buffer.isBuffer(item) ? item.data : item[1];
    const method = typeof item === "object" && !Array.isArray(item) && !Buffer.isBuffer(item) ? item.method || 0 : 0;
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x6000, 10);
    local.writeUInt16LE(0x5821, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBytes, compressed);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL_SIG, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt16LE(0x6000, 12);
    record.writeUInt16LE(0x5821, 14);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(compressed.length, 20);
    record.writeUInt32LE(data.length, 24);
    record.writeUInt16LE(nameBytes.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([record, nameBytes]));
    offset += local.length + nameBytes.length + compressed.length;
  }

  const centralStart = offset;
  const centralBlock = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBlock.length, 12);
  eocd.writeUInt32LE(centralStart, 16);
  return Buffer.concat([...chunks, centralBlock, eocd]);
}

function bookFiles() {
  const pages = [
    "# Tiny\nAlpha $x+1$ beta.\n",
    "## Method\n$$\ny = \\frac{1}{2}\n$$\n",
    "Gamma.\n",
  ];
  const content = pages.join("");
  let cursor = 0;
  const alignment = pages.map((text, index) => {
    const span = {
      page: index + 1,
      md_char_start: cursor,
      md_char_end: cursor + text.length,
      confidence: 0.95,
      method: "anchored",
    };
    cursor += text.length;
    return span;
  });
  const manifest = {
    format: "hpub/0.1",
    title: "Synthetic Book",
    view_layer: "book.pdf",
    text_layer: "content.md",
    page_count: pages.length,
    alignment,
    spans: alignment.map((span) => ({
      page: span.page,
      md_char_start: span.md_char_start,
      md_char_end: span.md_char_end,
      source: "pdftext",
      confidence: 0.95,
    })),
  };

  const mathStart = content.indexOf("$$");
  const mathEnd = content.indexOf("$$", mathStart + 2) + 2;
  const narration = [
    { meta: { format: 2 } },
    { unit: 0, md_start: 0, md_end: 6, page: 1, kind: "heading", speak: "Tiny" },
    {
      unit: 1,
      md_start: 7,
      md_end: pages[0].length - 1,
      page: 1,
      kind: "inline_math",
      speak: "Alpha x plus one beta.",
    },
    {
      unit: 2,
      md_start: mathStart,
      md_end: mathEnd,
      page: 2,
      kind: "display_eq",
      speak: "Equation: y equals one half.",
      prosody: { pause_after_ms: 200, energy: "normal" },
    },
    {
      unit: 3,
      md_start: content.length - pages[2].length,
      md_end: content.length - 1,
      page: 3,
      kind: "prose",
      speak: "Gamma.",
    },
  ];

  const anchor = (page) => ({
    page,
    md_char_start: alignment[page - 1].md_char_start,
    md_char_end: alignment[page - 1].md_char_end,
  });
  const learning = [
    { meta: { format: "hpub-learning/0.1" } },
    {
      seq: 1,
      event_id: "event-1",
      type: "assert",
      assertion_id: "claim-1",
      occurred_at: "2026-12-14T10:00:00Z",
      statement: "I think x plus one is the key expression.",
      citations: [anchor(1)],
    },
    {
      seq: 2,
      event_id: "event-2",
      type: "correct",
      assertion_id: "claim-1",
      occurred_at: "2026-12-14T10:05:00Z",
      statement: "The method also defines y as one half.",
      citations: [anchor(2)],
    },
    {
      seq: 3,
      event_id: "event-3",
      type: "review",
      assertion_id: "claim-1",
      occurred_at: "2026-12-14T10:06:00Z",
      outcome: "good",
    },
    {
      seq: 4,
      event_id: "event-4",
      type: "retract",
      assertion_id: "claim-1",
      occurred_at: "2026-12-14T10:07:00Z",
    },
  ];

  return {
    "book.pdf": Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n"),
    "content.md": Buffer.from(content, "utf8"),
    "manifest.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    "narration.jsonl": Buffer.from(`${narration.map((record) => JSON.stringify(record)).join("\n")}\n`),
    "learning.jsonl": Buffer.from(`${learning.map((record) => JSON.stringify(record)).join("\n")}\n`),
  };
}

function manifestOf(files) {
  return JSON.parse(files["manifest.json"].toString("utf8"));
}

function putManifest(files, manifest) {
  files["manifest.json"] = Buffer.from(JSON.stringify(manifest, null, 2));
}

function narrationOf(files) {
  return files["narration.jsonl"].toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
}

function putNarration(files, records) {
  files["narration.jsonl"] = Buffer.from(`${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
}

function learningOf(files) {
  return files["learning.jsonl"].toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
}

function putLearning(files, records) {
  files["learning.jsonl"] = Buffer.from(`${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
}

module.exports = {
  writeZip,
  bookFiles,
  manifestOf,
  putManifest,
  narrationOf,
  putNarration,
  learningOf,
  putLearning,
};
