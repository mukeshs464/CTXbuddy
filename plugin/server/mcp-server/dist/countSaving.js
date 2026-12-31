// packages/mcp-server/dist/countSaving.js
import fs from "node:fs/promises";
import { countTokens } from "../../compiler/dist/tokenizer.js";
import { recordSaving } from "./store.js";
var job = process.argv[2], saving = JSON.parse(await fs.readFile(job, "utf-8"));
await recordSaving({ ...saving, before: countTokens(saving.before), after: countTokens(saving.after) });
await fs.rm(job, { force: !0 });
