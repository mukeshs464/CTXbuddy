import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { exportTeamFile, formatTeam, readTeam } from "./team.js";

test("a team file holds only sums, and the files of a team are added up once each", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-team-"));
  const before = process.env.CTX_COMPILE_HOME;
  process.env.CTX_COMPILE_HOME = path.join(tmp, "store");
  try {
    const now = Date.parse("2026-12-31T12:00:00Z"); // a Thursday
    const logs = path.join(tmp, "home", ".claude", "projects", "C--secret-project");
    await fs.mkdir(path.join(logs, "chat", "subagents"), { recursive: true });
    const line = (id: string, at: string, model = "claude-opus-5-6") =>
      `${JSON.stringify({ timestamp: at, requestId: id, message: { id, role: "assistant", model, usage: { input_tokens: 1000, cache_read_input_tokens: 9000, output_tokens: 100 }, content: [{ type: "text", text: "private words" }] } })}\n`;
    // One request is logged twice, one is a helper's, one is of an unknown model.
    await fs.writeFile(path.join(logs, "chat.jsonl"), line("a", "2026-12-30T10:00:00Z").repeat(2) + line("b", "2026-12-22T10:00:00Z"));
    await fs.writeFile(path.join(logs, "chat", "subagents", "agent-1.jsonl"), line("c", "2026-12-30T11:00:00Z", "someone-elses-model"));
    await fs.mkdir(path.join(tmp, "store"));
    await fs.writeFile(path.join(tmp, "store", "savings.jsonl"), `${JSON.stringify({ at: "2026-12-30T10:00:00Z", cwd: "C:/secret/project", kind: "test", before: 500, after: 50 })}\n`);

    const mine = await exportTeamFile({ home: path.join(tmp, "home"), now });
    assert.doesNotMatch(JSON.stringify(mine), /secret|private|chat\.jsonl|test/);
    assert.match(mine.who, /^person-[0-9a-f]{8}$/);
    assert.equal((await exportTeamFile({ home: path.join(tmp, "home"), now })).who, mine.who);
    assert.deepEqual(mine.weeks.map((w) => [w.week, w.chats, w.requests, w.sent, w.unpriced, w.outputAfter]), [
      ["2026-12-21", 1, 1, 10_000, 0, 0],
      ["2026-12-28", 1, 2, 20_000, 1, 50],
    ]);

    const team = path.join(tmp, "team");
    await fs.mkdir(team);
    const put = (name: string, data: unknown) => fs.writeFile(path.join(team, name), typeof data === "string" ? data : JSON.stringify(data));
    await put("1.json", mine);
    await fs.utimes(path.join(team, "1.json"), 1, 1);
    await put("2.json", mine);
    await put("3.json", { ...mine, who: "Asha", weeks: mine.weeks.slice(1) });
    await put("4.json", "{ broken");
    await put("5.json", { ...mine, who: "x", prompt: "something else" });
    const r = await readTeam(team);
    assert.equal(r.people, 2);
    assert.deepEqual(r.weeks.map((w) => [w.week, w.people, w.requests]), [["2026-12-21", 1, 1], ["2026-12-28", 2, 4]]);
    assert.deepEqual(r.problems.map((p) => p.slice(0, 6)).sort(), ["1.json", "4.json", "5.json"]);
    assert.match(formatTeam(r), /2026-12-28 +2 +2 +4 +10,000/);
  } finally {
    if (before === undefined) delete process.env.CTX_COMPILE_HOME;
    else process.env.CTX_COMPILE_HOME = before;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
