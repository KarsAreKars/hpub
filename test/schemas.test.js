"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const schemaDirectory = path.join(root, "schemas");
const names = [
  "manifest.schema.json",
  "alignment.schema.json",
  "provenance.schema.json",
  "narration.schema.json",
  "learning.schema.json",
  "claim.schema.json",
  "event.schema.json",
];

test("all published schemas are JSON Schema 2020-12 documents with local references", () => {
  for (const name of names) {
    const schema = JSON.parse(fs.readFileSync(path.join(schemaDirectory, name), "utf8"));
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.$id, name);
    const serialized = JSON.stringify(schema);
    assert.ok(!serialized.includes("example.com"), `${name} must not claim a placeholder identifier`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(schemaDirectory, "manifest.schema.json"), "utf8"));
  assert.equal(manifest.properties.format.const, "hpub/0.1");
  assert.equal(manifest.additionalProperties, true);
  assert.ok(fs.existsSync(path.join(schemaDirectory, manifest.properties.alignment.items.$ref)));
  assert.ok(fs.existsSync(path.join(schemaDirectory, manifest.properties.spans.items.$ref)));
});

test("sidecar schemas identify the actual narration version and proposed learning version", () => {
  const narration = JSON.parse(fs.readFileSync(path.join(schemaDirectory, "narration.schema.json"), "utf8"));
  const learning = JSON.parse(fs.readFileSync(path.join(schemaDirectory, "learning.schema.json"), "utf8"));
  assert.equal(narration.$defs.header.properties.meta.properties.format.const, 2);
  assert.equal(learning.$defs.header.properties.meta.properties.format.const, "hpub-learning/0.1");
  assert.match(learning.description, /Proposed/);
});

test("Claim and Event Envelopes are proposed, explicit contracts", () => {
  const claim = JSON.parse(fs.readFileSync(path.join(schemaDirectory, "claim.schema.json"), "utf8"));
  const event = JSON.parse(fs.readFileSync(path.join(schemaDirectory, "event.schema.json"), "utf8"));
  assert.deepEqual(claim.properties.kind.enum, ["source", "derived", "contested"]);
  assert.ok(claim.properties.evidence);
  assert.deepEqual(event.properties.assistance.enum, ["none", "assisted", "autonomous"]);
  assert.ok(event.properties.request_id);
});

test("package and CI remain dependency-free", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(packageJson.dependencies, undefined);
  assert.equal(packageJson.devDependencies, undefined);
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(workflow, /npm test/);
  assert.doesNotMatch(workflow, /npm install|npm ci/);
});
