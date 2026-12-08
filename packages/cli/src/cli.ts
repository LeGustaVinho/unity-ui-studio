#!/usr/bin/env node
import { createCliProgram } from './index.js';

const program = createCliProgram();
program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
