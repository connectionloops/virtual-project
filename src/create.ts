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
    let linkName = basename(target) || "link";
    if (usedNames.has(linkName)) {
      let i = 2;
      while (usedNames.has(`${basename(target)}-${i}`)) i++;
      linkName = `${basename(target)}-${i}`;
    }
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
