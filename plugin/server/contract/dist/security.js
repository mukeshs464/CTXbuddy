// packages/contract/dist/security.js
import { z } from "../../vendor/zod.js";
var SECURITY_RESULTS = ["HOLE PROVEN", "POSSIBLE", "SAFE", "NOT CHECKED", "DOESN'T APPLY"], FIX_VERDICTS = ["CLOSED", "STILL OPEN", "BROKE SOMETHING", "NOT PROVEN"], SEVERITIES = ["high", "medium", "low"], proof = z.object({
  /** Who sent it: "nobody", "user B", ... Never a cookie or token. */
  as: z.string(),
  request: z.string(),
  status: z.number().int(),
  /** Part of the answer, with private values hidden. */
  answer: z.string(),
  /** What the user who is allowed to do this got. */
  rightUser: z.string().optional()
}), finding = z.object({
  /** The same hole keeps the same id in every run. */
  id: z.string(),
  check: z.string(),
  asvs: z.string(),
  page: z.string(),
  file: z.string().optional(),
  line: z.number().int().optional(),
  result: z.enum(SECURITY_RESULTS),
  reason: z.string(),
  /** How much harm it can do; absent means high. */
  severity: z.enum(SEVERITIES).optional(),
  /** Holes with the same cause are fixed together. */
  cause: z.string(),
  proof: proof.optional()
}), accessRow = z.object({
  page: z.string(),
  level: z.enum(["anyone", "user", "owner", "admin"]),
  sure: z.boolean(),
  why: z.string(),
  guards: z.array(z.string())
}), securityReportSchema = z.object({
  schemaVersion: z.literal("1"),
  kind: z.enum(["check", "proof"]),
  runId: z.string().min(1),
  createdAt: z.string(),
  commit: z.string(),
  access: z.array(accessRow),
  findings: z.array(finding),
  /** Kinds of attack this version cannot do yet, so that no reader takes a clean table for a full check. */
  notCovered: z.array(z.string()),
  notes: z.array(z.string()),
  proof: z.object({
    ref: z.string(),
    cause: z.string(),
    verdict: z.enum(FIX_VERDICTS),
    reasons: z.array(z.string()),
    tests: z.string()
  }).optional()
});
export {
  FIX_VERDICTS,
  SECURITY_RESULTS,
  SEVERITIES,
  securityReportSchema
};
