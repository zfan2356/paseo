import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const repositories = z.array(
  z
    .string()
    .refine((entry) => entry.split("/").every((part) => part && part !== "." && part !== "..")),
);
const run = promisify(execFile);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);

async function git(root: string, ...args: string[]) {
  const { stdout } = await run("git", ["--no-optional-locks", "-C", root, ...args], {
    env,
    timeout: 5000,
    encoding: "utf8",
  });
  return stdout;
}

async function isCheckout(root: string, base: string, allowed: Set<string>) {
  if (!root.startsWith(base + sep) || /\p{Cc}/u.test(root) || (await realpath(root)) !== root)
    return false;
  const [top, common] = (
    await git(root, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")
  ).split("\n");
  if (top !== root || !common || !allowed.has(relative(base, await realpath(common)))) return false;
  // A copied .git file can point to a real repository from an unregistered directory.
  const listed = await git(root, "worktree", "list", "--porcelain", "-z");
  return listed.split("\0\0").some((record) => record.startsWith(`worktree ${root}\0HEAD `));
}

export async function allowedProjects(paths: string[], home = homedir()): Promise<string[]> {
  const file = join(home, ".agents/skills/paseo-session-projects/repositories.json");
  const allowed = new Set(repositories.parse(JSON.parse(await readFile(file, "utf8"))));
  const base = await realpath(join(home, "wxg"));
  const result: string[] = [];
  for (const root of new Set(paths)) {
    // Old labels can point to deleted worktrees. Keep other checkouts available.
    if (await isCheckout(root, base, allowed).catch(() => false)) result.push(root);
  }
  return result;
}
