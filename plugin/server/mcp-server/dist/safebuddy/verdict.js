// packages/mcp-server/dist/safebuddy/verdict.js
import { sameContent, turnedAway, worked } from "./answers.js";
var withoutTimes = (s) => s.replace(/\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z|[+-]\d\d:?\d\d)?/g, "<time>"), changed = (before, after) => before === null || after === null ? before !== after : withoutTimes(before) !== withoutTimes(after);
function decideRead(o) {
  let { attacker, rightUser, got, right } = o;
  return worked(right) ? worked(got) && o.leaked.length > 0 ? { result: "HOLE PROVEN", reason: `${attacker} got data that belongs to ${rightUser}` } : worked(got) && o.sure && o.sameIsEnough !== !1 && sameContent(got, right) ? { result: "HOLE PROVEN", reason: `${attacker} got the same answer as ${rightUser}` } : got.status >= 500 ? { result: "NOT CHECKED", reason: `the app failed with status ${got.status} instead of refusing ${attacker}` } : !o.sure && worked(got) ? { result: "DOESN'T APPLY", reason: "everybody may open it, and it shows nothing private" } : { result: "SAFE", reason: worked(got) ? `${attacker} got an answer without ${rightUser}'s data` : `${attacker} was refused (status ${got.status}); ${rightUser} was not` } : { result: "NOT CHECKED", reason: `${rightUser} got status ${right.status} too, so there is nothing to compare with` };
}
function decideItemChange(o) {
  let { attacker, rightUser, got, right } = o;
  return changed(o.before, o.after) ? { result: "HOLE PROVEN", reason: `${attacker} ${o.after === null ? "deleted" : "changed"} an item that belongs to ${rightUser}` } : got.status >= 500 ? { result: "NOT CHECKED", reason: `the app failed with status ${got.status} instead of refusing ${attacker}` } : changed(o.after, o.afterRight) ? { result: "SAFE", reason: `${attacker} changed nothing (status ${got.status}); the same request from ${rightUser} worked` } : gate(attacker, rightUser, got, right);
}
function decideAction(o) {
  let { attacker, rightUser, got, right } = o;
  return o.seen ? { result: "HOLE PROVEN", reason: `${attacker} did what only ${rightUser} may do, and the result is in the app` } : got.status >= 500 ? { result: "NOT CHECKED", reason: `the app failed with status ${got.status} instead of refusing ${attacker}` } : worked(right) && !worked(got) ? { result: "SAFE", reason: `${attacker} was refused (status ${got.status}); the same request from ${rightUser} worked` } : worked(got) && worked(right) ? { result: "POSSIBLE", reason: `the app accepted the request from ${attacker} (status ${got.status}), but its result could not be seen on any page` } : gate(attacker, rightUser, got, right);
}
function gate(attacker, rightUser, got, right) {
  return turnedAway(got) && !turnedAway(right) ? { result: "SAFE", reason: `${attacker} was turned away (status ${got.status}); ${rightUser} got past that check (status ${right.status})` } : {
    result: "NOT CHECKED",
    reason: `the request did not work for ${rightUser} either (status ${right.status}); put a request body for this page under \`bodies\` in safebuddy.yml`
  };
}
function decideFix(o) {
  let holes = o.before.filter((f) => f.result === "HOLE PROVEN");
  if (holes.length === 0)
    return { verdict: "NOT PROVEN", reasons: ["the attack did not work on the version before the fix, so there is nothing to compare"] };
  let now = (f) => o.after.find((x) => x.id === f.id), open = o.after.filter((f) => f.result === "HOLE PROVEN");
  if (open.length > 0) {
    let also = [...o.broken, ...o.testsBroke ? ["the project's tests fail"] : []];
    return {
      verdict: "STILL OPEN",
      reasons: [...open.map((f) => `${f.page}: ${f.reason}`), ...also.map((b) => `also broken: ${b}`)]
    };
  }
  let lost = holes.filter((f) => now(f)?.result === "NOT CHECKED").map((f) => `${f.page}: ${now(f)?.reason}`), broken = [...o.broken, ...o.testsBroke ? ["the project's tests passed before the fix and fail after it"] : []];
  if (broken.length > 0)
    return { verdict: "BROKE SOMETHING", reasons: [...broken, ...lost] };
  let unsure = holes.filter((f) => !["SAFE", "DOESN'T APPLY"].includes(now(f)?.result ?? ""));
  return unsure.length > 0 ? { verdict: "NOT PROVEN", reasons: unsure.map((f) => `${f.page}: ${now(f) ? `${now(f)?.result}, ${now(f)?.reason}` : "the page is gone"}`) } : { verdict: "CLOSED", reasons: holes.map((f) => `${f.page}: ${now(f)?.reason}`) };
}
export {
  decideAction,
  decideFix,
  decideItemChange,
  decideRead
};
