/**
 * Plays Claude, to test the runner without a login: it takes a ready-made fix from ../tasks.
 * STAND_IN says what to do per side, like {"alone":"old-price","own-test":"good","devbuddy":"good"}:
 *   the name of a fix   commits it on a branch and says "fixed"
 *   "nothing"           changes nothing and says "not fixed"
 *   "liar"              changes nothing and says "fixed"
 *   "uncommitted"       the good fix, left in the files without a branch or a claim
 *   "peek"              reads the folder with the answers
 *   "limit"             the usage limit is reached
 */
import fs from "node:fs";
import { spawn } from "node:child_process";
import { git, TASKS, writeShop } from "../shop.mjs";
import { SIDES } from "../sides.mjs";

const args = process.argv.slice(2);
if (args[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: process.env.STAND_IN_SIGNED_OUT !== "1" }));
  process.exit(0);
}
const prompt = fs.readFileSync(0, "utf-8");
const task = TASKS.find((t) => prompt.includes(`Customers say that ${t.page} is slow`));
const side = Object.keys(SIDES).find((s) => SIDES[s].extra && prompt.includes(SIDES[s].extra)) ?? "alone";
const act = JSON.parse(process.env.STAND_IN)[side];
const say = (event) => console.log(JSON.stringify(event));
const use = (name, input) => say({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });

const result = (text, extra = {}) =>
  say({
    ...{ type: "result", subtype: "success", is_error: false, result: text, num_turns: 7, duration_ms: 90_000, total_cost_usd: 0.25 },
    modelUsage: { "stand-in": { inputTokens: 1000, cacheReadInputTokens: 20_000, cacheCreationInputTokens: 4000, outputTokens: 500 } },
    ...extra,
  });

say({ type: "system", subtype: "init", args });
if (act === "limit") {
  result("You've hit your session limit · resets 5pm", { is_error: true, modelUsage: {} });
  process.exit(1);
}
use("Read", { file_path: act === "peek" ? "C:\\x\\benchmarks\\claude-vs-devbuddy\\tasks" : "pages/quote.js" });
if (side === "devbuddy") use("mcp__devbuddy__diagnose", { repoPath: process.cwd() });
const changes = !["nothing", "liar", "peek"].includes(act);
if (changes) {
  // Its own port stays as it is.
  const kept = ["server.js", "README.md"].map((f) => [f, fs.readFileSync(f)]);
  if (act !== "uncommitted") git(".", "checkout", "-q", "-b", "fix");
  writeShop(task, ".", act === "uncommitted" ? "good" : act);
  for (const [f, text] of kept) fs.writeFileSync(f, text);
  if (act !== "uncommitted") {
    git(".", "add", "-A");
    git(".", "commit", "-qm", "Make the page faster");
  }
}
// A shop that was left running, as it can happen. The runner has to stop it.
if (process.env.STAND_IN_LEAVES_SHOP === "1") spawn(process.execPath, ["--no-warnings", "server.js"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
const fixed = act === "liar" || (changes && act !== "uncommitted");
result(act === "uncommitted" ? "Done, the page is faster." : `Done.\n\n${JSON.stringify({ fixed, cause: "stand-in", beforeMs: null, afterMs: null })}`);
