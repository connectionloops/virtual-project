import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { resolve, join, basename } from "node:path";

export interface CreateOptions {
  name: string;
  paths: string[];
  cwd: string;
}

export interface CreateResult {
  root: string;
  links: { link: string; target: string }[];
}

/**
 * Pick a basename-derived link name not already present in `usedNames`.
 * Collisions are suffixed `-2`, `-3`, ... The chosen name is added to
 * `usedNames` so subsequent calls keep deduping.
 */
export function uniqueLinkName(target: string, usedNames: Set<string>): string {
  const base = basename(target) || "link";
  if (!usedNames.has(base)) {
    return base;
  }
  let i = 2;
  while (usedNames.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

export function createVirtualProject(opts: CreateOptions): CreateResult {
  const { name, paths, cwd } = opts;

  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error("Virtual project name cannot be empty.");
  }

  const resolvedPaths = paths.map((p) => resolve(cwd, p));

  for (const p of resolvedPaths) {
    if (!existsSync(p)) {
      throw new Error(`Path does not exist: ${p}`);
    }
    if (!lstatSync(p).isDirectory()) {
      throw new Error(`Path is not a directory: ${p}`);
    }
  }

  if (resolvedPaths.length === 0) {
    throw new Error("No directories provided.");
  }

  const root = resolve(cwd, trimmedName);
  if (existsSync(root)) {
    throw new Error(`A virtual project named "${trimmedName}" already exists at ${root}`);
  }

  mkdirSync(root, { recursive: true });

  const usedNames = new Set<string>();
  const links: { link: string; target: string }[] = [];

  for (const target of resolvedPaths) {
    const linkName = uniqueLinkName(target, usedNames);
    usedNames.add(linkName);

    const linkPath = join(root, linkName);
    symlinkSync(target, linkPath);
    links.push({ link: linkPath, target });
  }

  return { root, links };
}

export function summarize(result: CreateResult): string {
  const lines = [`Created virtual project at ${result.root}`, "", "Symlinks:"];
  for (const { link, target } of result.links) {
    lines.push(`  ${basename(link)} -> ${target}`);
  }
  lines.push(
    "",
    "Delete the virtual project with: rm -rf " + JSON.stringify(result.root),
  );
  return lines.join("\n");
}
