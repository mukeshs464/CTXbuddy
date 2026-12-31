// packages/mcp-server/dist/proofBase.js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isSafeRef } from "./devbuddy.js";
var COPY_PREFIX = "ctx-base-", STALE_MS = 6 * 36e5;
function git(cwd, ...args) {
  let r = spawnSync("git", args, { cwd, encoding: "utf-8", windowsHide: !0 });
  return r.status === 0 ? r.stdout.trim() : null;
}
function commitOf(cwd, ref) {
  return git(cwd, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`) || null;
}
function mainBranches(cwd) {
  let remote = git(cwd, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"), names = ["main", "master", "origin/main", "origin/master"];
  return remote ? [.../* @__PURE__ */ new Set([remote.replace(/^origin\//, ""), remote, ...names])] : names;
}
function proofBase(repoPath, ref, base) {
  if (!isSafeRef(ref))
    return null;
  let open = commitOf(repoPath, "HEAD"), fix = commitOf(repoPath, ref);
  if (base !== void 0) {
    let chosen = isSafeRef(base) ? commitOf(repoPath, base) : null;
    if (!chosen)
      throw new Error(`base: cannot find the branch or commit "${base}" in this repository.`);
    if (chosen === fix)
      throw new Error(`base: "${base}" is the same commit as ${ref}; there is nothing to compare.`);
    return chosen === open ? null : { commit: chosen, label: `${chosen.slice(0, 7)} (${base})` };
  }
  if (!open || !fix || git(repoPath, "merge-base", "--is-ancestor", fix, open) === null)
    return null;
  for (let name of mainBranches(repoPath)) {
    let left = commitOf(repoPath, name) && git(repoPath, "merge-base", fix, name)?.split(/\s+/)[0];
    if (left && left !== fix)
      return { commit: left, label: `${left.slice(0, 7)} (where ${ref} left ${name})` };
  }
  throw new Error(`The open commit already contains ${ref}, and so does the main branch, so there is no version without the fix to compare with. Pass \`base\`: the commit before the fix.`);
}
function removeStaleCopies(repoPath) {
  for (let line of (git(repoPath, "worktree", "list", "--porcelain") ?? "").split(/\r?\n/)) {
    if (!line.startsWith("worktree "))
      continue;
    let dir = path.resolve(line.slice(9)), parent = path.dirname(dir);
    if (!path.basename(parent).startsWith(COPY_PREFIX))
      continue;
    let made = fs.statSync(parent, { throwIfNoEntry: !1 })?.birthtimeMs;
    made !== void 0 && Date.now() - made > STALE_MS && removeCopy(repoPath, parent, dir);
  }
}
function removeCopy(repoPath, parent, dir) {
  git(repoPath, "worktree", "remove", "--force", dir);
  try {
    fs.rmSync(parent, { recursive: !0, force: !0 });
  } catch {
  }
  git(repoPath, "worktree", "prune");
}
function copyAt(repoPath, commit) {
  removeStaleCopies(repoPath);
  let parent = fs.mkdtempSync(path.join(os.tmpdir(), COPY_PREFIX)), dir = path.join(parent, "app"), remove = () => removeCopy(repoPath, parent, dir), hooks = `core.hooksPath=${path.join(parent, "no-hooks")}`, made = git(repoPath, "-c", hooks, "worktree", "add", "--detach", dir, commit), cwd = path.join(dir, git(repoPath, "rev-parse", "--show-prefix") ?? "");
  if (made === null || !fs.existsSync(cwd))
    throw remove(), new Error(`Could not make a copy of commit ${commit.slice(0, 7)} to compare with.`);
  return { cwd, remove };
}
export {
  copyAt,
  proofBase
};
