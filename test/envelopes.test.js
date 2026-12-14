"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateHpub } = require("../src/validator");
const { writeZip, bookFiles, manifestOf } = require("./helpers");

function validFiles() {
  const files = bookFiles();
  const anchor = manifestOf(files).alignment[0];
  const evidence = { page: anchor.page, md_char_start: anchor.md_char_start, md_char_end: anchor.md_char_end, polarity: "supports" };
  files["claims.jsonl"] = Buffer.from([
    { meta: { format: "hpub-claims/0.1" } },
    {
      claim_id: "claim-source-1", kind: "source", statement: "Alpha is stated on page one.", evidence: [evidence],
      provenance: { actor_type: "tool", actor_id: "glm-ocr", adapter_version: "1" },
      created_at: "2026-12-14T12:00:00Z", status: "candidate",
      validation: [{ method: "exact-anchor", result: "pass", run_id: "run-1" }],
    },
    {
      claim_id: "claim-derived-2", kind: "derived", statement: "A bounded interpretation follows.", evidence: [evidence],
      provenance: { actor_type: "model", actor_id: "future-model" },
      created_at: "2026-12-14T12:01:00Z", status: "candidate", supersedes: "claim-source-1",
      related_claims: [{ claim_id: "claim-source-1", relation: "supports" }],
    },
  ].map(JSON.stringify).join("\n") + "\n");
  files["events.jsonl"] = Buffer.from([
    { meta: { format: "hpub-events/0.1" } },
    {
      event_id: "event-attempt-1", type: "attempt", actor: { type: "learner" }, assistance: "none",
      request_id: "request-1", occurred_at: "2026-12-14T12:02:00Z",
      payload: { checkKind: "transfer", answer: "A fresh application", confidence: "think-so" }, claim_ids: ["claim-derived-2"],
    },
    {
      event_id: "event-repair-2", type: "repair", actor: { type: "model", id: "tutor" }, assistance: "assisted",
      request_id: "request-2", occurred_at: "2026-12-14T12:03:00Z", payload: { distinction: "Evidence changed the reading" },
    },
  ].map(JSON.stringify).join("\n") + "\n");
  return files;
}

function codes(report) { return report.errors.map((error) => error.code); }

test("valid proposed Claim and Event Envelopes preserve Read conformance", () => {
  const report = validateHpub(writeZip(validFiles()));
  assert.deepEqual(report.errors, []);
  assert.equal(report.valid, true);
  assert.equal(report.achievedLevel, "read");
});

test("source claims require evidence and every evidence span must be exact", () => {
  const files = validFiles();
  const claims = files["claims.jsonl"].toString().trim().split("\n").map(JSON.parse);
  claims[1].evidence = [];
  files["claims.jsonl"] = Buffer.from(claims.map(JSON.stringify).join("\n") + "\n");
  assert.ok(codes(validateHpub(writeZip(files))).includes("claim_evidence"));

  const approximate = validFiles();
  const changed = approximate["claims.jsonl"].toString().trim().split("\n").map(JSON.parse);
  changed[1].evidence[0].md_char_end -= 1;
  approximate["claims.jsonl"] = Buffer.from(changed.map(JSON.stringify).join("\n") + "\n");
  assert.ok(codes(validateHpub(writeZip(approximate))).includes("claim_anchor"));
});

test("claim revisions and relations must reference earlier claims", () => {
  const files = validFiles();
  const claims = files["claims.jsonl"].toString().trim().split("\n").map(JSON.parse);
  claims[2].supersedes = "future-claim";
  claims[2].related_claims[0].claim_id = "unknown";
  files["claims.jsonl"] = Buffer.from(claims.map(JSON.stringify).join("\n") + "\n");
  const report = validateHpub(writeZip(files));
  assert.ok(codes(report).includes("claim_supersedes"));
  assert.ok(codes(report).includes("claim_relation"));
});

test("event request IDs are unique for idempotent replay", () => {
  const files = validFiles();
  const events = files["events.jsonl"].toString().trim().split("\n").map(JSON.parse);
  events[2].request_id = "request-1";
  files["events.jsonl"] = Buffer.from(events.map(JSON.stringify).join("\n") + "\n");
  assert.ok(codes(validateHpub(writeZip(files))).includes("event_request_duplicate"));
});

test("events cannot reference unknown claims and must disclose assistance", () => {
  const files = validFiles();
  const events = files["events.jsonl"].toString().trim().split("\n").map(JSON.parse);
  events[1].claim_ids = ["not-a-claim"];
  events[1].assistance = "mysterious";
  files["events.jsonl"] = Buffer.from(events.map(JSON.stringify).join("\n") + "\n");
  const report = validateHpub(writeZip(files));
  assert.ok(codes(report).includes("event_claim"));
  assert.ok(codes(report).includes("event_assistance"));
});

test("envelope headers and empty streams are explicit failures", () => {
  const files = validFiles();
  files["claims.jsonl"] = Buffer.from('{"meta":{"format":"wrong"}}\n');
  const report = validateHpub(writeZip(files));
  assert.ok(codes(report).includes("envelope_header"));
  assert.ok(codes(report).includes("empty_claims"));
});
