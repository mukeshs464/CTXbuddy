import { createHash } from "node:crypto";
import type { SecurityFinding, SecurityProof } from "@ctx-compile/contract";
import type { Row } from "../access.js";
import { hidePrivate } from "../answers.js";
import type { Answer } from "../client.js";
import type { Decision } from "../verdict.js";
import { NAMES, type Who, type World } from "../world.js";

export interface Check {
  id: string;
  /** Number in the OWASP Application Security Verification Standard 5.0. */
  asvs: string;
  title: string;
  applies(row: Row): boolean;
  run(world: World, row: Row): Promise<Outcome>;
}

export interface Outcome extends Decision {
  proof?: SecurityProof;
}

export function findingOf(check: Check, row: Row, o: Outcome): SecurityFinding {
  const { page } = row;
  // A page only admins may use has one cause, whether nobody or a normal user got in.
  const cause = check.id === "login-required" && row.level === "admin" ? "admin-only" : check.id;
  const proven = o.result === "HOLE PROVEN" && !row.sure;
  return {
    id: createHash("sha256").update(`${check.id} ${page.id}`).digest("hex").slice(0, 10),
    check: check.id,
    asvs: check.asvs,
    page: page.id,
    ...(page.file ? { file: page.file, line: page.line } : {}),
    result: proven ? "POSSIBLE" : o.result,
    reason: proven ? `${o.reason}. The code does not say who may use this page: write it under \`access\` in safebuddy.yml` : o.reason,
    cause: `${cause}:${page.file ?? page.path}`,
    ...(o.proof ? { proof: o.proof } : {}),
  };
}

export function proofOf(who: Who, request: string, got: Answer, right?: { who: Who; answer: Answer }): SecurityProof {
  return {
    as: NAMES[who],
    request,
    status: got.status,
    answer: hidePrivate(got.text),
    ...(right ? { rightUser: `${NAMES[right.who]} got status ${right.answer.status}` } : {}),
  };
}
