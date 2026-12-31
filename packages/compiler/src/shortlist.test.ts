import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ContextCompiler } from "./compiler.js";
import { AstParser } from "./parser.js";
import type { SupportedLanguage } from "./types.js";

async function withRepo(files: Record<string, string>, run: (dir: string, c: ContextCompiler) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-shortlist-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await fs.writeFile(path.join(dir, name), text);
    }
    await run(dir, new ContextCompiler());
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const parser = new AstParser();
const outside = async (file: string, language: SupportedLanguage, source: string) =>
  (await parser.parseFile(file, source, language)).symbols.filter((s) => s.kind === "variable" || s.name.startsWith("test: ")).map((s) => [s.name, s.startLine, s.endLine]);

test("constants, setup lines and tests are indexed, imports are not", async () => {
  const js = [
    '"use strict";',
    'const express = require("express");',
    "// How long a query takes.",
    "const DELAY_MS = 20;",
    "export const limits = { small: 1 };",
    "const { a, b } = limits;",
    "app.use(express.json());",
    "app.listen(3000);",
    "function wait() { return DELAY_MS; }",
    'test("a page waits", () => { wait(); });',
    "module.exports = { wait };",
  ].join("\n");
  assert.deepEqual(await outside("a.js", "javascript", js), [["DELAY_MS", 4, 4], ["limits", 5, 5], ["setup code", 6, 8], ["test: a page waits", 10, 10], ["setup code", 11, 11]]);
  const all = (await parser.parseFile("a.js", js, "javascript")).symbols;
  assert.equal(all.find((s) => s.name === "DELAY_MS")?.docComment, "// How long a query takes.");
  assert.equal(all.find((s) => s.name === "limits")?.exportText, "export ");
  assert.ok(all.find((s) => s.name === "wait")?.referencedNames.includes("DELAY_MS"));
});

test("other languages have their constants too", async () => {
  assert.deepEqual(await outside("s.py", "python", '"""Settings."""\nimport os\n\nRATE = 3\n\napp = Flask(__name__)\napp.run()\n\ndef f():\n    return RATE\n'), [["RATE", 4, 4], ["app", 6, 6], ["setup code", 7, 7]]);
  assert.deepEqual(await outside("m.go", "go", "package m\n\nimport \"fmt\"\n\nconst Max = 3\n\nfunc F() int { return Max }\n"), [["Max", 5, 5]]);
  assert.deepEqual(await outside("m.rs", "rust", "use std::fmt;\n\nconst MAX: u8 = 3;\n\nfn f() -> u8 { MAX }\n"), [["MAX", 3, 3]]);
});

/** Large enough that it does not fit in one packet. */
const shop = (): Record<string, string> => {
  const files: Record<string, string> = {
    "src/cart.ts": "export const MAX_ITEMS = 50;\n\nexport function addToCart(items: string[], item: string) {\n  if (items.length >= MAX_ITEMS) throw new Error('cart is full');\n  return [...items, item];\n}\n\nexport function emptyCart() {\n  return [];\n}\n",
  };
  for (let i = 0; i < 40; i++) {
    files[`src/part${i}.ts`] = `export function cartReport${i}(rows: number[]) {\n${`  rows.push(rows.length * ${i} + 1); // keep the cart numbers\n`.repeat(12)}  return rows;\n}\n`;
  }
  return files;
};

test("a request that names no code gets a list, and the chosen places in full", async () => {
  await withRepo(shop(), async (dir, c) => {
    const task = "customers cannot put more things in the cart";
    const first = await c.compile(dir, { task, shortlist: true });
    assert.equal(first.isList, true);
    assert.equal(first.items.length, 0);
    assert.ok(first.usedTokens < 1600, String(first.usedTokens));
    assert.match(first.formattedPacket, /^\/\/ Likely places.*focusSymbols/m);
    assert.match(first.formattedPacket, /^\/\/ src\/cart\.ts: .*addToCart:3/m);
    assert.doesNotMatch(first.formattedPacket, /- Route:/);

    const again = await c.compile(dir, { task, shortlist: true, focusSymbols: ["src/cart.ts:4", "MAX_ITEMS", "src\\cart.ts:8", "noSuchThing"] });
    assert.deepEqual(again.items.filter((i) => i.tier === 1).map((i) => i.name).sort(), ["MAX_ITEMS", "addToCart", "emptyCart"]);
    assert.deepEqual(again.notFound, ["noSuchThing"]);
    assert.match(again.formattedPacket, /^- Not found: noSuchThing$/m);
    assert.equal(again.otherPlaces.length, 0);

    // Callers that cannot choose, such as the hint and the pull request check, still get code.
    assert.ok((await c.compile(dir, { task })).items.length > 0);
  });
});

test("a named function comes without a list, and so does a project that fits", async () => {
  await withRepo(shop(), async (dir, c) => {
    const named = await c.compile(dir, { task: "addToCart refuses the last item", shortlist: true });
    assert.equal(named.isList, undefined);
    assert.equal(named.items[0].name, "addToCart");
    assert.ok(named.otherPlaces.length > 0);
    assert.ok(named.usedTokens <= named.tokenBudget);
  });
  await withRepo({ "src/cart.ts": shop()["src/cart.ts"] }, async (dir, c) => {
    const small = await c.compile(dir, { task: "customers cannot put more things in the cart", shortlist: true });
    assert.equal(small.isList, undefined);
    assert.ok(small.items.length > 0);
  });
});

test("many or long chosen functions get a larger budget, up to a limit", async () => {
  await withRepo(shop(), async (dir, c) => {
    const focusSymbols = Array.from({ length: 30 }, (_, i) => `cartReport${i}`);
    const r = await c.compile(dir, { task: "cart reports", shortlist: true, focusSymbols });
    assert.ok(r.tokenBudget > 4000 && r.tokenBudget <= 8000, String(r.tokenBudget));
    assert.ok(r.usedTokens <= r.tokenBudget);
    assert.equal((await c.compile(dir, { task: "cart reports", shortlist: true, focusSymbols, tokenBudget: 1000 })).tokenBudget, 1000);
  });
});

test("words that the caller expects in the code find what the task does not name", async () => {
  await withRepo(
    {
      "src/rank.ts": "export function scoreSymbols(all: string[]) {\n  return all.sort();\n}\n",
      "src/mail.ts": "export function sendMail(to: string) {\n  return to;\n}\n",
      "src/cart.ts": "export function addItem(id: string) {\n  return id;\n}\n",
    },
    async (dir, c) => {
      await c.indexRepo(dir);
      const best = async (task: string, hints?: string[]) => (await c.compile(dir, { task, hints, tokenBudget: 500 })).items[0]?.name;
      assert.equal(await best("it takes the wrong ones", ["rank", "score"]), "scoreSymbols");
      // The request's own words stay stronger than a guess.
      assert.equal(await best("the mail is not sent", ["cart"]), "sendMail");
    }
  );
});
