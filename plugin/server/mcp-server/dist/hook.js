#!/usr/bin/env node

// packages/mcp-server/dist/hook.js
import { buildIndex, handleHook } from "./hookLogic.js";
var indexing = process.argv[2] === "--index", GIVE_UP_MS = indexing ? 3e5 : 8e3;
setTimeout(() => process.exit(0), GIVE_UP_MS).unref();
try {
  if (indexing)
    await buildIndex(process.argv[3]);
  else {
    let chunks = [];
    for await (let chunk of process.stdin)
      chunks.push(chunk);
    let input = JSON.parse(Buffer.concat(chunks).toString("utf-8")), output = await handleHook(input);
    output && process.stdout.write(JSON.stringify(output));
  }
} catch (err) {
  process.env.CTX_COMPILE_DEBUG && console.error(err);
}
