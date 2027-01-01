// packages/router/dist/githubRepo.js
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile), SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/, FULL_HTTPS_GITHUB_REGEX = /^https:\/\/github\.com\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+?)(?:\.git)?\/?$/, SHORTHAND_GITHUB_REGEX = /^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+?)(?:\.git)?$/, GitHubRepoValidationError = class extends Error {
  constructor(message) {
    super(message), this.name = "GitHubRepoValidationError";
  }
};
function validateSegment(segment, label) {
  if (!segment || !SAFE_SEGMENT.test(segment))
    throw new GitHubRepoValidationError(`Invalid GitHub ${label} "${segment}". Only alphanumeric, '.', '_', and '-' characters are allowed.`);
  if (segment.startsWith("-"))
    throw new GitHubRepoValidationError(`Invalid GitHub ${label} "${segment}": cannot start with "-".`);
  if (segment === "." || segment === ".." || segment.includes(".."))
    throw new GitHubRepoValidationError(`Invalid GitHub ${label} "${segment}": path traversal sequences are not allowed.`);
}
function parseGitHubRepoUrl(input) {
  let trimmed = (input ?? "").trim();
  if (!trimmed)
    throw new GitHubRepoValidationError("Repository URL is required (e.g. https://github.com/owner/repo or owner/repo).");
  if (/[\s\0;&|$`<>\\]/.test(trimmed))
    throw new GitHubRepoValidationError("Invalid GitHub repository URL: contains disallowed characters.");
  let match = FULL_HTTPS_GITHUB_REGEX.exec(trimmed);
  if (!match) {
    if (trimmed.includes("://") || trimmed.startsWith("git@") || trimmed.includes(":"))
      throw new GitHubRepoValidationError("Only public https://github.com/<owner>/<repo> URLs or <owner>/<repo> shorthands are supported.");
    match = SHORTHAND_GITHUB_REGEX.exec(trimmed);
  }
  if (!match)
    throw new GitHubRepoValidationError("Expected https://github.com/<owner>/<repo> or <owner>/<repo>.");
  let owner = match[1], repo = match[2];
  return validateSegment(owner, "owner"), validateSegment(repo, "repo"), {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`
  };
}
async function loadGitHubRepo(repoUrl, refresh = !1) {
  let { owner, repo, canonicalUrl } = parseGitHubRepoUrl(repoUrl), baseDir = path.resolve(path.join(os.tmpdir(), "ctx-compile-repos")), targetDir = path.resolve(path.join(baseDir, `${owner}__${repo}`));
  if (!targetDir.startsWith(`${baseDir}${path.sep}`))
    throw new GitHubRepoValidationError("Resolved target directory escaped cache root.");
  let exists = !1;
  try {
    exists = (await fs.stat(targetDir)).isDirectory();
  } catch {
    exists = !1;
  }
  if (exists && !refresh)
    return {
      repoUrl: canonicalUrl,
      owner,
      repo,
      localPath: targetDir,
      cached: !0,
      cloneTimeMs: 0
    };
  await fs.mkdir(baseDir, { recursive: !0 }), exists && await fs.rm(targetDir, { recursive: !0, force: !0 });
  let start = performance.now();
  try {
    try {
      await runGitClone(canonicalUrl, targetDir);
    } catch (firstErr) {
      let msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (/schannel|SEC_E_|CRYPT_E_/i.test(msg))
        await fs.rm(targetDir, { recursive: !0, force: !0 }).catch(() => {
        }), await runGitClone(canonicalUrl, targetDir, [
          "-c",
          "http.sslBackend=openssl"
        ]);
      else
        throw firstErr;
    }
  } catch (err) {
    await fs.rm(targetDir, { recursive: !0, force: !0 }).catch(() => {
    });
    let detail = err instanceof Error ? err.message : "Unknown git clone error";
    throw new Error(`Failed to clone ${canonicalUrl}. Ensure it is a public GitHub repository and git is installed. (${detail})`);
  }
  let cloneTimeMs = Math.max(1, Math.round(performance.now() - start));
  return {
    repoUrl: canonicalUrl,
    owner,
    repo,
    localPath: targetDir,
    cached: !1,
    cloneTimeMs
  };
}
async function runGitClone(canonicalUrl, targetDir, extraGitArgs = []) {
  await execFileAsync("git", [...extraGitArgs, "clone", "--depth", "1", "--single-branch", canonicalUrl, targetDir], {
    timeout: 6e4,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0"
    }
  });
}
export {
  GitHubRepoValidationError,
  loadGitHubRepo,
  parseGitHubRepoUrl
};
