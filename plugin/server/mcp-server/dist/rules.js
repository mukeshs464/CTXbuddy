// packages/mcp-server/dist/rules.js
var IS_PLUGIN = !0, PLUGIN = "ctxbuddy", agentName = (name) => `${PLUGIN}:${name}`, RULES_START = "<!-- ctx-compile:start -->", RULES = '## Token rules (CTXbuddy)\n- Before reading or searching code, call `compile_context` with the task, `hints` (4 to 8 words you expect in the names of the code), and `exclude` symbols this chat already shows. If it answers with a list of places, call it again with every one the task may touch in `focusSymbols`. One more symbol: `expand_symbols`. A file\'s shape: `file_outline`. Where it is: `find_symbol`. Who uses it: `find_references`.\n- A packet is a start, not a limit: read any file it leaves out, and a function in full before you change it.\n- Make all edits of a step, with their tests, in one `change_code` call: it runs the tests too and shows only what failed. Rename with `rename_symbol`.\n- Slow app: `diagnose`, fix on a branch, commit, `prove_fix`. "Can it handle N users?": `sustain`, and repeat its answer as it is.\n- Follow the CTXbuddy hint on subagents; for a later or failed step call `route_step`. Never give code to write to a weaker model or lower effort than this chat has.';
export {
  IS_PLUGIN,
  PLUGIN,
  RULES,
  RULES_START,
  agentName
};
