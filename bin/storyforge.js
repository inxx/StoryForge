#!/usr/bin/env node
import { main } from "../packages/cli/src/index.js";

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
