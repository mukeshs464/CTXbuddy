---
description: Open the dashboard with saved tokens, speed results and security results
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
Run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" dashboard .` in the background, because it runs until it is stopped. Wait for the line that starts with "Dashboard for", give the user its address, and say that it is open to this computer only and closes when this chat ends or when they ask you to stop it.
