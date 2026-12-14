"use strict";

const fs = require("node:fs");
const { validateHpub } = require("./validator");

const USAGE = `HPUB Cognitive Book Protocol validator

Usage:
  hpub validate <book.hpub> [--level read|narrate|learn] [--json]
  hpub --help

Levels are cumulative: Learn includes Read and Narrate.
Exit codes: 0 valid, 1 invalid, 2 invocation or file-I/O error.
`;

function usageError(message) {
  console.error(`hpub: ${message}\n\n${USAGE}`);
  return 2;
}

async function runCli(argv) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return argv.length === 0 ? 2 : 0;
  }
  if (argv[0] !== "validate") return usageError(`unknown command ${JSON.stringify(argv[0])}`);

  let filePath = null;
  let level = "read";
  let json = false;
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      json = true;
    } else if (argument === "--level") {
      index += 1;
      if (index >= argv.length) return usageError("--level requires a value");
      level = argv[index];
    } else if (argument.startsWith("--level=")) {
      level = argument.slice("--level=".length);
    } else if (argument.startsWith("-")) {
      return usageError(`unknown option ${argument}`);
    } else if (filePath !== null) {
      return usageError("only one archive may be validated at a time");
    } else {
      filePath = argument;
    }
  }
  if (!filePath) return usageError("validate requires an archive path");
  if (!["read", "narrate", "learn"].includes(level)) return usageError(`unknown level ${JSON.stringify(level)}`);

  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch (error) {
    console.error(`hpub: cannot read ${filePath}: ${error.message}`);
    return 2;
  }

  const report = validateHpub(bytes, { level });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.valid) {
    const book = report.book || {};
    const details = [
      book.title ? `title=${JSON.stringify(book.title)}` : null,
      Number.isInteger(book.pageCount) ? `pages=${book.pageCount}` : null,
      book.pdfSha256 ? `pdf-sha256=${book.pdfSha256}` : null,
    ].filter(Boolean).join(", ");
    console.log(`VALID ${level}: ${filePath}${details ? ` (${details})` : ""}`);
  } else {
    console.error(`INVALID ${level}: ${filePath}`);
    for (const error of report.errors) {
      console.error(`  ${error.code} ${error.path}: ${error.message}`);
    }
  }
  return report.valid ? 0 : 1;
}

module.exports = { runCli, USAGE };
