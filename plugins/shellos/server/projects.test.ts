import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { allowedProjects } from "./projects.js";

let home: string;
let root: string;
let repo: string;
let policy: string;
function git(...args: string[]) {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args]);
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "shellos-projects-")));
  root = join(home, "wxg");
  repo = join(root, "project");
  const skill = join(home, ".agents/skills/paseo-session-projects");
  await mkdir(skill, { recursive: true });
  policy = join(skill, "repositories.json");
  await writeFile(policy, '["project/.git"]');
  git("init", "-q", "-b", "main", repo);
  git("-C", repo, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "fixture");
});
afterEach(() => rm(home, { recursive: true, force: true }));

it("recognizes new registered worktrees and reads changes to the skill policy", async () => {
  const linked = join(root, "训练 1");
  const bare = join(root, "tokenizer");
  const other = join(root, "tokenizer-v2");
  git("clone", "-q", "--bare", repo, bare);
  git("-C", bare, "worktree", "add", "-q", other);
  const paths = [repo, linked, bare, other];
  expect(await allowedProjects(paths, home)).toEqual([repo]);
  git("-C", repo, "worktree", "add", "-q", "-b", "feature/train", linked);
  expect(await allowedProjects(paths, home)).toEqual([repo, linked]);
  await writeFile(policy, '["tokenizer"]');
  expect(await allowedProjects(paths, home)).toEqual([other]);
  await rm(other, { recursive: true });
  expect(await allowedProjects(paths, home)).toEqual([]);
});

it("rejects a nested repo, a copied .git pointer, an independent clone and an outside checkout", async () => {
  const outside = join(home, "outside");
  const alias = join(root, "alias");
  const clone = join(root, "clones/project");
  const nested = join(repo, "nested");
  const fake = join(root, "fake");
  git("-C", repo, "worktree", "add", "-q", outside);
  await symlink(outside, alias, "dir");
  git("clone", "-q", repo, clone);
  git("init", "-q", nested);
  await mkdir(fake);
  await writeFile(join(fake, ".git"), `gitdir: ${repo}/.git\n`);
  const subdir = join(repo, "src");
  await mkdir(subdir);
  expect(await allowedProjects([outside, alias, nested, fake, clone, subdir, repo], home)).toEqual([
    repo,
  ]);
});

it("never falls back to allowing all when the skill is missing or damaged", async () => {
  await rm(policy);
  await expect(allowedProjects([repo], home)).rejects.toThrow();
  for (const invalid of ["bad", '["../wxg/project/.git"]', '["/tmp"]']) {
    await writeFile(policy, invalid);
    await expect(allowedProjects([repo], home)).rejects.toThrow();
  }
});
