import {
  existsSync,
  lstatSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, resolve, join } from "node:path";
import { uniqueLinkName } from "./create.ts";

export interface ProjectLink {
  /** Absolute path of the symlink inside the project folder. */
  link: string;
  /** Basename of the symlink (the entry as it appears in the project folder). */
  name: string;
  /** Absolute path the symlink points to. Empty string when unreadable. */
  target: string;
  /** True when the target no longer exists on disk. */
  broken: boolean;
}

export interface ProjectState {
  /** Absolute path of the project folder. */
  root: string;
  links: ProjectLink[];
}

export interface AddResult {
  added: { link: string; target: string; name: string }[];
  skipped: { path: string; reason: string }[];
}

export interface RemoveResult {
  removed: string[];
  missing: string[];
}

export interface EditOptions {
  toAdd: string[];
  toRemove: string[];
  cwd: string;
}

export interface EditResult {
  root: string;
  add: AddResult;
  remove: RemoveResult;
}

/**
 * Resolve a project folder from an optional name.
 * - With a name: `<cwd>/<name>` (the "run from the parent" workflow).
 * - Without a name: `cwd` itself (the "I'm inside the project" workflow).
 * Throws if the resolved path does not exist or is not a directory.
 */
export function resolveProjectRoot(name: string | undefined, cwd: string): string {
  const root = name ? resolve(cwd, name) : resolve(cwd);
  if (!existsSync(root)) {
    throw new Error(
      name
        ? `No virtual project named "${name}" at ${root}`
        : `No project here: ${root} does not exist`,
    );
  }
  if (!lstatSync(root).isDirectory()) {
    throw new Error(
      name
        ? `"${name}" is not a directory: ${root}`
        : `Not a directory: ${root}`,
    );
  }
  return root;
}

/**
 * Read the current state of a project folder: every symlink entry and its
 * (resolved) target. Non-symlink files are tolerated and skipped silently so
 * stray files never break listing/editing. Symlink read/stat errors are
 * reported as broken entries rather than aborting the whole read.
 */
export function readProject(root: string): ProjectState {
  const links: ProjectLink[] = [];
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch (e) {
    throw new Error(`Could not read project at ${root}: ${(e as Error).message}`);
  }

  for (const name of entries) {
    const link = join(root, name);
    let stat;
    try {
      stat = lstatSync(link);
    } catch {
      continue;
    }
    if (!stat.isSymbolicLink()) continue;

    let rawTarget = "";
    try {
      rawTarget = readlinkSync(link);
    } catch {
      links.push({ link, name, target: "", broken: true });
      continue;
    }
    const target = resolve(dirname(link), rawTarget);
    const broken = !existsSync(target);
    links.push({ link, name, target, broken });
  }

  links.sort((a, b) => a.name.localeCompare(b.name));
  return { root, links };
}

/**
 * Add symlinks for `paths` into the project folder `root`. Paths are resolved
 * against `cwd`. Adding a path that already links to the same resolved target
 * is a no-op (idempotent). Basename collisions with existing links produce a
 * `-2`, `-3`, ... suffix.
 */
export function addLinks(root: string, paths: string[], cwd: string): AddResult {
  const state = readProject(root);
  const usedNames = new Set(state.links.map((l) => l.name));
  const existingTargets = new Set(state.links.map((l) => l.target));

  const added: AddResult["added"] = [];
  const skipped: AddResult["skipped"] = [];

  for (const p of paths) {
    const target = resolve(cwd, p);
    if (!existsSync(target)) {
      skipped.push({ path: p, reason: `does not exist: ${target}` });
      continue;
    }
    try {
      if (!lstatSync(target).isDirectory()) {
        skipped.push({ path: p, reason: `not a directory: ${target}` });
        continue;
      }
    } catch (e) {
      skipped.push({ path: p, reason: String((e as Error).message || e) });
      continue;
    }

    if (existingTargets.has(target)) {
      skipped.push({ path: p, reason: "already linked" });
      continue;
    }

    const name = uniqueLinkName(target, usedNames);
    usedNames.add(name);
    existingTargets.add(target);

    const link = join(root, name);
    symlinkSync(target, link);
    added.push({ link, target, name });
  }

  return { added, skipped };
}

/**
 * Unlink symlinks by basename. Names that do not correspond to an existing
 * symlink entry are reported in `missing` (non-fatal) so callers can keep
 * going and report the full set of problems.
 */
export function removeLinks(root: string, linkNames: string[]): RemoveResult {
  const state = readProject(root);
  const byName = new Map(state.links.map((l) => [l.name, l]));

  const removed: string[] = [];
  const missing: string[] = [];

  for (const name of linkNames) {
    const link = byName.get(name);
    if (!link) {
      missing.push(name);
      continue;
    }
    try {
      unlinkSync(link.link);
      removed.push(name);
    } catch (e) {
      missing.push(`${name} (unlink failed: ${(e as Error).message || e})`);
    }
  }

  return { removed, missing };
}

/**
 * Apply an edit (remove first, then add) to the project at `root`.
 * Removing first means a `--remove x` followed by adding a different `./x`
 * reuses the freed name instead of producing `x-2`.
 */
export function applyEdit(root: string, opts: EditOptions): EditResult {
  const remove = removeLinks(root, opts.toRemove);
  const add = addLinks(root, opts.toAdd, opts.cwd);
  return { root, add, remove };
}

/**
 * Human-readable summary of an edit, mirroring `summarize` from create.ts.
 */
export function summarizeEdit(result: EditResult): string {
  const { root, add, remove } = result;
  const lines: string[] = [`Edited virtual project at ${root}`, ""];

  if (add.added.length > 0) {
    lines.push("Added:");
    for (const { name, target } of add.added) {
      lines.push(`  ${name} -> ${target}`);
    }
  }
  if (add.skipped.length > 0) {
    lines.push("Skipped:");
    for (const { path, reason } of add.skipped) {
      lines.push(`  ${path} (${reason})`);
    }
  }
  if (remove.removed.length > 0) {
    lines.push("Removed:");
    for (const name of remove.removed) {
      lines.push(`  ${name}`);
    }
  }
  if (remove.missing.length > 0) {
    lines.push("Not linked (nothing to remove):");
    for (const name of remove.missing) {
      lines.push(`  ${name}`);
    }
  }

  if (
    add.added.length === 0 &&
    add.skipped.length === 0 &&
    remove.removed.length === 0 &&
    remove.missing.length === 0
  ) {
    lines.push("Nothing to do.");
  }

  lines.push("", "Delete the virtual project with: rm -rf " + JSON.stringify(root));
  return lines.join("\n");
}

/**
 * Human-readable listing of a project's links. Broken targets are flagged.
 */
export function listProject(state: ProjectState): string {
  const { root, links } = state;
  const lines: string[] = [`Virtual project at ${root}`, ""];

  if (links.length === 0) {
    lines.push("(no symlinks)");
    lines.push("");
    lines.push(
      "This folder has no symlinks. Use `vp edit` to add some, or `vp -n <name> <paths>` to create a new project.",
    );
    return lines.join("\n");
  }

  const brokenCount = links.filter((l) => l.broken).length;
  for (const { name, target, broken } of links) {
    lines.push(`  ${name} -> ${target}${broken ? "  [broken]" : ""}`);
  }
  lines.push("");
  lines.push(
    `${links.length} link${links.length === 1 ? "" : "s"}${
      brokenCount > 0 ? `, ${brokenCount} broken` : ""
    }`,
  );
  if (brokenCount > 0) {
    lines.push("Repair broken links with: vp edit --remove <name> (then re-add).");
  }
  return lines.join("\n");
}
