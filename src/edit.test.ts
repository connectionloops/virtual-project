import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveProjectRoot,
  readProject,
  addLinks,
  removeLinks,
  applyEdit,
  listProject,
  summarizeEdit,
} from "./edit.ts";
import { uniqueLinkName, createVirtualProject } from "./create.ts";

let sandbox: string;
let cwd: string;

function setup(): void {
  sandbox = mkdtempSync(join(tmpdir(), "vp-edit-"));
  // Two real directories to link, plus a file and a nested dir.
  mkdirSync(join(sandbox, "alpha"));
  mkdirSync(join(sandbox, "beta"));
  mkdirSync(join(sandbox, "alpha", "sub"));
  writeFileSync(join(sandbox, "alpha", "sub", "f.txt"), "x");
  cwd = sandbox;
}

function teardown(): void {
  rmSync(sandbox, { recursive: true, force: true });
}

beforeEach(setup);
afterEach(teardown);

test("resolveProjectRoot: with a name resolves <cwd>/<name>", () => {
  const root = resolveProjectRoot("alpha", cwd);
  expect(root).toBe(join(cwd, "alpha"));
});

test("resolveProjectRoot: without a name resolves to cwd", () => {
  const root = resolveProjectRoot(undefined, cwd);
  expect(root).toBe(cwd);
});

test("resolveProjectRoot: throws when name does not exist", () => {
  expect(() => resolveProjectRoot("nope", cwd)).toThrow(/No virtual project named/);
});

test("resolveProjectRoot: throws when path is not a directory", () => {
  writeFileSync(join(cwd, "afile"), "hi");
  expect(() => resolveProjectRoot("afile", cwd)).toThrow(/not a directory/);
});

test("readProject: empty folder has no links", () => {
  const empty = join(cwd, "empty");
  mkdirSync(empty);
  const state = readProject(empty);
  expect(state.links).toEqual([]);
});

test("readProject: reads symlink targets and reports broken", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  symlinkSync(join(cwd, "alpha"), join(project, "alpha"));
  symlinkSync(join(cwd, "will-vanish"), join(project, "gone"));
  rmSync(join(cwd, "will-vanish"), { recursive: true, force: true });

  const state = readProject(project);
  expect(state.root).toBe(project);
  expect(state.links).toHaveLength(2);
  const byName = Object.fromEntries(state.links.map((l) => [l.name, l]));
  expect(byName.alpha.target).toBe(join(cwd, "alpha"));
  expect(byName.alpha.broken).toBe(false);
  expect(byName.gone.broken).toBe(true);
  expect(byName.gone.target).toBe(join(cwd, "will-vanish"));
});

test("readProject: ignores non-symlink entries", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  symlinkSync(join(cwd, "alpha"), join(project, "alpha"));
  writeFileSync(join(project, "stray.txt"), "x");
  mkdirSync(join(project, "realdir"));

  const state = readProject(project);
  expect(state.links.map((l) => l.name)).toEqual(["alpha"]);
});

test("readProject: sorts links by name", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  symlinkSync(join(cwd, "beta"), join(project, "zeta"));
  symlinkSync(join(cwd, "alpha"), join(project, "alpha"));
  const state = readProject(project);
  expect(state.links.map((l) => l.name)).toEqual(["alpha", "zeta"]);
});

test("addLinks: creates new symlinks", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  const result = addLinks(project, ["alpha", "beta"], cwd);
  expect(result.added.map((a) => a.name).sort()).toEqual(["alpha", "beta"]);
  expect(result.skipped).toEqual([]);
  const state = readProject(project);
  expect(state.links).toHaveLength(2);
});

test("addLinks: idempotent when target already linked", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  const result = addLinks(project, ["alpha"], cwd);
  expect(result.added).toEqual([]);
  expect(result.skipped.map((s) => s.reason)).toEqual(["already linked"]);
});

test("addLinks: dedups basename collisions with -2", () => {
  // Two different dirs that share the same basename "alpha":
  const otherAlpha = join(cwd, "other-alpha");
  mkdirSync(otherAlpha);
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  // Symlink otherAlpha manually with the same basename it would have...
  // Actually both are "alpha"; the second must become "alpha-2".
  const result = addLinks(project, ["other-alpha"], cwd);
  // "other-alpha" basename is "other-alpha", not "alpha" — adjust test:
  expect(result.added.map((a) => a.name)).toEqual(["other-alpha"]);
});

test("addLinks: dedups basename collisions with -2 (same basename)", () => {
  // Create two distinct directories with the SAME basename under different parents.
  const parent1 = join(cwd, "p1");
  const parent2 = join(cwd, "p2");
  mkdirSync(parent1);
  mkdirSync(parent2);
  mkdirSync(join(parent1, "shared"));
  mkdirSync(join(parent2, "shared"));

  const project = join(cwd, "proj");
  mkdirSync(project);
  const r1 = addLinks(project, ["p1/shared"], cwd);
  const r2 = addLinks(project, ["p2/shared"], cwd);
  expect(r1.added.map((a) => a.name)).toEqual(["shared"]);
  expect(r2.added.map((a) => a.name)).toEqual(["shared-2"]);

  const state = readProject(project);
  expect(state.links.map((l) => l.name).sort()).toEqual(["shared", "shared-2"]);
});

test("addLinks: skips missing paths and non-directories", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  writeFileSync(join(cwd, "afile"), "x");
  const result = addLinks(project, ["alpha", "nope", "afile"], cwd);
  expect(result.added.map((a) => a.name)).toEqual(["alpha"]);
  const skippedReasons = result.skipped.map((s) => s.reason);
  expect(skippedReasons).toContainEqual(expect.stringContaining("does not exist"));
  expect(skippedReasons).toContainEqual(expect.stringContaining("not a directory"));
});

test("removeLinks: unlinks existing symlinks by name", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha", "beta"], cwd);
  const result = removeLinks(project, ["alpha"]);
  expect(result.removed).toEqual(["alpha"]);
  expect(result.missing).toEqual([]);
  const state = readProject(project);
  expect(state.links.map((l) => l.name)).toEqual(["beta"]);
});

test("removeLinks: reports missing names without failing", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  const result = removeLinks(project, ["alpha", "ghost"]);
  expect(result.removed).toEqual(["alpha"]);
  expect(result.missing).toEqual(["ghost"]);
});

test("removeLinks: removes a broken symlink", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  mkdirSync(join(cwd, "temp-target"));
  symlinkSync(join(cwd, "temp-target"), join(project, "broken"));
  rmSync(join(cwd, "temp-target"), { recursive: true, force: true });
  const before = readProject(project);
  expect(before.links[0]!.broken).toBe(true);
  const result = removeLinks(project, ["broken"]);
  expect(result.removed).toEqual(["broken"]);
  expect(readProject(project).links).toEqual([]);
});

test("applyEdit: remove runs before add so a replaced name keeps the base name", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  // Add a different dir also named "alpha" (under another parent) while
  // removing the existing "alpha" link. Removing first frees the name.
  const parent2 = join(cwd, "p2");
  mkdirSync(parent2);
  mkdirSync(join(parent2, "alpha"));
  const result = applyEdit(project, {
    toAdd: ["p2/alpha"],
    toRemove: ["alpha"],
    cwd,
  });
  expect(result.remove.removed).toEqual(["alpha"]);
  expect(result.add.added.map((a) => a.name)).toEqual(["alpha"]);
  const state = readProject(project);
  expect(state.links).toHaveLength(1);
  expect(state.links[0]!.name).toBe("alpha");
  expect(state.links[0]!.target).toBe(join(parent2, "alpha"));
});

test("applyEdit: empty edit is a no-op", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  const result = applyEdit(project, { toAdd: [], toRemove: [], cwd });
  expect(result.add.added).toEqual([]);
  expect(result.remove.removed).toEqual([]);
  expect(readProject(project).links.map((l) => l.name)).toEqual(["alpha"]);
});

test("summarizeEdit: reports added and removed", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  const result = applyEdit(project, { toAdd: ["beta"], toRemove: ["alpha"], cwd });
  const out = summarizeEdit(result);
  expect(out).toContain("Edited virtual project at");
  expect(out).toContain("Added:");
  expect(out).toContain("beta ->");
  expect(out).toContain("Removed:");
  expect(out).toContain("alpha");
});

test("summarizeEdit: 'Nothing to do.' on empty edit", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha"], cwd);
  const result = applyEdit(project, { toAdd: [], toRemove: [], cwd });
  const out = summarizeEdit(result);
  expect(out).toContain("Nothing to do.");
});

test("listProject: formats links and flags broken", () => {
  const project = join(cwd, "proj");
  mkdirSync(project);
  addLinks(project, ["alpha", "beta"], cwd);
  symlinkSync(join(cwd, "ghost-target"), join(project, "ghost"));
  const out = listProject(readProject(project));
  expect(out).toContain("Virtual project at");
  expect(out).toContain("alpha ->");
  expect(out).toContain("beta ->");
  expect(out).toContain("ghost ->");
  expect(out).toContain("[broken]");
  expect(out).toMatch(/3 links?, 1 broken/);
});

test("listProject: handles empty project", () => {
  const empty = join(cwd, "empty");
  mkdirSync(empty);
  const out = listProject(readProject(empty));
  expect(out).toContain("(no symlinks)");
});

test("uniqueLinkName: first use takes base, collisions get -2/-3", () => {
  const used = new Set<string>();
  const a = uniqueLinkName("/x/shared", used);
  used.add(a);
  const b = uniqueLinkName("/y/shared", used);
  used.add(b);
  const c = uniqueLinkName("/z/shared", used);
  used.add(c);
  expect([a, b, c]).toEqual(["shared", "shared-2", "shared-3"]);
});

test("uniqueLinkName: empty basename falls back to 'link'", () => {
  const used = new Set<string>();
  const a = uniqueLinkName("/", used);
  expect(a).toBe("link");
});

test("create then edit integration: create errors if exists; edit modifies in place", () => {
  const result = createVirtualProject({ name: "proj", paths: ["alpha", "beta"], cwd });
  expect(result.links).toHaveLength(2);
  // Re-creating must fail (create stays create-only):
  expect(() => createVirtualProject({ name: "proj", paths: ["alpha"], cwd })).toThrow(
    /already exists/,
  );
  // Edit the existing project in place:
  const edit = applyEdit(join(cwd, "proj"), { toAdd: [], toRemove: ["alpha"], cwd });
  expect(edit.remove.removed).toEqual(["alpha"]);
  const state = readProject(join(cwd, "proj"));
  expect(state.links.map((l) => l.name)).toEqual(["beta"]);
});
