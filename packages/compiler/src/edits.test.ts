import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ContextCompiler } from "./compiler.js";
import { changeCode, type CodeEdit } from "./edits.js";

async function withRepo(files: Record<string, string>, run: (dir: string, change: (...edits: CodeEdit[]) => ReturnType<typeof changeCode>, read: (f: string) => Promise<string>) => Promise<void>) {
  const top = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-edits-"));
  const dir = path.join(top, "repo");
  try {
    for (const [name, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await fs.writeFile(path.join(dir, name), text);
    }
    const c = new ContextCompiler();
    await run(dir, (...edits) => changeCode(c, dir, edits), (f) => fs.readFile(path.join(dir, f), "utf-8"));
  } finally {
    await fs.rm(top, { recursive: true, force: true });
  }
}

const CART = "export function add(a: number, b: number) {\r\n  return a - b;\r\n}\r\n\r\nexport function empty() {\r\n  return [];\r\n}\r\n";

test("several edits are made in one go, and later ones see the earlier ones", async () => {
  await withRepo({ "src/cart.ts": CART }, async (_dir, change, read) => {
    const r = await change(
      { filePath: "src/cart.ts", find: "return a - b;\n}", code: "const sum = a + b;\n  return sum;\n}" },
      { symbol: "add", position: "after", code: "export function twice(a: number) {\n  return add(a, a);\n}" },
      { symbol: "twice", code: "export function twice(a: number) {\n  return add(a, a) + 0;\n}" },
      { filePath: "test/cart.test.ts", code: "import { add } from '../src/cart';\n" }
    );
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.written.length, 4);
    const text = await read("src/cart.ts");
    assert.match(text, /const sum = a \+ b;\r\n  return sum;\r\n\}/);
    assert.match(text, /add\(a, a\) \+ 0/);
    assert.doesNotMatch(text, /[^\r]\n/, "the file keeps its line endings");
    assert.equal(await read("test/cart.test.ts"), "import { add } from '../src/cart';\n");
  });
});

test("one edit that cannot be made undoes all of them", async () => {
  await withRepo({ "src/cart.ts": CART }, async (dir, change, read) => {
    const good: CodeEdit = { filePath: "src/cart.ts", find: "a - b", code: "a + b" };
    const made: CodeEdit = { filePath: "src/new.ts", code: "export const x = 1;\n" };
    const bad: Array<[CodeEdit, RegExp]> = [
      [{ filePath: "src/cart.ts", find: "return", code: "yield" }, /edit 3: the text to find is 2 times/],
      [{ filePath: "src/cart.ts", find: "nowhere", code: "x" }, /edit 3: the text to find is not in/],
      [{ symbol: "noSuch", code: "x" }, /edit 3: symbol not found/],
      [{ filePath: "src/cart.ts", code: "all of it" }, /exists; give find or symbol/],
      [{ filePath: "src/cart.ts", find: "return [];\n}", code: "return [];" }, /src\/cart\.ts would not parse/],
      [{ filePath: "../outside.ts", code: "x" }, /outside the project/],
      [{ filePath: ".git/hooks/pre-commit", code: "x" }, /outside the project/],
    ];
    for (const [edit, message] of bad) {
      const r = await change(good, made, edit);
      assert.ok(!r.ok);
      assert.match(r.error, message);
      assert.match(r.error, /; nothing was written$/);
      assert.equal(await read("src/cart.ts"), CART);
      await assert.rejects(read("src/new.ts"));
    }
    await assert.rejects(fs.access(path.join(dir, "..", "outside.ts")));
  });
});

test("a link inside the project does not lead out of it", async () => {
  await withRepo({ "a.ts": "export const a = 1;\n" }, async (dir, change) => {
    const away = path.join(dir, "..", "away");
    await fs.mkdir(away);
    await fs.symlink(away, path.join(dir, "link"), "junction");
    const r = await change({ filePath: "link/x.ts", code: "export const x = 1;\n" });
    assert.ok(!r.ok && /outside the project/.test(r.error));
    assert.deepEqual(await fs.readdir(away), []);
  });
});

test("chosen code comes with the tests that go with it", async () => {
  const pad = (n: number) => Array.from({ length: n }, (_, i) => `export function other${i}(x: number) {\n${"  x += 1;\n".repeat(20)}  return x;\n}\n`).join("\n");
  await withRepo(
    {
      "src/cart.ts": CART.replace(/\r/g, "") + pad(20),
      "src/far.ts": pad(10),
      "test/cart.test.ts": "import { add, empty } from '../src/cart';\n\ntest('adds two numbers', () => {\n  expect(add(1, 2)).toBe(3);\n});\n\ntest('starts with nothing', () => {\n  expect(empty()).toEqual([]);\n});\n",
      "test/mail.test.ts": "test('mail', () => {\n  expect(1).toBe(1);\n});\n",
    },
    async (dir) => {
      const r = await new ContextCompiler().compile(dir, { task: "add gives the wrong sum", shortlist: true, focusSymbols: ["src/cart.ts:1"] });
      const tests = r.items.filter((i) => i.filePath.startsWith("test/"));
      assert.equal(tests[0]?.name, "test: adds two numbers");
      assert.match(tests[0].reason, /^tests cart\.ts$/);
      assert.ok(tests.every((i) => i.filePath === "test/cart.test.ts"));
      assert.ok(r.usedTokens <= r.tokenBudget);
    }
  );
});
