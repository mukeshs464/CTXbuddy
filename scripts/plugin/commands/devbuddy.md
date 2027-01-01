---
description: Get DevBuddy ready here - finds why a page is slow, proves the fix, and checks for clashes between users
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
Get DevBuddy ready for the project in the current folder. Use short, simple words.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" devbuddy`. It says whether DevBuddy's program and Java are on this computer.
2. If the program is missing, tell the user the size it names and that it comes from CTXbuddy's GitHub, and ask if you may fetch it. Only after a yes run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" devbuddy install` with a timeout of 10 minutes. If Java is missing or too old, tell the user where to get it; don't install it.
3. If the project has no `devbuddy.yml`, say that you would like to write that one file, which says how the app starts, and ask. After a yes run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" setup .` and check the lines it marks with "check:" against the code.
4. Run `node "${CLAUDE_PLUGIN_ROOT}/server/mcp-server/dist/cli.js" doctor .` and repeat what is still missing, with its own fixes. Never give DevBuddy's go-ahead for load tests yourself; the user runs that command.
5. End with what the user can now say, such as "find out why /orders is slow" and, for a Flask or Django app, "check my app".
