# HPUB Cognitive Book Protocol — `hpub/0.1`

Status: initial draft, 2026-12-14  
Container version documented here: `hpub/0.1`  
Narration sidecar version documented here: `2`  
Learning sidecar: **proposed**, `hpub-learning/0.1`

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, and **MAY** are to be interpreted as in RFC 2119. “Current” describes behavior observed in `make_hpub.py`, Readest, and Palimpsest's `hpub.cjs`; it is not a claim that every reader performs every conformance check in this document.

## 1. Design invariants

1. The source view, text, and page binding are one portable archive.
2. Extraction, OCR, narration, and tutoring are derived artifacts. A provider is replaceable and is not the archive's owner.
3. A malformed required artifact is refused, not silently degraded into a different book.
4. A missing anchor remains missing. Blank, visual, and uncertain pages MUST NOT receive fabricated text or citations.
5. The learner can export and delete derived memory independently of a service account.

HPUB does not standardize PDF rendering, OCR quality, teaching policy, a TTS voice, or a model API.

## 2. Container and entries

An `.hpub` file is a ZIP archive. These root entries are REQUIRED:

- `book.pdf`: the source/view layer. Its first five bytes MUST be `%PDF-`. This is the current consumer's check, not complete PDF parsing or page-count verification.
- `content.md`: well-formed UTF-8 Markdown. It MAY be empty when no text was extracted, although useful page anchors normally require text.
- `manifest.json`: well-formed UTF-8 JSON containing the manifest in §3.

`assets/<name>` entries are OPTIONAL local assets. Current Readest accepts one path component below `assets/`; producers SHOULD follow that restriction for interoperability. `narration.jsonl` is an OPTIONAL current sidecar. `knowledge.json` is known to current Readest but is outside this specification. Other entries MAY be present; their presence does not imply reader support.

For portable and safe extraction, every entry name MUST use `/` separators, MUST be UTF-8, MUST NOT be absolute, and MUST NOT contain a backslash, NUL, drive-letter prefix, empty path component, `.` or `..` component. Duplicate names are ambiguous and MUST be rejected. Encrypted entries, symbolic links, multi-disk ZIP, and ZIP64 are outside this profile. Readers SHOULD impose entry-count, expanded-size, and compression-ratio limits before extraction.

Readers MUST NOT follow archive paths outside their chosen destination, execute archived files, or automatically fetch URLs named by archived content. Unknown entries MUST NOT override required entries.

## 3. Manifest and alignment

The manifest is an object with these REQUIRED properties:

| Property | Rule |
| --- | --- |
| `format` | String exactly `hpub/0.1`. The current JavaScript validator does not inspect this field, but Read conformance does. |
| `title` | Non-empty, non-whitespace string. |
| `view_layer` | String exactly `book.pdf`. |
| `text_layer` | String exactly `content.md`. |
| `page_count` | Integer at least 1. It is the declared source-page count; this validator cannot independently count PDF pages. |
| `alignment` | Non-empty array of alignment objects. |

Each alignment object has:

- `page` (REQUIRED): 1-based integer in `1..page_count`. A page occurs at most once. Read conformance requires one record for every declared page, matching current producer output; the older JavaScript validator only checks non-emptiness, uniqueness, and range.
- `md_char_start`, `md_char_end` (REQUIRED): either both null, both non-negative safe integers, or the quarantined numeric form described below. Ends are exclusive.
- `confidence` (OPTIONAL): number in `[0,1]`. It is producer-reported evidence, not calibrated probability.
- `method` (OPTIONAL): producer string such as `anchored`, `anchored-chars`, `interpolated`, `unmatched`, or `excluded`. This draft does not freeze that vocabulary.
- `blocks`, `section_hierarchy`, `page_class`, `witness`, `extraction`, and other producer fields are OPTIONAL. `page_class`, when present, is `prose`, `mixed`, or `visual`. Block coordinates are not reinterpreted by this specification.

Additional manifest and alignment properties are permitted. In particular `gate`, `best_of`, `extraction`, and `spans` are current producer metadata, not new required entries.

### 3.1 Offset arithmetic and bounds

All Markdown offsets are zero-based **UTF-16 code-unit offsets** in the decoded `content.md`, with an exclusive end. This is what JavaScript `String.length`, `slice(start, end)`, and the current consumer use. They are not UTF-8 byte offsets. A non-BMP character counts as two code units. Producers using code-point indices, including Python, MUST convert them to UTF-16 offsets. Current `make_hpub.py` does not perform that conversion; non-BMP interoperability is therefore an explicit publication risk, not a solved feature.

For an ordinary numeric span:

```text
0 <= md_char_start <= md_char_end <= utf16Length(content.md)
```

An empty ordinary span (`start == end`) is representable but does not establish a non-empty citation. Ordinary anchored spans MUST occur in nondecreasing `md_char_start` order in archive alignment order. Overlap is not forbidden by the current consumer.

The following current states are valid and distinct:

- **Unanchored:** both offsets are null. Used for front matter, blanks, visual pages, and unmatched pages. Null/null spans do not participate in monotonic checks.
- **Quarantined reversed numeric span:** both offsets are finite numbers and `end < start`. Current `hpub.cjs` explicitly exempts this state from monotonic and upper-bound checks and treats it as visual/interpolated rather than valid anchored text. For interoperable Read conformance both numbers MUST still be non-negative safe integers. A reversed span MUST NOT be used for narration lookup, citations, or proof of coverage.

Mixed null/numeric offsets, non-numeric values, negative/fractional ordinary offsets, and an ordinary end beyond the Markdown length are invalid. The current JavaScript implementation is more lenient about negative and fractional offsets; that implementation leniency is not a portable semantic contract.

A consumer MUST NOT turn a null or reversed span into a text anchor by interpolation at read time. A producer MAY record an `interpolated` ordinary span when its quality gate permits it, but the method and confidence MUST remain visible.

### 3.2 Provenance metadata

`manifest.spans` is the current producer's OPTIONAL array of provenance records. Each record binds a page and Markdown span to:

- `source` (REQUIRED): non-empty method string, currently including values such as `pdftext`, `vlm`, `ocr`, `epub`, and `glm-ocr`;
- `confidence` (REQUIRED): number in `[0,1]`;
- `page`, `md_char_start`, `md_char_end` (REQUIRED): a valid, ordinary, in-bounds span.

Hosted extraction records MAY add `provider`, `model`, `adapter_version`, and `provider_request_id`. Provider request IDs can be sensitive operational metadata and are not required. Provenance MUST describe the actual extraction lane; it MUST NOT say `pdftext` when hosted OCR supplied the text. It MUST NOT contain API keys, authorization headers, signed URLs, cookies, or raw credential-bearing responses.

Provenance is evidence about processing, not cryptographic proof, correctness certification, or permission to distribute the source.

### 3.3 Extraction quality is a production gate, not a ZIP signature

The following current producer/adapter requirements are operational guidance, not new `hpub/0.1` fields and not checks this dependency-free validator claims to perform:

- Preserve page identity when physically splitting a large source. The hosted GLM-OCR lane observed in December 2026 requires each uploaded chunk itself to be at most 100 pages and 50 MB; range parameters do not make an oversized original acceptable. Recombine with explicit source-page offsets.
- Treat layout coordinates defensively. Observed GLM `bbox_2d` values were pixel coordinates despite normalized-coordinate documentation; use the accompanying actual page dimensions and record adapter behavior rather than assuming one coordinate system.
- Do not equate model block order with narration order. Multi-column pages require dimension-aware reading-order reconstruction and regression checks.
- Escape literal currency dollars and ampersands before math parsing, then validate every math span. An HTTP 200 response and a page array do not establish page coverage or mathematical fidelity.
- Missing source glyphs, blank pages, low-coverage pages, and OCR disagreement require visible quality gates and fallback. Hosted OCR is not a universal repair authority and MUST NOT manufacture an anchor for a blank or unrecovered page.
- Download authorized returned image assets promptly and package their bytes; temporary provider URLs are neither durable assets nor safe provenance credentials.

The existing converter's containment, font-lie, math, citation, and provenance gates remain necessary where applicable. A structurally valid archive can still fail those quality gates.

## 4. Read conformance

An archive is **Read-conformant** when:

1. its ZIP names and required entries satisfy §2;
2. its manifest and complete page alignment satisfy §3;
3. all ordinary and quarantined numeric offsets satisfy §3.1;
4. `content.md` and JSON sidecars used by the requested profile decode as UTF-8 and parse as JSON;
5. no prohibited secret material detected by the publisher's review or the validator's limited checks is present.

Read does not require narration, learning, `manifest.spans`, a particular OCR engine, or a minimum containment score. Current production extraction applies stronger quality gates before packaging; this structural validator cannot reproduce visual containment or OCR fidelity.

## 5. Narrate conformance (current sidecar)

**Narrate includes all Read requirements** and requires root `narration.jsonl`.

The file is UTF-8 JSON Lines: one JSON object per non-empty line and an optional final newline. Its first line is the current header:

```json
{"meta":{"format":2}}
```

Subsequent lines are spoken units with REQUIRED fields:

| Field | Rule |
| --- | --- |
| `unit` | Zero-based integer, contiguous and increasing from 0. |
| `md_start`, `md_end` | UTF-16 source offsets, `0 <= start < end <= length(content.md)`. Unlike manifest keys, these current narration keys do not contain `char`. |
| `page` | The current page-mapping result: among ordinary spans sorted by start, the page of the last span whose start is at or before the unit start, or null before the first such span. The current algorithm does not check the span end; quarantined reversed spans are excluded for Narrate conformance. |
| `kind` | `prose`, `inline_math`, `display_eq`, `heading`, or `skip`. |
| `speak` | Required non-empty string for every non-`skip` unit; optional for `skip`. It is the exact intended speech text. |
| `prosody` | Optional current metadata: non-negative `pause_before_ms`/`pause_after_ms`, and `energy` of `normal` or `lowered`. |

The source range refers to original `content.md`, before sanitization or verbalization. Units MAY overlap where current segmentation requires it. They MUST NOT renumber from 1 or rebase offsets to sanitized text.

### 5.1 Safe spoken math

`inline_math` and `display_eq` units MUST have non-empty `speak`, and their source range MUST contain the math being represented. `speak` MUST NOT contain raw TeX math delimiters or TeX commands. A failure of math rendering MAY produce an honest placeholder such as `formula` or `Equation: formula.`; it MUST NOT silently delete the math unit.

For all spoken text, control characters other than tab/newline/carriage return are prohibited. Speech consumers MUST treat `speak` as text, never as markup or a command. Currency and literal ampersands must be verbalized or safely escaped before reaching a math renderer. The validator performs lexical checks only: it does not prove mathematical equivalence, prosody quality, pronunciation, or KaTeX/MathML safety in another application.

## 6. Learn conformance (proposed extension)

**Learn includes Read and Narrate** and requires root `learning.jsonl` plus sufficient `manifest.spans` provenance for every cited anchor. No current Readest or Palimpsest support for this filename is claimed.

The first line is:

```json
{"meta":{"format":"hpub-learning/0.1"}}
```

Every later line is one immutable event. State is derived only by replaying events in `seq` order; there is no separately trusted “current state” object. Events have common REQUIRED fields:

- `seq`: integer beginning at 1 and increasing by exactly 1;
- `event_id`: non-empty string unique within the stream;
- `type`: `assert`, `correct`, `retract`, or `review`;
- `assertion_id`: stable non-empty string identifying the learner-memory assertion;
- `occurred_at`: RFC 3339 timestamp with an explicit timezone.

`assert` and `correct` additionally require a non-empty `statement` and a non-empty `citations` array. `review` instead requires `outcome`, one of `again`, `hard`, `good`, or `easy`. `retract` has no additional required field.

Replay rules:

1. `assert` introduces a previously unused `assertion_id`.
2. `correct`, `review`, and `retract` refer to an earlier, still-active assertion.
3. `correct` replaces the statement/citation interpretation from that point forward; it does not edit history.
4. `retract` closes the assertion. Later events for it are invalid unless a future format defines reopening.
5. Duplicate event IDs, gaps, future references, and events after retraction make Learn invalid.

These events record claims and reviews, not verified mental states. Applications MAY derive scheduling or mastery displays, but those derivations are outside the canonical event stream.

### 6.1 Citations

Each citation has exactly `page`, `md_char_start`, and `md_char_end`. It MUST exactly equal one ordinary, non-empty alignment tuple—the same anchor-whitelist model used by Palimpsest's current book API. It MUST NOT cite a null, reversed, out-of-bounds, or merely approximate span. At least one `manifest.spans` record MUST cover the citation on the same page and carry valid source/confidence metadata.

Exact anchors deliberately prevent a model from inventing persuasive but unbound citations. Quoting a smaller passage requires a producer first to create a legitimate alignment anchor; it does not relax citation validation.

## 7. Security and privacy

### 7.1 Secrets and provider material

Publishers MUST inspect every artifact before distribution. Archives MUST NOT contain private keys, passwords, API tokens, bearer headers, session cookies, account datasets, shell profiles, or provider request/response dumps containing them. Common examples include `.env`, `id_rsa`, `id_ed25519`, and `credentials.json`.

The CLI rejects those common filenames and PEM private-key blocks. This is a guardrail, not secret-scanning completeness; arbitrary tokens and secrets embedded in prose cannot be reliably detected. Redaction MUST happen before packaging, and leaked credentials MUST be revoked rather than only deleted from a later archive.

### 7.2 Untrusted active content

PDF JavaScript, launch actions, external links, Markdown HTML, URLs, and TeX are data, not instructions to the archive reader. Readers SHOULD disable PDF scripting and launch actions, sandbox rendering, sanitize HTML, and require consent before network access. Local asset references are preferable to remote dependencies. Provider image URLs are often temporary and can leak access tokens: download authorized assets promptly, remove signed query strings, and package the bytes.

### 7.3 Learner memory

Learning events can reveal disability, beliefs, performance, schedule, and identity. They are local-first sensitive data. Applications MUST NOT upload them merely to render a book. Export, sharing, backup, and deletion MUST be explicit. A shared teaching bundle SHOULD omit `learning.jsonl` unless the learner deliberately includes it. The format has no learner-account identifier and implementations MUST NOT add one under an unnamespaced extension field.

No archive checksum or ZIP CRC protects learner privacy. Use appropriate encryption and access control for stored backups; encryption keys do not belong inside the same archive.

## 8. Proposed Claim and Event Envelopes

`claims.jsonl` and `events.jsonl` are OPTIONAL proposed sidecars. Their presence does not change `hpub/0.1`, is not required for Read/Narrate/Learn, and does not claim current application import support. When present, however, consumers implementing this extension MUST apply the following integrity rules.

### 8.1 Claims

The first line is `{"meta":{"format":"hpub-claims/0.1"}}`. Every later line has:

- `claim_id`: unique non-empty string;
- `kind`: `source`, `derived`, or `contested`;
- `statement`: independently interpretable non-empty text;
- `evidence`: exact page/Markdown spans, optionally marked `supports` or `opposes`;
- `provenance.actor_type`: `learner`, `human`, `model`, or `tool`, with optional actor/model/adapter identifiers;
- `created_at`: RFC 3339 timestamp with a timezone;
- `status`: `candidate`, `accepted`, or `rejected`.

A `source` claim requires at least one evidence span. Every evidence span MUST exactly match a non-empty ordinary alignment anchor and have same-page source/confidence provenance. `supersedes` and `related_claims` references MUST name earlier claims. Relations are `supports` or `opposes`. Optional validation receipts name a method, `pass`/`fail`/`unknown` result, and run ID. These receipts describe a run; they do not make a model's statement true.

### 8.2 Events

The first line is `{"meta":{"format":"hpub-events/0.1"}}`. Every later line has:

- unique `event_id` and `request_id` for idempotent replay;
- `type`: `attempt`, `recognition`, `repair`, `capability`, or `delegation`;
- `actor.type`: `learner`, `human`, `model`, or `tool`;
- `assistance`: `none`, `assisted`, or `autonomous`;
- `occurred_at`: RFC 3339 timestamp with a timezone;
- `payload`: a JSON object whose more specific vocabulary is application-defined.

`claim_ids`, when present, MUST reference claims in the accompanying claim stream. Assistance metadata is part of the evidence: an autonomous agent result, an assisted attempt, and an unaided fresh application MUST NOT be conflated. Event replay and exports remain local operations; network access and provider credentials are not required.

## 9. Versioning and extensions

`hpub/0.1` is the only container version defined here. This repository does not define or imply the existence of `hpub/0.2`.

Compatible additions to `hpub/0.1` are limited to optional object properties and optional sidecars. Readers ignore object properties they do not understand and preserve required current behavior. Experimental new property names SHOULD use `x-<organization>-<name>`; existing unnamespaced producer fields remain valid. A consumer MUST NOT infer support for an optional sidecar from successful ZIP extraction.

The following require a new, explicitly specified format version rather than silent extension:

- changing required entries, offset units, end inclusivity, page numbering, or span semantics;
- making an old optional field mandatory for basic rendering;
- changing the meaning of an existing source, narration kind, or event;
- requiring new trust, cryptography, network, or provider behavior for Read.

Within narration, `meta.format` is an integer and is currently `2`. Within proposed learning, the format marker is `hpub-learning/0.1`. A consumer that does not understand a newer marker MUST refuse that profile rather than reinterpret it; it can still open a valid Read layer.

Conformance is reported as the exact requested profile. A Learn failure MUST NOT be mislabeled as proof that the Read archive is unusable. Conversely, Read success MUST NOT be presented as Narrate or Learn success.

## 10. Non-goals and limits of validation

The dependency-free validator checks structure, ZIP integrity, offsets, profile references, and limited secret guardrails. It does not fully parse PDF, compare declared and actual PDF pages, render Markdown or TeX, run OCR containment, assess reading order, verify authorship/licensing, or prove that a citation supports a statement. ZIP CRC is accidental-corruption detection only. SHA-256 book identity, where reported, is neither signed nor a proof of provenance.

Those limits are intentional: a small local validator can establish a durable structural floor without pretending that a cloud model or a checksum has established truth.
