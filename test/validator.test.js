"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { validateHpub, validateHpubFile } = require("../src/validator");
const {
  writeZip,
  bookFiles,
  manifestOf,
  putManifest,
  narrationOf,
  putNarration,
  learningOf,
  putLearning,
} = require("./helpers");

function codes(report) {
  return report.errors.map((error) => error.code);
}

function validBook(level = "read") {
  return validateHpub(writeZip(bookFiles()), { level });
}

test("the supplied fixture.hpub is Read-conformant", () => {
  const fixture = path.join(__dirname, "..", "fixture.hpub");
  const report = validateHpubFile(fixture, { level: "read" });
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
  assert.equal(report.achievedLevel, "read");
  assert.equal(report.book.title, "Tiny Book");
  assert.equal(report.book.pageCount, 3);
  assert.match(report.book.pdfSha256, /^[0-9a-f]{64}$/);
});

test("Read accepts current optional metadata and unknown extra entries", () => {
  const report = validBook();
  assert.equal(report.valid, true);
  const files = bookFiles();
  files["misconceptions.json"] = Buffer.from("[]");
  files["assets/diagram.png"] = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  assert.equal(validateHpub(writeZip(files)).valid, true);
});

test("deflated entries are supported without dependencies", () => {
  const entries = Object.entries(bookFiles()).map(([name, data]) => ({ name, data, method: 8 }));
  const report = validateHpub(writeZip(entries), { level: "learn" });
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
});

test("null/null and reversed quarantined spans remain valid Read states", () => {
  const files = bookFiles();
  const content = files["content.md"].toString("utf8");
  const manifest = manifestOf(files);
  manifest.alignment = [
    { page: 1, md_char_start: null, md_char_end: null, method: "unmatched" },
    { page: 2, md_char_start: 8, md_char_end: 4, method: "interpolated" },
    { page: 3, md_char_start: 4, md_char_end: content.length, method: "anchored" },
  ];
  delete manifest.spans;
  putManifest(files, manifest);
  const report = validateHpub(writeZip(files));
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
});

test("UTF-16 offsets, not UTF-8 bytes or code-point counts, are authoritative", () => {
  const files = bookFiles();
  const content = "A 😀 B\n";
  files["content.md"] = Buffer.from(content);
  const manifest = manifestOf(files);
  manifest.page_count = 1;
  manifest.alignment = [{ page: 1, md_char_start: 0, md_char_end: content.length }];
  manifest.spans = [{ page: 1, md_char_start: 0, md_char_end: content.length, source: "pdftext", confidence: 1 }];
  putManifest(files, manifest);
  assert.equal(content.length, 7);
  assert.equal(Buffer.byteLength(content), 9);
  assert.equal(validateHpub(writeZip(files)).valid, true);

  manifest.alignment[0].md_char_end = Buffer.byteLength(content);
  putManifest(files, manifest);
  const report = validateHpub(writeZip(files));
  assert.ok(codes(report).includes("alignment_bounds"));
});

test("Read rejects a missing declared page even though the legacy runtime is lenient", () => {
  const files = bookFiles();
  const manifest = manifestOf(files);
  manifest.alignment.pop();
  putManifest(files, manifest);
  const report = validateHpub(writeZip(files));
  assert.equal(report.valid, false);
  assert.ok(codes(report).includes("missing_page"));
});

const malformedReadCases = [
  {
    name: "missing required entry",
    code: "missing_entry",
    mutate(files) { delete files["content.md"]; },
  },
  {
    name: "malformed manifest JSON",
    code: "invalid_json",
    mutate(files) { files["manifest.json"] = Buffer.from("{"); },
  },
  {
    name: "wrong format",
    code: "format",
    mutate(files) { const m = manifestOf(files); m.format = "hpub/9.9"; putManifest(files, m); },
  },
  {
    name: "blank title",
    code: "title",
    mutate(files) { const m = manifestOf(files); m.title = "  "; putManifest(files, m); },
  },
  {
    name: "bad page count",
    code: "page_count",
    mutate(files) { const m = manifestOf(files); m.page_count = 0; putManifest(files, m); },
  },
  {
    name: "empty alignment",
    code: "alignment",
    mutate(files) { const m = manifestOf(files); m.alignment = []; putManifest(files, m); },
  },
  {
    name: "out of range page",
    code: "alignment_page",
    mutate(files) { const m = manifestOf(files); m.alignment[0].page = 4; putManifest(files, m); },
  },
  {
    name: "duplicate page",
    code: "duplicate_page",
    mutate(files) { const m = manifestOf(files); m.alignment[1].page = 1; putManifest(files, m); },
  },
  {
    name: "mixed null span",
    code: "mixed_null_span",
    mutate(files) { const m = manifestOf(files); m.alignment[0].md_char_end = null; putManifest(files, m); },
  },
  {
    name: "negative offset",
    code: "alignment_offsets",
    mutate(files) { const m = manifestOf(files); m.alignment[0].md_char_start = -1; putManifest(files, m); },
  },
  {
    name: "fractional offset",
    code: "alignment_offsets",
    mutate(files) { const m = manifestOf(files); m.alignment[0].md_char_start = 0.5; putManifest(files, m); },
  },
  {
    name: "end beyond content",
    code: "alignment_bounds",
    mutate(files) { const m = manifestOf(files); m.alignment[2].md_char_end += 1; putManifest(files, m); },
  },
  {
    name: "non-monotonic ordinary spans",
    code: "alignment_monotonic",
    mutate(files) {
      const m = manifestOf(files);
      m.alignment[0].md_char_start = 1;
      m.alignment[1].md_char_start = 0;
      putManifest(files, m);
    },
  },
  {
    name: "bad PDF signature",
    code: "pdf_signature",
    mutate(files) { files["book.pdf"] = Buffer.from("not a PDF"); },
  },
  {
    name: "invalid UTF-8 Markdown",
    code: "invalid_utf8",
    mutate(files) { files["content.md"] = Buffer.from([0xc3, 0x28]); },
  },
  {
    name: "invalid present provenance",
    code: "provenance_confidence",
    mutate(files) { const m = manifestOf(files); m.spans[0].confidence = 2; putManifest(files, m); },
  },
];

for (const item of malformedReadCases) {
  test(`Read rejects ${item.name}`, () => {
    const files = bookFiles();
    item.mutate(files);
    const report = validateHpub(writeZip(files));
    assert.equal(report.valid, false, JSON.stringify(report.errors));
    assert.ok(codes(report).includes(item.code), JSON.stringify(report.errors));
  });
}

test("ZIP path traversal and duplicate entries are rejected", () => {
  const traversal = bookFiles();
  traversal["../outside.txt"] = "no";
  assert.ok(codes(validateHpub(writeZip(traversal))).includes("zip"));

  const entries = Object.entries(bookFiles());
  entries.push(["content.md", "replacement"]);
  const report = validateHpub(writeZip(entries));
  assert.equal(report.valid, false);
  assert.match(report.errors[0].message, /Duplicate ZIP entry/);
});

test("ZIP CRC corruption is rejected", () => {
  const archive = writeZip(bookFiles());
  const marker = Buffer.from("Synthetic Book");
  const offset = archive.indexOf(marker);
  assert.notEqual(offset, -1);
  archive[offset] ^= 1;
  const report = validateHpub(archive);
  assert.equal(report.valid, false);
  assert.equal(report.errors[0].code, "zip");
  assert.match(report.errors[0].message, /CRC mismatch/);
});

test("common credential files and private-key blocks are rejected", () => {
  const files = bookFiles();
  files[".env"] = "EXAMPLE=value";
  assert.ok(codes(validateHpub(writeZip(files))).includes("secret_filename"));
  delete files[".env"];
  files["notes.txt"] = "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----";
  assert.ok(codes(validateHpub(writeZip(files))).includes("private_key"));
});

test("Narrate accepts current format-2 spoken units and safe math", () => {
  const report = validBook("narrate");
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
  assert.equal(report.achievedLevel, "narrate");
});

test("Narrate requires the sidecar but Read does not", () => {
  const files = bookFiles();
  delete files["narration.jsonl"];
  delete files["learning.jsonl"];
  assert.equal(validateHpub(writeZip(files), { level: "read" }).valid, true);
  const report = validateHpub(writeZip(files), { level: "narrate" });
  assert.equal(report.valid, false);
  assert.ok(codes(report).includes("missing_narration"));
  assert.equal(report.achievedLevel, "read");
});

const malformedNarrationCases = [
  {
    name: "wrong header",
    code: "narration_header",
    mutate(records) { records[0].meta.format = 1; },
  },
  {
    name: "non-contiguous units",
    code: "narration_sequence",
    mutate(records) { records[2].unit = 8; },
  },
  {
    name: "out-of-bounds source",
    code: "narration_bounds",
    mutate(records) { records[1].md_end = 10000; },
  },
  {
    name: "wrong page mapping",
    code: "narration_page",
    mutate(records) { records[1].page = null; },
  },
  {
    name: "missing speech",
    code: "narration_speech",
    mutate(records) { delete records[1].speak; },
  },
  {
    name: "raw TeX speech",
    code: "unsafe_spoken_math",
    mutate(records) { records[3].speak = "y = \\frac{1}{2}"; },
  },
  {
    name: "any raw TeX command in speech",
    code: "unsafe_spoken_math",
    mutate(records) { records[2].speak = "x plus \\alpha"; },
  },
  {
    name: "raw TeX superscript in speech",
    code: "unsafe_spoken_math",
    mutate(records) { records[2].speak = "x^2"; },
  },
  {
    name: "math source without math",
    code: "narration_math_source",
    mutate(records) { records[2].md_start = 0; records[2].md_end = 6; },
  },
];

for (const item of malformedNarrationCases) {
  test(`Narrate rejects ${item.name}`, () => {
    const files = bookFiles();
    const records = narrationOf(files);
    item.mutate(records);
    putNarration(files, records);
    const report = validateHpub(writeZip(files), { level: "narrate" });
    assert.equal(report.valid, false);
    assert.ok(codes(report).includes(item.code), JSON.stringify(report.errors));
  });
}

test("Learn validates exact citations, provenance, and replayable memory", () => {
  const report = validBook("learn");
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
  assert.equal(report.achievedLevel, "learn");
});

test("Learn rejects approximate citations and missing provenance", () => {
  const files = bookFiles();
  const learning = learningOf(files);
  learning[1].citations[0].md_char_end += 1;
  putLearning(files, learning);
  let report = validateHpub(writeZip(files), { level: "learn" });
  assert.ok(codes(report).includes("citation_anchor"));
  assert.ok(codes(report).includes("citation_provenance"));

  const withoutProvenance = bookFiles();
  const manifest = manifestOf(withoutProvenance);
  delete manifest.spans;
  putManifest(withoutProvenance, manifest);
  report = validateHpub(writeZip(withoutProvenance), { level: "learn" });
  assert.equal(report.valid, false);
  assert.ok(codes(report).includes("citation_provenance"));
});

test("Learn rejects sequence gaps, duplicate IDs, dangling references, and events after retraction", () => {
  const files = bookFiles();
  const learning = learningOf(files);
  learning[2].seq = 9;
  learning[2].event_id = "event-1";
  learning[3].assertion_id = "never-introduced";
  learning.push({
    seq: 5,
    event_id: "event-5",
    type: "review",
    assertion_id: "claim-1",
    occurred_at: "2026-12-14T10:08:00Z",
    outcome: "good",
  });
  putLearning(files, learning);
  const report = validateHpub(writeZip(files), { level: "learn" });
  const actual = codes(report);
  for (const code of ["learning_sequence", "learning_duplicate_event", "learning_reference"]) {
    assert.ok(actual.includes(code), JSON.stringify(report.errors));
  }
  assert.equal(actual.filter((code) => code === "learning_reference").length, 2);
});

test("Learn failure still reports a valid lower achieved profile", () => {
  const files = bookFiles();
  delete files["learning.jsonl"];
  const report = validateHpub(writeZip(files), { level: "learn" });
  assert.equal(report.valid, false);
  assert.equal(report.achievedLevel, "narrate");
  assert.ok(codes(report).includes("missing_learning"));
});
