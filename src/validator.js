"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const { readZip, ZipError } = require("./zip");
const validateEnvelopes = require("./envelopes");

const LEVELS = new Set(["read", "narrate", "learn"]);
const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const INVALID_JSON = Symbol("INVALID_JSON");
const PRIVATE_KEY_PATTERN = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/;
const SECRET_FILENAMES = new Set([
  ".env",
  "credentials.json",
  "secrets.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
]);

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOffset(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_SAFE_INTEGER;
}

function isOrdinarySpan(span) {
  return isObject(span) && isOffset(span.md_char_start) && isOffset(span.md_char_end) && span.md_char_end >= span.md_char_start;
}

function decodeUtf8(entry, label, errors) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(entry.data);
  } catch {
    errors.push({ code: "invalid_utf8", path: label, message: `${label} must be well-formed UTF-8` });
    return null;
  }
}

function parseJson(text, label, errors) {
  try {
    return JSON.parse(text);
  } catch (error) {
    errors.push({ code: "invalid_json", path: label, message: `${label} is not valid JSON: ${error.message}` });
    return INVALID_JSON;
  }
}

function parseJsonLines(text, label, errors) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0) {
    errors.push({ code: "empty_jsonl", path: label, message: `${label} must contain a header and records` });
    return null;
  }
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim()) {
      errors.push({ code: "blank_jsonl_line", path: `${label}:${index + 1}`, message: "Blank JSONL lines are not permitted (except the final newline)" });
      return null;
    }
    const record = parseJson(lines[index], `${label}:${index + 1}`, errors);
    if (record === INVALID_JSON) return null;
    if (!isObject(record)) {
      errors.push({ code: "jsonl_record_type", path: `${label}:${index + 1}`, message: "Each JSONL line must be a JSON object" });
      return null;
    }
    records.push(record);
  }
  return records;
}

function checkSecretGuardrails(files, errors) {
  for (const [name, entry] of files) {
    const basename = name.split("/").at(-1).toLowerCase();
    if (SECRET_FILENAMES.has(basename)) {
      errors.push({ code: "secret_filename", path: name, message: `Credential-like entry must not be packaged: ${name}` });
    }
    if (name !== "book.pdf" && PRIVATE_KEY_PATTERN.test(entry.data.toString("latin1"))) {
      errors.push({ code: "private_key", path: name, message: `Private-key material must not be packaged: ${name}` });
    }
  }
}

function validateProvenance(manifest, contentLength, pageCount, errors) {
  if (manifest.spans === undefined) return;
  if (!Array.isArray(manifest.spans)) {
    errors.push({ code: "provenance_type", path: "manifest.json:spans", message: "manifest.spans must be an array when present" });
    return;
  }
  for (let index = 0; index < manifest.spans.length; index += 1) {
    const span = manifest.spans[index];
    const path = `manifest.json:spans[${index}]`;
    if (!isObject(span)) {
      errors.push({ code: "provenance_type", path, message: "Provenance span must be an object" });
      continue;
    }
    if (!Number.isSafeInteger(span.page) || span.page < 1 || span.page > pageCount) {
      errors.push({ code: "provenance_page", path: `${path}.page`, message: `Provenance page must be an integer in 1..${pageCount}` });
    }
    if (!isOffset(span.md_char_start) || !isOffset(span.md_char_end)) {
      errors.push({ code: "provenance_offsets", path, message: "Provenance offsets must be non-negative safe integers" });
    } else if (span.md_char_end < span.md_char_start || span.md_char_end > contentLength) {
      errors.push({ code: "provenance_bounds", path, message: `Provenance span must be ordered and within 0..${contentLength}` });
    }
    if (typeof span.source !== "string" || !span.source.trim()) {
      errors.push({ code: "provenance_source", path: `${path}.source`, message: "Provenance source is required and must be non-empty" });
    }
    if (typeof span.confidence !== "number" || !Number.isFinite(span.confidence) || span.confidence < 0 || span.confidence > 1) {
      errors.push({ code: "provenance_confidence", path: `${path}.confidence`, message: "Provenance confidence must be a number in [0,1]" });
    }
  }
}

function validateRead(files, errors) {
  checkSecretGuardrails(files, errors);
  for (const required of ["book.pdf", "content.md", "manifest.json"]) {
    if (!files.has(required)) {
      errors.push({ code: "missing_entry", path: required, message: `Missing required hpub entry: ${required}` });
    }
  }
  if (!files.has("book.pdf") || !files.has("content.md") || !files.has("manifest.json")) return null;

  const pdf = files.get("book.pdf").data;
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    errors.push({ code: "pdf_signature", path: "book.pdf", message: "book.pdf does not begin with %PDF-" });
  }

  const content = decodeUtf8(files.get("content.md"), "content.md", errors);
  const manifestText = decodeUtf8(files.get("manifest.json"), "manifest.json", errors);
  if (content === null || manifestText === null) return { content, manifest: null };
  const manifest = parseJson(manifestText, "manifest.json", errors);
  if (manifest === INVALID_JSON) return { content, manifest: null };
  if (!isObject(manifest)) {
    errors.push({ code: "manifest_type", path: "manifest.json", message: "manifest.json must contain a JSON object" });
    return { content, manifest: null };
  }

  if (manifest.format !== "hpub/0.1") {
    errors.push({ code: "format", path: "manifest.json:format", message: "format must be exactly hpub/0.1" });
  }
  if (typeof manifest.title !== "string" || !manifest.title.trim()) {
    errors.push({ code: "title", path: "manifest.json:title", message: "title is required and must be non-empty" });
  }
  if (manifest.view_layer !== "book.pdf") {
    errors.push({ code: "view_layer", path: "manifest.json:view_layer", message: "view_layer must be book.pdf" });
  }
  if (manifest.text_layer !== "content.md") {
    errors.push({ code: "text_layer", path: "manifest.json:text_layer", message: "text_layer must be content.md" });
  }
  if (!Number.isSafeInteger(manifest.page_count) || manifest.page_count < 1) {
    errors.push({ code: "page_count", path: "manifest.json:page_count", message: "page_count must be a positive safe integer" });
  }
  if (!Array.isArray(manifest.alignment) || manifest.alignment.length === 0) {
    errors.push({ code: "alignment", path: "manifest.json:alignment", message: "alignment must be a non-empty array" });
    return { content, manifest };
  }

  const pageCount = Number.isSafeInteger(manifest.page_count) && manifest.page_count > 0 ? manifest.page_count : 0;
  const seenPages = new Set();
  let previousStart = -1;
  const contentLength = content.length;

  for (let index = 0; index < manifest.alignment.length; index += 1) {
    const span = manifest.alignment[index];
    const path = `manifest.json:alignment[${index}]`;
    if (!isObject(span)) {
      errors.push({ code: "alignment_type", path, message: "Alignment span must be an object" });
      continue;
    }
    if (!Number.isSafeInteger(span.page) || span.page < 1 || (pageCount && span.page > pageCount)) {
      errors.push({ code: "alignment_page", path: `${path}.page`, message: `Alignment page must be an integer in 1..${pageCount || "page_count"}` });
    } else if (seenPages.has(span.page)) {
      errors.push({ code: "duplicate_page", path: `${path}.page`, message: `Duplicate alignment for page ${span.page}` });
    } else {
      seenPages.add(span.page);
    }

    const start = span.md_char_start;
    const end = span.md_char_end;
    if (start === null || end === null) {
      if (start !== null || end !== null) {
        errors.push({ code: "mixed_null_span", path, message: "md_char_start and md_char_end must both be null or both be numeric" });
      }
    } else if (!isOffset(start) || !isOffset(end)) {
      errors.push({ code: "alignment_offsets", path, message: "Numeric offsets must be non-negative safe integers" });
    } else if (end < start) {
      // Current hpub.cjs quarantines this state. It is not an anchor.
    } else {
      if (end > contentLength) {
        errors.push({ code: "alignment_bounds", path, message: `Span end ${end} exceeds content.md UTF-16 length ${contentLength}` });
      }
      if (start < previousStart) {
        errors.push({ code: "alignment_monotonic", path, message: `Ordinary alignment starts must be nondecreasing (${start} follows ${previousStart})` });
      }
      previousStart = start;
    }

    if (span.confidence !== undefined && (typeof span.confidence !== "number" || !Number.isFinite(span.confidence) || span.confidence < 0 || span.confidence > 1)) {
      errors.push({ code: "alignment_confidence", path: `${path}.confidence`, message: "Alignment confidence must be a number in [0,1]" });
    }
  }

  if (pageCount) {
    for (let page = 1; page <= pageCount; page += 1) {
      if (!seenPages.has(page)) {
        errors.push({ code: "missing_page", path: "manifest.json:alignment", message: `Missing alignment record for declared page ${page}` });
      }
    }
  }
  validateProvenance(manifest, contentLength, pageCount, errors);
  return { content, manifest };
}

function currentPageMapper(alignment) {
  const spans = alignment
    .filter((span) => isOrdinarySpan(span))
    .slice()
    .sort((a, b) => a.md_char_start - b.md_char_start);
  return (offset) => {
    let best = null;
    for (const span of spans) {
      if (span.md_char_start <= offset) best = span.page;
      else break;
    }
    return best;
  };
}

function validateNarration(files, context, errors) {
  if (!files.has("narration.jsonl")) {
    errors.push({ code: "missing_narration", path: "narration.jsonl", message: "Narrate and Learn require narration.jsonl" });
    return;
  }
  const text = decodeUtf8(files.get("narration.jsonl"), "narration.jsonl", errors);
  if (text === null) return;
  const records = parseJsonLines(text, "narration.jsonl", errors);
  if (!records) return;
  if (!isObject(records[0].meta) || records[0].meta.format !== 2) {
    errors.push({ code: "narration_header", path: "narration.jsonl:1", message: "First narration line must contain meta.format = 2" });
  }
  if (records.length < 2) {
    errors.push({ code: "empty_narration", path: "narration.jsonl", message: "Narration must contain at least one spoken unit" });
    return;
  }

  const { content, manifest } = context;
  const pageFor = currentPageMapper(manifest.alignment);
  const kinds = new Set(["prose", "inline_math", "display_eq", "heading", "skip"]);
  for (let index = 1; index < records.length; index += 1) {
    const unit = records[index];
    const path = `narration.jsonl:${index + 1}`;
    if (unit.unit !== index - 1) {
      errors.push({ code: "narration_sequence", path: `${path}.unit`, message: `unit must be ${index - 1}` });
    }
    if (!isOffset(unit.md_start) || !isOffset(unit.md_end) || unit.md_end <= unit.md_start || unit.md_end > content.length) {
      errors.push({ code: "narration_bounds", path, message: `Narration requires 0 <= md_start < md_end <= ${content.length}` });
      continue;
    }
    if (!kinds.has(unit.kind)) {
      errors.push({ code: "narration_kind", path: `${path}.kind`, message: "Unknown narration kind" });
    }
    if (unit.page !== pageFor(unit.md_start)) {
      errors.push({ code: "narration_page", path: `${path}.page`, message: `page ${JSON.stringify(unit.page)} does not match the current page mapper result ${JSON.stringify(pageFor(unit.md_start))}` });
    }
    if (unit.kind !== "skip" && (typeof unit.speak !== "string" || !unit.speak.trim())) {
      errors.push({ code: "narration_speech", path: `${path}.speak`, message: "Every non-skip unit requires non-empty speak text" });
    }
    if (unit.speak !== undefined) {
      if (typeof unit.speak !== "string") {
        errors.push({ code: "narration_speech_type", path: `${path}.speak`, message: "speak must be a string" });
      } else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(unit.speak)) {
        errors.push({ code: "narration_control", path: `${path}.speak`, message: "speak contains a prohibited control character" });
      }
    }
    if (unit.kind === "inline_math" || unit.kind === "display_eq") {
      const source = content.slice(unit.md_start, unit.md_end);
      if (!/\$\$[\s\S]*\$\$|\$[^$\r\n]+\$/.test(source)) {
        errors.push({ code: "narration_math_source", path, message: "Math narration source span must contain the represented $ math" });
      }
      if (typeof unit.speak === "string" && /[$\\{}^_]/.test(unit.speak)) {
        errors.push({ code: "unsafe_spoken_math", path: `${path}.speak`, message: "Spoken math must be verbalized, not raw TeX" });
      }
    }
    if (unit.prosody !== undefined) {
      if (!isObject(unit.prosody)) {
        errors.push({ code: "narration_prosody", path: `${path}.prosody`, message: "prosody must be an object" });
      } else {
        for (const key of ["pause_before_ms", "pause_after_ms"]) {
          if (unit.prosody[key] !== undefined && (typeof unit.prosody[key] !== "number" || !Number.isFinite(unit.prosody[key]) || unit.prosody[key] < 0)) {
            errors.push({ code: "narration_prosody", path: `${path}.prosody.${key}`, message: `${key} must be a non-negative number` });
          }
        }
        if (unit.prosody.energy !== undefined && !["normal", "lowered"].includes(unit.prosody.energy)) {
          errors.push({ code: "narration_prosody", path: `${path}.prosody.energy`, message: "energy must be normal or lowered" });
        }
      }
    }
  }
}

function exactCitationAnchor(citation, alignment) {
  return alignment.some((span) =>
    isOrdinarySpan(span) &&
    span.md_char_end > span.md_char_start &&
    span.page === citation.page &&
    span.md_char_start === citation.md_char_start &&
    span.md_char_end === citation.md_char_end
  );
}

function hasProvenance(citation, provenance) {
  return Array.isArray(provenance) && provenance.some((span) =>
    isObject(span) &&
    span.page === citation.page &&
    isOrdinarySpan(span) &&
    span.md_char_start <= citation.md_char_start &&
    span.md_char_end >= citation.md_char_end &&
    typeof span.source === "string" && span.source.trim() &&
    typeof span.confidence === "number" && span.confidence >= 0 && span.confidence <= 1
  );
}

function validTimestamp(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value));
}

function validateLearning(files, context, errors) {
  if (!files.has("learning.jsonl")) {
    errors.push({ code: "missing_learning", path: "learning.jsonl", message: "Learn requires the proposed learning.jsonl sidecar" });
    return;
  }
  const text = decodeUtf8(files.get("learning.jsonl"), "learning.jsonl", errors);
  if (text === null) return;
  const records = parseJsonLines(text, "learning.jsonl", errors);
  if (!records) return;
  const header = records[0];
  if (!isObject(header.meta) || header.meta.format !== "hpub-learning/0.1" || Object.keys(header).some((key) => key !== "meta") || Object.keys(header.meta).some((key) => key !== "format")) {
    errors.push({ code: "learning_header", path: "learning.jsonl:1", message: "First learning line must contain only meta.format = hpub-learning/0.1" });
  }
  if (records.length < 2) {
    errors.push({ code: "empty_learning", path: "learning.jsonl", message: "Learning stream must contain at least one event" });
    return;
  }

  const eventIds = new Set();
  const assertions = new Map();
  const commonKeys = ["seq", "event_id", "type", "assertion_id", "occurred_at"];
  const allowedByType = {
    assert: new Set([...commonKeys, "statement", "citations"]),
    correct: new Set([...commonKeys, "statement", "citations"]),
    retract: new Set(commonKeys),
    review: new Set([...commonKeys, "outcome"]),
  };

  for (let index = 1; index < records.length; index += 1) {
    const event = records[index];
    const path = `learning.jsonl:${index + 1}`;
    if (event.seq !== index) {
      errors.push({ code: "learning_sequence", path: `${path}.seq`, message: `seq must be ${index}` });
    }
    if (typeof event.event_id !== "string" || !event.event_id.trim()) {
      errors.push({ code: "learning_event_id", path: `${path}.event_id`, message: "event_id must be a non-empty string" });
    } else if (eventIds.has(event.event_id)) {
      errors.push({ code: "learning_duplicate_event", path: `${path}.event_id`, message: `Duplicate event_id ${event.event_id}` });
    } else {
      eventIds.add(event.event_id);
    }
    if (typeof event.assertion_id !== "string" || !event.assertion_id.trim()) {
      errors.push({ code: "learning_assertion_id", path: `${path}.assertion_id`, message: "assertion_id must be a non-empty string" });
    }
    if (!validTimestamp(event.occurred_at)) {
      errors.push({ code: "learning_timestamp", path: `${path}.occurred_at`, message: "occurred_at must be an RFC 3339 timestamp with a timezone" });
    }
    if (!Object.hasOwn(allowedByType, event.type)) {
      errors.push({ code: "learning_event_type", path: `${path}.type`, message: "type must be assert, correct, retract, or review" });
      continue;
    }
    for (const key of Object.keys(event)) {
      if (!allowedByType[event.type].has(key)) {
        errors.push({ code: "learning_field", path: `${path}.${key}`, message: `${key} is not permitted on a ${event.type} event` });
      }
    }

    const state = assertions.get(event.assertion_id);
    if (event.type === "assert") {
      if (state) {
        errors.push({ code: "learning_assertion_reused", path: `${path}.assertion_id`, message: `Assertion ${event.assertion_id} was already introduced` });
      } else if (typeof event.assertion_id === "string" && event.assertion_id.trim()) {
        assertions.set(event.assertion_id, { active: true });
      }
    } else if (!state || !state.active) {
      errors.push({ code: "learning_reference", path: `${path}.assertion_id`, message: `${event.type} must refer to an earlier active assertion` });
    }
    if (event.type === "retract" && state && state.active) state.active = false;

    if (event.type === "assert" || event.type === "correct") {
      if (typeof event.statement !== "string" || !event.statement.trim()) {
        errors.push({ code: "learning_statement", path: `${path}.statement`, message: `${event.type} requires a non-empty statement` });
      }
      if (!Array.isArray(event.citations) || event.citations.length === 0) {
        errors.push({ code: "learning_citations", path: `${path}.citations`, message: `${event.type} requires at least one citation` });
      } else {
        for (let citationIndex = 0; citationIndex < event.citations.length; citationIndex += 1) {
          const citation = event.citations[citationIndex];
          const citationPath = `${path}.citations[${citationIndex}]`;
          if (!isObject(citation) || Object.keys(citation).length !== 3 || !["page", "md_char_start", "md_char_end"].every((key) => Object.hasOwn(citation, key))) {
            errors.push({ code: "citation_shape", path: citationPath, message: "Citation must contain exactly page, md_char_start, and md_char_end" });
            continue;
          }
          if (!exactCitationAnchor(citation, context.manifest.alignment)) {
            errors.push({ code: "citation_anchor", path: citationPath, message: "Citation must exactly match a non-empty ordinary alignment anchor" });
          }
          if (!hasProvenance(citation, context.manifest.spans)) {
            errors.push({ code: "citation_provenance", path: citationPath, message: "Citation must be covered by same-page source/confidence provenance" });
          }
        }
      }
    }
    if (event.type === "review" && !["again", "hard", "good", "easy"].includes(event.outcome)) {
      errors.push({ code: "learning_outcome", path: `${path}.outcome`, message: "review outcome must be again, hard, good, or easy" });
    }
  }
}

function validateHpub(buffer, options = {}) {
  const level = options.level || "read";
  if (!LEVELS.has(level)) throw new TypeError(`Unknown conformance level: ${level}`);
  const errors = [];
  const warnings = [];
  const report = {
    valid: false,
    level,
    achievedLevel: null,
    errors,
    warnings,
    book: null,
  };

  let files;
  try {
    files = readZip(buffer, options.zipLimits);
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
    errors.push({ code: "zip", path: "archive", message: error.message });
    return report;
  }

  if (files.has("book.pdf")) {
    const hash = crypto.createHash("sha256").update(files.get("book.pdf").data).digest("hex");
    report.book = { pdfSha256: hash };
  }
  const readErrorStart = errors.length;
  const context = validateRead(files, errors);
  if (context && context.manifest) {
    validateEnvelopes(files, context, errors, {
      isObject,
      decodeUtf8,
      parseJsonLines,
      validTimestamp,
      exactCitationAnchor,
      hasProvenance,
    });
  }
  const readValid = context && context.manifest && errors.length === readErrorStart;
  if (context && context.manifest && report.book) {
    report.book.title = context.manifest.title;
    report.book.pageCount = context.manifest.page_count;
  }
  if (!readValid) return report;
  report.achievedLevel = "read";

  if (level === "narrate" || level === "learn") {
    const start = errors.length;
    validateNarration(files, context, errors);
    if (errors.length === start) report.achievedLevel = "narrate";
  }
  if (level === "learn") {
    validateLearning(files, context, errors);
    if (errors.length === 0) report.achievedLevel = "learn";
  }
  report.valid = report.achievedLevel === level;
  return report;
}

function validateHpubFile(filePath, options = {}) {
  return validateHpub(fs.readFileSync(filePath), options);
}

module.exports = {
  validateHpub,
  validateHpubFile,
  validateRead,
  validateNarration,
  validateLearning,
};
