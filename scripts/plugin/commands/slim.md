---
description: Find connectors and plugins this project never uses, and switch them off after your yes
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
Run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" slim .` in the project folder. It changes nothing. Show the user what was never used and how many tokens each request would lose, then ask which of these to switch off, in this project only. Only after a clear yes, run it again with `--apply`, and with `--keep "<names>"` for those to leave on. Then say that it counts from the next chat, and that the same command with `--undo` takes it back.
