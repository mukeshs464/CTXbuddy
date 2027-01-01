#!/usr/bin/env node
/**
 * Makes `plugin/`: CTXbuddy as one Claude Code plugin, ready to run without an install step.
 *
 *   npm run build:plugin     (after `npm run build`; needs `npm install` in apps/web, for esbuild)
 *
 * Our own files keep their places, because some look for others next to them. The libraries go into
 * `server/vendor`. The folder is committed: `/plugin install` copies it as it is.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GRAMMAR_FILES } from "../packages/compiler/dist/languages.js";
import { CHECK_HOOKS, pluginAgents } from "../packages/mcp-server/dist/setup.js";
import { PLUGIN } from "../packages/mcp-server/dist/rules.js";
import { SKILL } from "../packages/mcp-server/dist/checkAppText.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...p) => path.join(REPO, ...p);
const OUT = at("plugin");
const SERVER = path.join(OUT, "server");
const esbuild = createRequire(at("apps/web/package.json"))("esbuild");
const VERSION = JSON.parse(fs.readFileSync(at("packages/mcp-server/package.json"), "utf-8")).version;
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(OUT, file)), { recursive: true });
  fs.writeFileSync(path.join(OUT, file), typeof text === "string" ? text.replace(/\r\n/g, "\n") : `${JSON.stringify(text, null, 2)}\n`);
};

fs.rmSync(OUT, { recursive: true, force: true });

// ---------- libraries ----------
const VENDOR = {
  zod: 'export * from "zod"; export { default } from "zod";',
  // Written for require, so its names have to be listed.
  yaml: 'import yaml from "yaml"; export const { parse, parseDocument, stringify, isMap, isSeq, isScalar, isPair, Document, YAMLMap, YAMLSeq, Scalar, LineCounter } = yaml; export default yaml;',
  // Only the encoding we use: the whole package loads five of them.
  "js-tiktoken": 'import { Tiktoken } from "js-tiktoken/lite"; import ranks from "js-tiktoken/ranks/cl100k_base"; export const getEncoding = () => new Tiktoken(ranks);',
  "web-tree-sitter": 'import Parser from "web-tree-sitter"; export default Parser;',
  "@modelcontextprotocol/sdk/server/mcp.js": 'export * from "@modelcontextprotocol/sdk/server/mcp.js";',
  "@modelcontextprotocol/sdk/server/stdio.js": 'export * from "@modelcontextprotocol/sdk/server/stdio.js";',
};
const vendorFile = (name) => `${name.replace(/\.js$/, "").replace(/[^\w]+/g, "-").replace(/^-/, "")}.js`;
const entries = path.join(OUT, ".entries");
fs.mkdirSync(entries, { recursive: true });
for (const [name, code] of Object.entries(VENDOR)) fs.writeFileSync(path.join(entries, vendorFile(name)), code);
const vendor = await esbuild.build({
  entryPoints: Object.keys(VENDOR).map((n) => path.join(entries, vendorFile(n))),
  outdir: path.join(SERVER, "vendor"),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  target: "node20",
  minify: true,
  metafile: true,
  legalComments: "none",
  // Some of the libraries are written for require.
  banner: { js: 'import{createRequire as __r}from"node:module";import{fileURLToPath as __f}from"node:url";const require=__r(import.meta.url),__filename=__f(import.meta.url),__dirname=__f(new URL(".",import.meta.url));' },
});
fs.rmSync(entries, { recursive: true });
fs.copyFileSync(at("node_modules/web-tree-sitter/tree-sitter.wasm"), path.join(SERVER, "vendor/tree-sitter.wasm"));
fs.mkdirSync(path.join(SERVER, "grammars"));
for (const file of new Set(Object.values(GRAMMAR_FILES))) fs.copyFileSync(at("node_modules/tree-sitter-wasms/out", file), path.join(SERVER, "grammars", file));

const used = new Set(["web-tree-sitter", "tree-sitter-wasms"]);
for (const input of Object.keys(vendor.metafile.inputs)) {
  const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (m) used.add(m[1]);
}
const licences = [...used].sort().map((name) => {
  const dir = at("node_modules", name);
  const { version, license } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf-8"));
  const file = fs.readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
  return `${name} ${version} (${license})\n\n${file ? fs.readFileSync(path.join(dir, file), "utf-8").trim() : "No licence file in the package."}`;
});
write("THIRD_PARTY_LICENSES.txt", `${licences.join(`\n\n${"-".repeat(70)}\n\n`)}\n`);

// ---------- our own code ----------
const PACKAGES = Object.fromEntries(["compiler", "contract", "mcp-server", "router"].map((p) => [`@ctx-compile/${p}`, p]));
/** A library or another package of ours, as a path from the file that asks for it. */
const paths = {
  name: "paths",
  setup(build) {
    build.onResolve({ filter: /.*/ }, ({ path: name, importer, kind }) => {
      if (kind === "entry-point") return;
      if (name.startsWith(".") || name.startsWith("node:")) return { path: name, external: true };
      const [, pkg, sub] = /^(@[^/]+\/[^/]+|[^/]+)(?:\/(.*))?$/.exec(name);
      let target;
      if (PACKAGES[pkg]) {
        const { exports } = JSON.parse(fs.readFileSync(at("packages", PACKAGES[pkg], "package.json"), "utf-8"));
        const found = exports[sub ? `./${sub}` : "."];
        target = path.join(SERVER, PACKAGES[pkg], typeof found === "string" ? found : found.default);
      } else if (VENDOR[name]) target = path.join(SERVER, "vendor", vendorFile(name));
      else return { errors: [{ text: `${name} is not in the plugin; add it to VENDOR in scripts/build-plugin.mjs` }] };
      const from = path.join(SERVER, path.relative(at("packages"), path.dirname(importer)));
      const relative = path.relative(from, target).replace(/\\/g, "/");
      return { path: relative.startsWith(".") ? relative : `./${relative}`, external: true };
    });
  },
};
const js = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => f.endsWith(".js") && !/\.test\.js$|testFolder\.js$/.test(f));
await esbuild.build({
  entryPoints: Object.values(PACKAGES).flatMap((p) => js(at("packages", p, "dist"))),
  outbase: at("packages"),
  outdir: SERVER,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  define: { "process.env.CTXBUDDY_PLUGIN": '"1"' },
  minifySyntax: true,
  legalComments: "none",
  plugins: [paths],
});
write("server/package.json", { type: "module", private: true });
// Where DevBuddy's program is and its checksums; `ctx-compile devbuddy install` fetches it.
fs.copyFileSync(at("packages/mcp-server/devbuddy.json"), path.join(SERVER, "mcp-server/devbuddy.json"));
if (!fs.existsSync(at("apps/web/dist/index.html"))) throw new Error("Build the dashboard first: npm run build in apps/web");
fs.cpSync(at("apps/web/dist"), path.join(SERVER, "web"), { recursive: true });
for (const dir of ["python", "python-guard"]) {
  fs.cpSync(at("packages/mcp-server", dir), path.join(SERVER, "mcp-server", dir), { recursive: true, filter: (f) => !/__pycache__|\.pyc$/.test(f) });
}

// ---------- what Claude Code reads ----------
const ROOT = "${CLAUDE_PLUGIN_ROOT}";
const DIST = `${ROOT}/server/mcp-server/dist`;
const about = "Spends fewer tokens: gives Claude the code that matters, makes and tests edits in one step, and starts its helpers small. With DevBuddy, which finds slow pages and proves the fix, and SafeBuddy, which does the same for security holes.";
write(".claude-plugin/plugin.json", {
  name: PLUGIN,
  version: VERSION,
  description: about,
  author: { name: "CTXbuddy" },
  repository: "https://github.com/mukeshs464/CTXbuddy",
  keywords: ["tokens", "cost", "context", "performance", "security"],
  types: "./types/index.d.ts",
});
write(".mcp.json", { mcpServers: { "ctx-compile": { command: "node", args: [`${DIST}/index.js`] } } });
const hook = (matcher) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: "node", args: [`${DIST}/hook.js`], timeout: 15 }] }];
write("hooks/hooks.json", {
  hooks: {
    SessionStart: hook(),
    UserPromptSubmit: hook(),
    PreToolUse: hook(CHECK_HOOKS), // also what may not happen without the person's yes
    PostToolUse: hook("Bash|PowerShell|Read|Grep|Glob|mcp__.*"),
  },
  modules: ["./register.tsx"],
});
for (const [file, text] of Object.entries(pluginAgents())) write(`agents/${file}`, text);
write("skills/check-my-app/SKILL.md", SKILL.replace("<!-- written by ctx-compile setup -->\n\n", ""));
// The card above the message box keeps its values under the plugin's name.
const PANEL = at("packages/mcp-server/claude-panel");
for (const file of ["hooks/register.tsx", "hooks/view.tsx", "hooks/numbers.ts", "hooks/packet.ts", "types/index.d.ts"]) {
  write(file, fs.readFileSync(path.join(PANEL, file), "utf-8").replaceAll("'ctx-panel'", `'${PLUGIN}'`));
}
for (const file of fs.readdirSync(at("scripts/plugin"), { recursive: true })) {
  if (fs.statSync(at("scripts/plugin", file)).isFile()) write(file, fs.readFileSync(at("scripts/plugin", file), "utf-8"));
}
fs.mkdirSync(at(".claude-plugin"), { recursive: true });
fs.writeFileSync(at(".claude-plugin/marketplace.json"), `${JSON.stringify({ name: PLUGIN, owner: { name: "CTXbuddy" }, metadata: { description: "CTXbuddy for Claude Code" }, plugins: [{ name: PLUGIN, source: "./plugin", description: about }] }, null, 2)}\n`);

/** A name that a library does not export stops the file that asks for it, so look before anyone installs it. */
for (const file of Object.values(PACKAGES).flatMap((p) => js(path.join(SERVER, p)))) {
  for (const [, names, from] of fs.readFileSync(file, "utf-8").matchAll(/^import \{([^}]+)\} from "([^"]*\/vendor\/[^"]+)"/gm)) {
    const library = await import(pathToFileURL(path.resolve(path.dirname(file), from)).href);
    for (const name of names.split(",").map((n) => n.trim().split(/\s+as\s+/)[0])) if (!(name in library)) throw new Error(`${path.basename(file)}: ${from} has no ${name}`);
  }
}

const size = (dir) => fs.readdirSync(dir, { recursive: true }).reduce((n, f) => n + (fs.statSync(path.join(dir, f)).isFile() ? fs.statSync(path.join(dir, f)).size : 0), 0);
console.log(`plugin/ ${VERSION}: ${(size(OUT) / 1e6).toFixed(1)} MB, of which grammars ${(size(path.join(SERVER, "grammars")) / 1e6).toFixed(1)} MB`);
