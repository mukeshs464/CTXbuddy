// packages/mcp-server/dist/traceHook.js
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import http from "node:http";
import inspector from "node:inspector";
import Module, { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
var outFile = process.env.CTX_TRACE_FILE, root = process.env.CTX_TRACE_ROOT;
outFile && root && install(outFile, root);
function install(out, appRoot) {
  let current = new AsyncLocalStorage(), fold = (p) => process.platform === "win32" ? p.toLowerCase() : p, bases = [path.resolve(appRoot), fs.realpathSync(appRoot), fs.realpathSync.native(appRoot)].map((p) => fold(p + path.sep)), own = (file) => {
    let full = path.resolve(file), base = bases.find((b) => fold(full).startsWith(b));
    return !base || /[\\/]node_modules[\\/]/.test(full) ? null : full.slice(base.length).replace(/\\/g, "/");
  };
  function timed(steps, name, file, run) {
    let key = `${file ?? ""}#${name}`, step = steps.get(key);
    step || steps.set(key, step = { name, file, count: 0, totalMs: 0, active: 0, maxActive: 0 });
    let s = step;
    s.count++, s.active++, s.maxActive = Math.max(s.maxActive, s.active);
    let from = performance.now(), ended = !1;
    return run(() => {
      ended || (ended = !0, s.active--, s.totalMs += performance.now() - from);
    });
  }
  let isThenable = (v) => typeof v == "object" && v !== null && typeof v.then == "function";
  function wrap(fn, name, file) {
    return new Proxy(fn, {
      apply(target, self, args) {
        let steps = current.getStore();
        return steps ? timed(steps, name(args), file, (done) => {
          let last = args.length - 1, callback = file === void 0 && typeof args[last] == "function" ? args[last] : null;
          callback && (args[last] = function(...result) {
            return done(), Reflect.apply(callback, this, result);
          });
          try {
            let result = Reflect.apply(target, self, args);
            return isThenable(result) ? result.then(done, done) : callback || done(), result;
          } catch (err) {
            throw done(), err;
          }
        }) : Reflect.apply(target, self, args);
      }
    });
  }
  let isClass = (f) => typeof f == "function" && /^class\b/.test(Function.prototype.toString.call(f)), isServer = (f) => "handle" in f || "stack" in f || "listen" in f;
  function wrapMembers(holder, file, prefix = "") {
    for (let key of Object.getOwnPropertyNames(holder)) {
      let d = Object.getOwnPropertyDescriptor(holder, key);
      !d || key === "constructor" || typeof d.value != "function" || !(d.writable || d.configurable) || (isClass(d.value) ? wrapMembers(d.value.prototype, file, `${key}.`) : isServer(d.value) || Object.defineProperty(holder, key, { ...d, value: wrap(d.value, () => prefix + key, file) }));
    }
  }
  function wrapExports(module) {
    let file = own(module.filename), value = module.exports;
    if (!(!file || value === null || value === void 0)) {
      if (typeof value == "function") {
        if (isClass(value))
          wrapMembers(value.prototype, file, `${value.name}.`);
        else if (!isServer(value)) {
          let name = value.name || path.basename(file).replace(/\.\w+$/, "");
          module.exports = wrap(value, () => name, file);
        }
      } else if (typeof value == "object") {
        wrapMembers(value, file);
        let proto = Object.getPrototypeOf(value);
        proto && isClass(proto.constructor) && wrapMembers(proto, file, `${proto.constructor.name}.`);
      }
    }
  }
  let extensions = Module._extensions;
  for (let ext of [".js", ".cjs"]) {
    let load = extensions[ext] ?? extensions[".js"];
    extensions[ext] = (module, filename) => {
      load(module, filename);
      try {
        wrapExports(module);
      } catch {
      }
    };
  }
  let sql = (v) => (typeof v == "string" ? v : String(v?.text ?? v?.sql ?? "query")).replace(/'(?:[^']|'')*'/g, "?").replace(/\b\d+(?:\.\d+)?\b/g, "?").replace(/\s+/g, " ").trim().slice(0, 100), patch = (proto, names, label) => {
    for (let n of names)
      typeof proto?.[n] == "function" && (proto[n] = wrap(proto[n], (args) => label(args, n)));
  }, require2 = createRequire(path.join(appRoot, "package.json")), driver = (name, apply) => {
    try {
      apply(require2(name));
    } catch {
    }
  };
  driver("pg", (m) => patch(m.Client.prototype, ["query"], (a) => `pg: ${sql(a[0])}`)), driver("mysql2", (m) => patch(m.Connection.prototype, ["query", "execute"], (a) => `mysql: ${sql(a[0])}`)), driver("mongodb", (m) => {
    let label = (_, op) => `mongodb: ${op}`;
    patch(m.Collection.prototype, ["findOne", "insertOne", "insertMany", "updateOne", "updateMany", "deleteOne", "countDocuments"], label), patch(m.FindCursor?.prototype, ["toArray", "next"], label), patch(m.AggregationCursor?.prototype, ["toArray", "next"], label);
  }), driver("better-sqlite3", (Database) => {
    let db = new Database(":memory:"), proto = Object.getPrototypeOf(db.prepare("select 1"));
    db.close();
    for (let n of ["all", "get", "run"]) {
      let original = proto[n];
      proto[n] = function(...args) {
        let steps = current.getStore();
        return steps ? timed(steps, `sqlite: ${sql(this.source)}`, void 0, (done) => {
          try {
            return Reflect.apply(original, this, args);
          } finally {
            done();
          }
        }) : Reflect.apply(original, this, args);
      };
    }
  });
  let session = null;
  try {
    session = new inspector.Session(), session.connect(), session.post("Profiler.enable"), session.post("Profiler.startPreciseCoverage", { callCount: !0, detailed: !0 });
  } catch {
    session = null;
  }
  let takeCounts = () => {
    if (!session)
      return [];
    try {
      let calls = [];
      return session.post("Profiler.takePreciseCoverage", (err, taken) => {
        if (!err)
          for (let script of taken.result) {
            let file = script.url.startsWith("file:") ? own(fileURLToPath(script.url)) : path.isAbsolute(script.url) ? own(script.url) : null;
            if (file)
              for (let f of script.functions) {
                let count = f.ranges[0]?.count ?? 0;
                f.functionName && count > 0 && calls.push({ name: f.functionName, file, count });
              }
          }
      }), calls;
    } catch {
      return [];
    }
  }, emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function(event, ...args) {
    let [req, res] = args, id = event === "request" ? req.headers["x-ctx-trace"] : void 0;
    if (typeof id != "string")
      return Reflect.apply(emit, this, [event, ...args]);
    let steps = /* @__PURE__ */ new Map();
    takeCounts();
    let from = performance.now();
    return res.once("finish", () => {
      let ms = performance.now() - from, calls = takeCounts().filter((c) => c.count > 1), list = Array.from(steps.values(), ({ active: _, ...s }) => s);
      fs.appendFileSync(out, `${JSON.stringify({ id, status: res.statusCode, ms, steps: list, calls })}
`);
    }), current.run(steps, () => Reflect.apply(emit, this, [event, ...args]));
  };
}
