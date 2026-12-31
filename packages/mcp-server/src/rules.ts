/** What the project's own setup and the plugin share. The hooks load it, so it imports nothing. */

/** True in the files of `plugin/`: scripts/build-plugin.mjs puts "1" here. */
export const IS_PLUGIN = process.env.CTXBUDDY_PLUGIN === "1";
export const PLUGIN = "ctxbuddy";

/** Claude Code puts the plugin's name in front of its agents. */
export const agentName = (name: string): string => (IS_PLUGIN ? `${PLUGIN}:${name}` : name);

export const RULES_START = "<!-- ctx-compile:start -->";

/** Loaded into every request, so it stays short. */
export const RULES = `## Token rules (CTXbuddy)
- Before reading or searching code, call \`compile_context\` with the task, \`hints\` (4 to 8 words you expect in the names of the code), and \`exclude\` symbols this chat already shows. If it answers with a list of places, call it again with every one the task may touch in \`focusSymbols\`. One more symbol: \`expand_symbols\`. A file's shape: \`file_outline\`. Where it is: \`find_symbol\`. Who uses it: \`find_references\`.
- A packet is a start, not a limit: read any file it leaves out, and a function in full before you change it.
- Make all edits of a step, with their tests, in one \`change_code\` call: it runs the tests too and shows only what failed. Rename with \`rename_symbol\`.
- Slow app: \`diagnose\`, fix on a branch, commit, \`prove_fix\`. "Can it handle N users?": \`sustain\`, and repeat its answer as it is.
- Follow the CTXbuddy hint on subagents; for a later or failed step call \`route_step\`. Never give code to write to a weaker model or lower effort than this chat has.`;
