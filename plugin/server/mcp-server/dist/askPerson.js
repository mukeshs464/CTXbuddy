// packages/mcp-server/dist/askPerson.js
import fs from "node:fs";
import path from "node:path";
import { storeDir } from "./store.js";
var ASK_MARK = "DEVBUDDY ASKS ";
function keptFile(file) {
  let at = (f) => {
    let rest = "", dir = path.resolve(f);
    for (; !fs.existsSync(dir) && path.dirname(dir) !== dir; )
      rest = path.join(path.basename(dir), rest), dir = path.dirname(dir);
    return path.join(fs.realpathSync.native(dir), rest).replace(/[\\/]+$/, "").toLowerCase();
  }, it = at(file);
  return it.startsWith(at(path.join(storeDir(), "checks")) + path.sep) || /[\\/]checks[\\/][0-9a-f]{16}[\\/]remembered\.(json|part)$/.test(it);
}
function passQuestions(child, ask, line) {
  let rest = "", turn = Promise.resolve(), one = (l) => {
    if (!l.startsWith(ASK_MARK))
      return line(l);
    turn = turn.then(async () => {
      let answer = "no";
      try {
        let q = JSON.parse(l.slice(ASK_MARK.length));
        await ask(q) === !0 && (answer = `yes ${q.number} ${q.checksum}`);
      } catch {
      }
      child.stdin?.write(`${answer}
`);
    });
  };
  child.stdout?.on("data", (chunk) => {
    let parts = (rest + String(chunk)).split(/\r?\n/);
    rest = parts.pop() ?? "", parts.forEach(one);
  }), child.stdout?.on("end", () => {
    rest && one(rest), rest = "";
  });
}
export {
  ASK_MARK,
  keptFile,
  passQuestions
};
