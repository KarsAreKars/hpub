# HPUB Cognitive Book Protocol

**A book should outlive the model that read it, the app that displayed it, and the company that hosted it.**

HPUB is a learner-ownable archive: the source pages, a searchable text layer, and explicit bindings between them travel together in one ZIP container. A model can help extract or explain a book, but the model is not the book. Hosted OCR, narration, and tutoring are replaceable processing lanes—not places where the only copy of the work lives.

This repository is an **initial public draft** of the existing `hpub/0.1` container plus two clearly marked capability profiles. It does not define a new container version and does not claim that current applications implement the proposed learning profile.

## The durable contract

A Read-conformant `.hpub` contains:

| Entry | Purpose |
| --- | --- |
| `book.pdf` | Source/view layer. Current validation requires the `%PDF-` signature. |
| `content.md` | UTF-8 Markdown text layer; math remains text, commonly LaTeX. |
| `manifest.json` | Title, page count, and page ↔ Markdown character-span alignment. |
| `assets/` (optional) | Extracted images and other local assets. |
| `narration.jsonl` (optional) | Existing spoken-unit script, bound to original Markdown offsets. |
| `learning.jsonl` (optional, **proposed**) | Citations and append-only learner-memory events. |
| `claims.jsonl` (optional, **proposed**) | Typed source/derived/contested claims with exact evidence and revision links. |
| `events.jsonl` (optional, **proposed**) | Idempotent attempts, recognition, repair, capability, and delegation events with assistance metadata. |

The archive is ordinary ZIP, not a service. Copy it, back it up, inspect it, or unpack it with other tools. Offsets are **UTF-16 code-unit offsets into the decoded `content.md` string**, with an exclusive end; they are not UTF-8 byte offsets or Unicode code-point counts. This matches JavaScript `String.length`/`slice()` and the current Python producer's indexing of Unicode strings. Python and JavaScript agree for BMP text, while the explicit UTF-16 rule is authoritative for supplementary characters.

> **Compatibility note:** the current Python producer uses Python string indices, which count Unicode code points. For supplementary characters (for example emoji), that differs from JavaScript UTF-16 offsets. The current JavaScript consumer explicitly specifies UTF-16. Producers handling non-BMP text must map their offsets to UTF-16 code units; this draft does not pretend the existing producer already does so.

See [SPEC.md](SPEC.md) for the normative rules, including the legitimate null/null and quarantined reversed-span cases. Do not “fix” those into invented text anchors.

## Conformance profiles

- **Read** — safe container, required source and text layers, valid page spans. Unknown extra entries and manifest metadata remain permitted.
- **Narrate** — Read plus the existing `narration.jsonl`: ordered spoken units, source spans, and spoken math with no raw TeX handed to speech output.
- **Learn** — Narrate plus the **proposed** `learning.jsonl`: exact book-anchor citations, source/confidence provenance, and replayable learner-memory events. Learn does not assert that a learner understands a concept; it preserves evidence and corrections.

Narration is current behavior in Readest. Learning is a protocol proposal, not a claim of Readest or Palimpsest import support. Existing `knowledge.json`, `misconceptions.json`, and unknown sidecars are not reclassified as `learning.jsonl`.

The optional Claim/Event Envelopes add provenance-rich claims and assistance-aware attempts without changing the container version. A source claim must bind exact evidence; an event must disclose whether it was unaided, assisted, or autonomous. These envelopes are validated when present but remain proposed extensions rather than deployed import requirements.

## Validate without dependencies

Node.js 20 or newer is sufficient. There is no install step and there are no runtime or test dependencies.

```sh
node bin/hpub.js validate fixture.hpub
node bin/hpub.js validate book.hpub --level narrate
node bin/hpub.js validate book.hpub --level learn --json
npm test
```

Exit codes are `0` for valid, `1` for conformance failure, and `2` for invocation or file-I/O errors. The validator reads an archive; it does not unpack it, execute content, contact a network, or modify the book.

The JSON Schemas in [`schemas/`](schemas/) document the record shapes. The CLI additionally checks cross-field and cross-entry rules that JSON Schema cannot express, such as UTF-16 bounds, page uniqueness, exact citation anchors, and event replay.

## Ownership, privacy, and security

- Keep credentials, API keys, cookies, account exports, and provider responses containing secrets **out of the archive**. Provenance records a method, not authorization material.
- A learner-memory archive is sensitive. Keep it local by default, encrypt backups at rest, share only after explicit review, and provide deletion/export outside any cloud provider.
- Treat PDF, Markdown, and ZIP as untrusted input. Use a sandboxed PDF viewer; do not auto-run embedded actions or fetch remote resources. Copy provider-returned images into the archive rather than depending on temporary URLs.
- ZIP CRC checks detect corruption; they are **not cryptographic authentication**. The CLI's informational SHA-256 PDF identity is not a signature, proof of authorship, proof of extraction quality, or proof of learning.

The validator rejects unsafe paths, duplicate entries, unsupported/encrypted ZIP features, obvious private-key material, and common credential filenames. Its secret checks are deliberately limited and are not a substitute for publisher review.

## Current vs. proposed

| Capability | Status |
| --- | --- |
| ZIP with PDF, Markdown, manifest | Current `hpub/0.1` |
| Null/null unanchored and reversed quarantined spans | Current consumer behavior |
| `manifest.spans` source/confidence records | Current producer metadata; optional for Read |
| `narration.jsonl`, header `{ "meta": { "format": 2 } }` | Current optional sidecar |
| `learning.jsonl` | Proposed extension; no current import support claimed |
| Canonical hashes, signatures, semantic OCR/math verification | Not provided by this protocol or validator |

Hosted extraction can be useful, but HTTP success is not archival quality. Page coverage, reading order, math fidelity, citations, and provenance remain separate quality gates. In particular, OCR output must not silently overwrite a trustworthy source or become the only retained copy.

## Publication recommendation

Publish this repository as **`0.1.0-draft.1`**, with the fixture, schemas, CLI, and conformance tests visible. Solicit independent implementation and accessibility review before calling it stable. Do not market Learn as deployed, do not assign a `1.0` or “verified book” label, and do not introduce an `hpub/0.2` unless a real incompatible change is agreed. The appropriate next publication gate is a second implementation round-trip on BMP and non-BMP books.

## License

MIT; see [LICENSE](LICENSE).
