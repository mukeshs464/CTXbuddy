// packages/mcp-server/dist/safebuddy/checks/check.js
import { createHash } from "node:crypto";
import { hidePrivate, hideRequest } from "../hide.js";
import { NAMES } from "../world.js";
function findingOf(check, row, o) {
  let { page } = row, cause = check.id === "login-required" && row.level === "admin" ? "admin-only" : check.id, proven = o.result === "HOLE PROVEN" && !row.sure && !check.whoever;
  return {
    id: createHash("sha256").update(`${check.id} ${page.id}`).digest("hex").slice(0, 10),
    check: check.id,
    asvs: check.asvs,
    page: page.id,
    ...page.file ? { file: page.file, line: page.line } : {},
    result: proven ? "POSSIBLE" : o.result,
    reason: proven ? `${o.reason}. The code does not say who may use this page: write it under \`access\` in safebuddy.yml` : o.reason,
    cause: `${cause}:${page.file ?? page.path}`,
    ...o.proof ? { proof: o.proof } : {}
  };
}
function projectFinding(o) {
  let { place, ...rest } = o;
  return { id: createHash("sha256").update(`${o.check} ${place}`).digest("hex").slice(0, 10), page: place, ...rest };
}
function proofOf(who, request, got, right) {
  return {
    as: NAMES[who],
    request: hideRequest(request),
    status: got.status,
    answer: hidePrivate(got.text),
    ...right ? { rightUser: `${NAMES[right.who]} got status ${right.answer.status}` } : {}
  };
}
export {
  findingOf,
  projectFinding,
  proofOf
};
