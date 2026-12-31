---
description: Where this project's tokens went, and what CTXbuddy took out
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
Run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" audit .` and then `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" report --repo .` in the project folder. Tell the user in a few short lines where most tokens went and the one thing that would save most. Use only numbers from these answers, and say which are estimates.
