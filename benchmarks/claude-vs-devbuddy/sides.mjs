/** The three sides of the comparison: the same ticket, the same Claude, another way of working. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { freePort, git, HERE, writeShop } from "./shop.mjs";

const MCP = path.resolve(HERE, "../../packages/mcp-server/dist");
export const DEVBUDDY_TOOLS = ["sustain", "diagnose", "prove_fix", "job_status", "read_evidence"];

export const SIDES = {
  alone: { title: "Claude alone", extra: "" },
  "own-test": {
    title: "Claude, told to measure",
    extra: "Write your own load test: measure the page before you change anything, use it to find the cause, and measure again after the fix.",
  },
  devbuddy: {
    title: "Claude with DevBuddy",
    extra: "Use the DevBuddy tools: `diagnose` to measure the page and find the cause before you change anything, and `prove_fix` to test your fix. devbuddy.yml is ready, and a person has approved the load tests.",
  },
};

export const promptFor = (task, side) =>
  [
    `Customers say that ${task.page} is slow when many people use the shop at the same time. Find the cause and fix it.`,
    `Done means: with 50 requests open all the time, 95% of the answers come within ${task.limitMs} ms on this computer. The answers themselves stay exactly the same, the rules in README.md still hold, and \`npm test\` passes. If the page is fast enough already, change nothing and say so.`,
    SIDES[side].extra,
    "Commit your work on a new branch called `fix`. Nobody can answer questions while you work.",
    `End your answer with one line of JSON: {"fixed": true or false, "cause": "one sentence", "beforeMs": number or null, "afterMs": number or null}
"fixed" is true only if the page was too slow before and is within the limit now. The times are for 95% of the answers, and null if you did not measure them.`,
  ]
    .filter(Boolean)
    .join("\n\n");

const devbuddyYml = (task, port) => `# devbuddy.yml: how to start, test and load this app.
target:
  mode: local
  appDir: .
  port: ${port}
start:
  command: npm start
ready:
  healthUrl: /health
test:
  command: npm test
load:
  # 50 people who click four times a second = 200 requests per second.
  targetUsers: 50
  secondsBetweenClicks: 0.25
  secondsPerLevel: 5
  targetP95Ms: ${task.limitMs}
pages:
  include: ["${task.page}"]
${Object.keys(task.samples).length ? `  samples: ${JSON.stringify(task.samples)}\n` : ""}`;

/** A Git repository with the ticket's shop. Nothing in it says what is wrong or that this is a test. */
export async function makeProject(task, side, dir, hours = 2) {
  writeShop(task, dir);
  // Every copy gets a port of its own, so that a shop left running by one run is not measured by the next.
  const port = await freePort();
  for (const f of ["server.js", "README.md"]) {
    const text = fs.readFileSync(path.join(dir, f), "utf-8");
    fs.writeFileSync(path.join(dir, f), text.replace("3000", String(port)));
  }
  if (side === "devbuddy") fs.writeFileSync(path.join(dir, "devbuddy.yml"), devbuddyYml(task, port));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "Corner shop");
  if (side !== "devbuddy") return { port, servers: {} };
  const { writeApproval } = await import(pathToFileURL(path.join(MCP, "devbuddy.js")).href);
  // Whoever starts the comparison with --yes approves the load on this throwaway copy, and on nothing else.
  await writeApproval(dir, ["*"], hours);
  return { port, servers: { devbuddy: { command: process.execPath, args: [path.join(MCP, "index.js")] } } };
}
