"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { writeZip, bookFiles } = require("./helpers");

const bin = path.join(__dirname, "..", "bin", "hpub.js");
const fixture = path.join(__dirname, "..", "fixture.hpub");

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
}

test("CLI validates the supplied fixture and prints its identity", () => {
  const result = run(["validate", fixture]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^VALID read:/);
  assert.match(result.stdout, /pdf-sha256=[0-9a-f]{64}/);
});

test("CLI emits structured errors and exit code 1 for invalid archives", () => {
  const files = bookFiles();
  delete files["book.pdf"];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hpub-cli-"));
  try {
    const archive = path.join(directory, "bad.hpub");
    fs.writeFileSync(archive, writeZip(files));
    const invalid = run(["validate", archive, "--json"]);
    assert.equal(invalid.status, 1);
    const report = JSON.parse(invalid.stdout);
    assert.equal(report.valid, false);
    assert.ok(report.errors.some((error) => error.code === "missing_entry"));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("CLI validates the cumulative Learn profile", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hpub-learn-"));
  try {
    const archive = path.join(directory, "learn.hpub");
    fs.writeFileSync(archive, writeZip(bookFiles()));
    const result = run(["validate", archive, "--level", "learn", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.valid, true);
    assert.equal(report.achievedLevel, "learn");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("CLI distinguishes help, usage errors, and file-I/O errors", () => {
  assert.equal(run(["--help"]).status, 0);
  assert.equal(run([]).status, 2);
  assert.equal(run(["validate"]).status, 2);
  assert.equal(run(["validate", fixture, "--level", "unknown"]).status, 2);
  assert.equal(run(["validate", path.join(os.tmpdir(), "definitely-not-an-hpub")]).status, 2);
});
