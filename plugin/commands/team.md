---
description: Make a file with your token sums for your team (no chats, no code), or add up everyone's files
disable-model-invocation: true
argument-hint: "[folder with everyone's files]"
allowed-tools: Bash(node:*)
---
The user gave: "$ARGUMENTS". If that is a folder, run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" team "<that folder>"` and show the table as it is. If it is empty, run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" team export`, say where the file is, and show what is in it, so that the user can check it before sending it to anyone. Never send it yourself.
