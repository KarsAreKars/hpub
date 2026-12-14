"use strict";

const CLAIM_FORMAT = "hpub-claims/0.1";
const EVENT_FORMAT = "hpub-events/0.1";
const CLAIM_KINDS = new Set(["source", "derived", "contested"]);
const CLAIM_STATUS = new Set(["candidate", "accepted", "rejected"]);
const ACTOR_TYPES = new Set(["learner", "human", "model", "tool"]);
const ASSISTANCE = new Set(["none", "assisted", "autonomous"]);
const EVENT_TYPES = new Set(["attempt", "recognition", "repair", "capability", "delegation"]);

function header(records, file, format, errors) {
  const first = records[0];
  if (!first.meta || first.meta.format !== format || Object.keys(first).some((key) => key !== "meta") || Object.keys(first.meta).some((key) => key !== "format")) {
    errors.push({ code: "envelope_header", path: `${file}:1`, message: `First line must contain only meta.format = ${format}` });
  }
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateClaims(records, context, errors, tools) {
  const { isObject, validTimestamp, exactCitationAnchor, hasProvenance } = tools;
  const ids = new Set();
  for (let index = 1; index < records.length; index += 1) {
    const claim = records[index];
    const path = `claims.jsonl:${index + 1}`;
    if (!nonEmpty(claim.claim_id)) errors.push({ code: "claim_id", path: `${path}.claim_id`, message: "claim_id must be non-empty" });
    else if (ids.has(claim.claim_id)) errors.push({ code: "claim_duplicate", path: `${path}.claim_id`, message: `Duplicate claim_id ${claim.claim_id}` });
    else ids.add(claim.claim_id);
    if (!CLAIM_KINDS.has(claim.kind)) errors.push({ code: "claim_kind", path: `${path}.kind`, message: "kind must be source, derived, or contested" });
    if (!CLAIM_STATUS.has(claim.status)) errors.push({ code: "claim_status", path: `${path}.status`, message: "status must be candidate, accepted, or rejected" });
    if (!nonEmpty(claim.statement)) errors.push({ code: "claim_statement", path: `${path}.statement`, message: "statement must be non-empty" });
    if (!validTimestamp(claim.created_at)) errors.push({ code: "claim_timestamp", path: `${path}.created_at`, message: "created_at must be RFC 3339 with a timezone" });
    if (!isObject(claim.provenance) || !ACTOR_TYPES.has(claim.provenance.actor_type)) {
      errors.push({ code: "claim_provenance", path: `${path}.provenance`, message: "provenance.actor_type must be learner, human, model, or tool" });
    }
    if (!Array.isArray(claim.evidence)) {
      errors.push({ code: "claim_evidence", path: `${path}.evidence`, message: "evidence must be an array" });
    } else {
      if (claim.kind === "source" && claim.evidence.length === 0) errors.push({ code: "claim_evidence", path: `${path}.evidence`, message: "A source claim requires at least one exact evidence span" });
      for (let e = 0; e < claim.evidence.length; e += 1) {
        const evidence = claim.evidence[e];
        const evidencePath = `${path}.evidence[${e}]`;
        if (!isObject(evidence) || !exactCitationAnchor(evidence, context.manifest.alignment)) {
          errors.push({ code: "claim_anchor", path: evidencePath, message: "Evidence must exactly match a non-empty ordinary alignment anchor" });
        } else if (!hasProvenance(evidence, context.manifest.spans)) {
          errors.push({ code: "claim_provenance", path: evidencePath, message: "Evidence requires same-page source/confidence provenance" });
        }
        if (evidence.polarity !== undefined && !["supports", "opposes"].includes(evidence.polarity)) {
          errors.push({ code: "claim_polarity", path: `${evidencePath}.polarity`, message: "polarity must be supports or opposes" });
        }
      }
    }
    if (claim.supersedes !== undefined && (!nonEmpty(claim.supersedes) || !ids.has(claim.supersedes) || claim.supersedes === claim.claim_id)) {
      errors.push({ code: "claim_supersedes", path: `${path}.supersedes`, message: "supersedes must name an earlier different claim" });
    }
    if (claim.related_claims !== undefined) {
      if (!Array.isArray(claim.related_claims)) errors.push({ code: "claim_relation", path: `${path}.related_claims`, message: "related_claims must be an array" });
      else for (const relation of claim.related_claims) {
        if (!isObject(relation) || !ids.has(relation.claim_id) || !["supports", "opposes"].includes(relation.relation)) {
          errors.push({ code: "claim_relation", path: `${path}.related_claims`, message: "Relations must name earlier claims and be supports/opposes" });
        }
      }
    }
    if (claim.validation !== undefined) {
      if (!Array.isArray(claim.validation)) errors.push({ code: "claim_validation", path: `${path}.validation`, message: "validation must be an array" });
      else for (const result of claim.validation) {
        if (!isObject(result) || !nonEmpty(result.method) || !["pass", "fail", "unknown"].includes(result.result) || !nonEmpty(result.run_id)) {
          errors.push({ code: "claim_validation", path: `${path}.validation`, message: "Validation requires method, pass/fail/unknown result, and run_id" });
        }
      }
    }
  }
  return ids;
}

function validateEvents(records, claimIds, hasClaims, errors, tools) {
  const { isObject, validTimestamp } = tools;
  const ids = new Set();
  const requests = new Set();
  for (let index = 1; index < records.length; index += 1) {
    const event = records[index];
    const path = `events.jsonl:${index + 1}`;
    if (!nonEmpty(event.event_id)) errors.push({ code: "event_id", path: `${path}.event_id`, message: "event_id must be non-empty" });
    else if (ids.has(event.event_id)) errors.push({ code: "event_duplicate", path: `${path}.event_id`, message: `Duplicate event_id ${event.event_id}` });
    else ids.add(event.event_id);
    if (!nonEmpty(event.request_id)) errors.push({ code: "event_request", path: `${path}.request_id`, message: "request_id is required for idempotent replay" });
    else if (requests.has(event.request_id)) errors.push({ code: "event_request_duplicate", path: `${path}.request_id`, message: `Duplicate request_id ${event.request_id}` });
    else requests.add(event.request_id);
    if (!EVENT_TYPES.has(event.type)) errors.push({ code: "event_type", path: `${path}.type`, message: "Unknown event type" });
    if (!ASSISTANCE.has(event.assistance)) errors.push({ code: "event_assistance", path: `${path}.assistance`, message: "assistance must be none, assisted, or autonomous" });
    if (!isObject(event.actor) || !ACTOR_TYPES.has(event.actor.type)) errors.push({ code: "event_actor", path: `${path}.actor`, message: "actor.type must be learner, human, model, or tool" });
    if (!validTimestamp(event.occurred_at)) errors.push({ code: "event_timestamp", path: `${path}.occurred_at`, message: "occurred_at must be RFC 3339 with a timezone" });
    if (!isObject(event.payload)) errors.push({ code: "event_payload", path: `${path}.payload`, message: "payload must be a typed JSON object" });
    if (event.claim_ids !== undefined) {
      if (!Array.isArray(event.claim_ids)) errors.push({ code: "event_claim", path: `${path}.claim_ids`, message: "claim_ids must be an array" });
      else for (const id of event.claim_ids) {
        if (!hasClaims || !claimIds.has(id)) errors.push({ code: "event_claim", path: `${path}.claim_ids`, message: `Unknown claim reference ${id}` });
      }
    }
  }
}

/** Optional proposed Claim/Event Envelopes. Existing books without these
 * sidecars remain valid; when present they must be internally consistent. */
module.exports = function validateEnvelopes(files, context, errors, tools) {
  const { decodeUtf8, parseJsonLines } = tools;
  let claimIds = new Set();
  const hasClaims = files.has("claims.jsonl");
  if (hasClaims) {
    const text = decodeUtf8(files.get("claims.jsonl"), "claims.jsonl", errors);
    if (text !== null) {
      const records = parseJsonLines(text, "claims.jsonl", errors);
      if (records) {
        header(records, "claims.jsonl", CLAIM_FORMAT, errors);
        if (records.length < 2) errors.push({ code: "empty_claims", path: "claims.jsonl", message: "Claim stream requires a header and at least one claim" });
        else claimIds = validateClaims(records, context, errors, tools);
      }
    }
  }
  if (files.has("events.jsonl")) {
    const text = decodeUtf8(files.get("events.jsonl"), "events.jsonl", errors);
    if (text !== null) {
      const records = parseJsonLines(text, "events.jsonl", errors);
      if (records) {
        header(records, "events.jsonl", EVENT_FORMAT, errors);
        if (records.length < 2) errors.push({ code: "empty_events", path: "events.jsonl", message: "Event stream requires a header and at least one event" });
        else validateEvents(records, claimIds, hasClaims, errors, tools);
      }
    }
  }
};
