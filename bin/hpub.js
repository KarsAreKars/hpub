#!/usr/bin/env node
"use strict";

const { runCli } = require("../src/cli");

runCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`hpub: unexpected error: ${error.message}`);
    process.exitCode = 2;
  },
);
