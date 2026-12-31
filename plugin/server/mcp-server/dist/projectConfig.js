// packages/mcp-server/dist/projectConfig.js
import fs from "node:fs";
import path from "node:path";
import { IGNORE_DIRS } from "../../compiler/dist/index.js";
import { stringify } from "../../vendor/yaml.js";
var MANIFESTS = [
  ["package.json", "node"],
  ["pom.xml", "maven"],
  ["build.gradle", "gradle"],
  ["build.gradle.kts", "gradle"],
  ["pyproject.toml", "python"],
  ["requirements.txt", "python"],
  ["manage.py", "python"]
];
function read(...parts) {
  try {
    return fs.readFileSync(path.join(...parts), "utf-8");
  } catch {
    return "";
  }
}
function stackOf(dir) {
  return MANIFESTS.find(([f]) => fs.existsSync(path.join(dir, f)))?.[1] ?? null;
}
function sources(dir, ext, limit = 1500) {
  let out = [], queue = [dir];
  for (; queue.length > 0 && out.length < limit; ) {
    let at = queue.shift();
    for (let e of fs.readdirSync(at, { withFileTypes: !0 })) {
      if (e.name.startsWith(".") || IGNORE_DIRS.has(e.name) || /^(?:tests?|__tests__)$/.test(e.name))
        continue;
      let full = path.join(at, e.name);
      e.isDirectory() ? queue.push(full) : ext.test(e.name) && !/\.(?:test|spec|d)\.\w+$/.test(e.name) && out.push(full);
    }
  }
  return out;
}
function firstMatch(files, patterns) {
  let texts = files.map((f) => read(f));
  for (let re of patterns)
    for (let t of texts) {
      let m = re.exec(t);
      if (m)
        return m[1];
    }
}
var HEALTH = /\/(?:healthz?|health-?check|ping|status|ready|readyz|live|livez|up)$/i;
function healthPage(pages, notes) {
  let gets = pages.filter((p) => p.method === "GET" && !/[:{<]/.test(p.path)), page = gets.find((p) => HEALTH.test(p.path)) ?? gets.find((p) => p.path === "/") ?? gets[0];
  return page ? (HEALTH.test(page.path) || notes.push(`No health page was found, so ${page.path} is used to see that the app is up.`), page.path) : (notes.push('No page was found in the code. Set ready.healthUrl to one that answers "200 OK", and list the pages to test.'), "/");
}
function nodeProject(dir, notes) {
  let pkg = {};
  try {
    pkg = JSON.parse(read(dir, "package.json"));
  } catch {
    notes.push("package.json is not valid JSON.");
  }
  let scripts = pkg.scripts ?? {}, script = scripts.start ?? "", watches = /nodemon|--watch|ts-node-dev|tsx watch/.test(script), entry = [pkg.main, "server.js", "app.js", "index.js", "src/server.js", "src/app.js", "src/index.js"].find((f) => f && /\.[cm]?js$/.test(f) && fs.existsSync(path.join(dir, f))), command;
  /^node [\w./-]+$/.test(script) ? command = script : script && !watches ? command = "npm start" : entry ? command = `node ${entry}` : (command = "npm start", notes.push('No start script was found. Set start.command to the command that starts the app, like "node server.js".')), scripts.build && /\b(?:dist|build|out)\/|next start/.test(script) && (command = `npm run build && ${command}`);
  let port = firstMatch(sources(dir, /\.[cm]?[jt]s$/), [
    /\bPORT\b\s*(?:\|\||\?\?)\s*["'`]?(\d{2,5})/,
    /\.listen\(\s*(?:\{\s*port:\s*)?(\d{2,5})/,
    /\bport\s*[:=]\s*(\d{2,5})/i
  ]);
  port || notes.push("The port was not found in the code, so 3000 is used.");
  let test = scripts.test && !/no test specified/.test(scripts.test) ? "npm test" : void 0;
  return { start: { command }, port: Number(port ?? 3e3), testCommand: test };
}
function pythonProject(dir, notes) {
  let files = sources(dir, /\.py$/), port = firstMatch(files, [/\bport\s*=\s*(\d{2,5})/, /["']PORT["']\s*,\s*["']?(\d{2,5})/]), app = (kind) => {
    for (let f of files) {
      let name = new RegExp(`^(\\w+)\\s*(?::[^=\\n]+)?=\\s*(?:\\w+\\.)?${kind}\\(`, "m").exec(read(f))?.[1];
      if (name)
        return { name, module: path.relative(dir, f).replace(/\.py$/, "").split(path.sep).join(".") };
    }
    return null;
  }, testCommand = fs.existsSync(path.join(dir, "tests")) || /pytest/.test(read(dir, "requirements.txt") + read(dir, "pyproject.toml")) ? "python -m pytest -q" : void 0, fast = app("FastAPI");
  if (fast) {
    let p2 = Number(port ?? 8e3);
    return { start: { command: `python -m uvicorn ${fast.module}:${fast.name} --port ${p2}` }, port: p2, testCommand };
  }
  if (fs.existsSync(path.join(dir, "manage.py")))
    return {
      start: { command: "python manage.py runserver --noreload 8000" },
      port: 8e3,
      testCommand: testCommand ?? "python manage.py test"
    };
  let flask = app("Flask"), p = Number(port ?? 5e3);
  return flask ? { start: { command: `python -m flask --app ${flask.module}:${flask.name} run --port ${p}` }, port: p, testCommand } : (notes.push("No FastAPI, Flask or Django app was found. Set start.command and target.port."), { start: { command: "python main.py" }, port: Number(port ?? 8e3), testCommand });
}
function javaProject(dir, stack) {
  let win = process.platform === "win32", wrapper = stack === "maven" ? win ? "mvnw.cmd" : "mvnw" : win ? "gradlew.bat" : "gradlew", tool = fs.existsSync(path.join(dir, wrapper)) ? win ? wrapper : `./${wrapper}` : stack === "maven" ? "mvn" : "gradle", settings = ["properties", "yml", "yaml"].map((e) => read(dir, `src/main/resources/application.${e}`)).join(`
`), port = /^\s*server\.port\s*=\s*(?:\$\{\w+:)?(\d+)/m.exec(settings)?.[1] ?? /^server:\s*\n(?:\s+.*\n)*?\s+port:\s*(?:\$\{\w+:)?(\d+)/m.exec(settings)?.[1];
  return stack === "maven" ? { start: { build: `${tool} -q -B -DskipTests package`, jar: "target/*.jar" }, port: Number(port ?? 8080), testCommand: `${tool} -q -B test` } : { start: { build: `${tool} -q bootJar -x test`, jar: "build/libs/*.jar" }, port: Number(port ?? 8080), testCommand: `${tool} test` };
}
async function detectProject(repoPath, compiler) {
  let root = path.resolve(repoPath), all = await compiler.listPages(root), byDir = /* @__PURE__ */ new Map();
  for (let p of all) {
    let dir2 = path.posix.dirname(p.filePath);
    for (; dir2 !== "." && !stackOf(path.join(root, dir2)); )
      dir2 = path.posix.dirname(dir2);
    byDir.set(dir2, [...byDir.get(dir2) ?? [], p]);
  }
  let best = Array.from(byDir).sort((a, b) => b[1].length - a[1].length)[0], dir = !best || best[0] === "." ? "" : best[0], appDir = path.join(root, dir), stack = stackOf(appDir) ?? (all.some((p) => p.filePath.endsWith(".py")) ? "python" : null);
  if (!stack || !(all.length > 0 || fs.existsSync(path.join(appDir, "manage.py")) || /"(?:start|serve)"\s*:/.test(stack === "node" ? read(appDir, "package.json") : "") || /spring-boot/.test(read(appDir, "pom.xml") + read(appDir, "build.gradle") + read(appDir, "build.gradle.kts"))))
    return null;
  let notes = [], pages = best?.[1] ?? [], parts = stack === "node" ? nodeProject(appDir, notes) : stack === "python" ? pythonProject(appDir, notes) : javaProject(appDir, stack), healthPath = /spring-boot-starter-actuator/.test(read(appDir, "pom.xml") + read(appDir, "build.gradle") + read(appDir, "build.gradle.kts")) ? "/actuator/health" : healthPage(pages, notes);
  return parts.testCommand || notes.push("No tests were found, so prove_fix can only compare speed and answers."), { stack, dir, healthPath, pages, notes, ...parts };
}
var devbuddyPath = (p) => p.replace(/:(\w+)/g, "{$1}").replace(/<(?:\w*\{)?(\w+)\}?>/g, "{$1}");
function configText(p) {
  let pages = p.pages.filter((x) => x.method === "GET" && x.path !== p.healthPath).map((x) => `GET ${devbuddyPath(x.path)}`), writes = p.pages.filter((x) => x.method !== "GET").map((x) => `${x.method} ${devbuddyPath(x.path)}`), part = (name, value, ...comments) => [...comments.map((c) => `# ${c}`), stringify({ [name]: value }, { lineWidth: 0 }).trimEnd()].join(`
`);
  return [
    [
      "# devbuddy.yml: how to start, test and load this app. Written by `ctx-compile setup`; change what is wrong.",
      "# No passwords or keys go in this file: list the NAMES of the variables the app needs in start.passEnv.",
      ...p.notes.map((n) => `# Check: ${n}`)
    ].join(`
`),
    part("target", { mode: "local", appDir: p.dir || ".", port: p.port }),
    part("start", p.start),
    part("ready", { healthUrl: p.healthPath }, "The app is up when this page answers."),
    ...p.testCommand ? [part("test", { command: p.testCommand }, "Run by prove_fix on a copy of the code.")] : [],
    part("load", { targetUsers: 100, secondsBetweenClicks: 1, secondsPerLevel: 5, targetP95Ms: 300 }, "100 users who click once a second = 100 requests per second. Goal: 95% of answers within targetP95Ms."),
    part("pages", { include: pages }, ...pages.some((x) => x.includes("{")) ? ["Ids such as {id} are read from the app's other pages; or set samples: {id: '7'}."] : [], ...writes.length > 0 ? [`Not tested because they change data: ${writes.slice(0, 8).join(", ")}. Add them to allowWrite with a body file in bodies.`] : [])
  ].join(`

`) + `
`;
}
export {
  configText,
  detectProject
};
