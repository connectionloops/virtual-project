#!/usr/bin/env node
import { parseArgs } from "node:util";
import { lstatSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { createVirtualProject, summarize } from "./create.ts";
import { selectDirectoriesInteractive, promptName } from "./select.ts";
import {
  resolveProjectRoot,
  readProject,
  addLinks,
  removeLinks,
  applyEdit,
  summarizeEdit,
  listProject,
} from "./edit.ts";

const VERSION = "0.3.0";

const HELP = `vp (Virtual Project) v${VERSION}

Create or edit a virtual project directory composed of symlinks to real
directories. The virtual project lives in the current working directory (or
is the current working directory itself, for \`edit\`/\`ls\`).

USAGE
  vp                              Interactive directory browser (create)
  vp -n <name> <path>...          Non-interactive create
  vp edit [<name>] [<path>...]    Edit an existing project
  vp edit [<name>] --remove <link>...
                                  Remove links by name
  vp ls [<name>]                  List a project's links
  vp -h | --help                  Show this help
  vp -v | --version               Show version

CREATING
  vp                              Browse from cwd, mark directories, name the
                                  project on finish. The project is created as
                                  <cwd>/<name>.
  vp -n <name> <path>...          Create <cwd>/<name> with one symlink per path.
                                  Errors if <name> already exists.

EDITING (links live in an existing project folder)
  vp edit                         Edit the project in cwd. With no add paths and
                                  no --remove, opens the interactive browser.
  vp edit <name>                  Edit <cwd>/<name> (run from the parent).
  vp edit <name> <path>...        Add <path>... as links in <cwd>/<name>.
  vp edit <name> --remove <link>  Remove links by name (repeat --remove per
                                  link, or pass the link path).
  vp edit <path>...               Add paths to the project in cwd.
  vp edit --remove <link>         Remove a link from the project in cwd.

  <name> vs <path> disambiguation: the first positional is treated as a project
  name only when it contains no "/" and <cwd>/<name> exists as a directory.
  Otherwise every positional is an add path against the project in cwd. To add
  a directory whose bare name collides with an existing subdirectory of cwd,
  prefix it with "./" (e.g. \`vp edit ./src\`).

  Interactive edit reuses the directory browser with the project's current
  links pre-marked. Toggle a mark off to remove that link. Broken links are
  not pre-marked, so finishing the browser cleans them up. The browser roots
  at cwd for the from-parent workflow, or at the parent of cwd when editing
  the project in place.

LISTING
  vp ls                           List links in the project at cwd.
  vp ls <name>                    List links in <cwd>/<name>. Broken targets
                                  are flagged [broken].

OPTIONS
  -n, --name <name>               Name of the virtual project folder (create).
  --remove <link>                 Link name to remove (edit; repeatable).
  -h, --help                      Print this help and exit.
  -v, --version                   Print version and exit.

ARGUMENTS
  paths                           Directories to symlink into the project.
                                  Relative paths resolve against cwd.

EXAMPLES
  vp
      Opens a directory browser rooted at cwd. Navigation:
        UP/DOWN     move the highlight
        TYPE        filter directories in the current view
        BACKSPACE   remove a character from the filter
        TAB         descend into the highlighted directory
        SHIFT-TAB   go up one directory
        RETURN      toggle the highlighted directory in the selection
        ESC         finish browsing, then name the virtual project
        CTRL-C      cancel
      After ESC, you are prompted for a name: if given, the project is
      created; if left blank, nothing is created.

  vp -n "monorepo" ./backend ./frontend ../shared
      Creates ./monorepo/ with symlinks backend, frontend, shared.

  cd monorepo && vp edit ../api
      Adds ../api as a link in the project at cwd.

  cd monorepo && vp edit --remove frontend
      Removes the "frontend" link from the project at cwd.

  vp edit monorepo --remove frontend
      Same thing, run from the parent directory.

  vp ls monorepo
      Lists the links in ./monorepo.

NOTES
  - Symlinks use absolute targets, so the virtual project is safe to move.
  - Deleting the virtual project (rm -rf <name>) never deletes the originals.
  - No external runtime dependencies.
`;

const EDIT_HELP = `vp edit [<name>] [<path>...] [--remove <link>...]

Edit an existing virtual project by adding and/or removing symlinks.

USAGE
  vp edit                         Edit the project in cwd (interactive browser
                                  when no add/remove is given).
  vp edit <name>                  Edit <cwd>/<name>.
  vp edit <name> <path>...        Add paths as links.
  vp edit <name> --remove <link>  Remove a link by name (repeat --remove).
  vp edit <path>...               Add paths to the project in cwd.
  vp edit --remove <link>         Remove a link from the project in cwd.

The first positional is a project name only when it has no "/" and
<cwd>/<name> exists as a directory; otherwise all positionals are add paths
for the project in cwd.

EXAMPLES
  vp edit ../api                  Add ../api to the project at cwd.
  vp edit myproj ../api           Add ../api to <cwd>/myproj.
  vp edit --remove old --remove x Remove links "old" and "x" from cwd project.
  vp edit myproj --remove old     Remove "old" from <cwd>/myproj.
  vp edit                         Interactive browser (cwd is the project).
  vp edit myproj                  Interactive browser (<cwd>/myproj).

OPTIONS
  --remove <link>                 Link name (or link path) to remove. Repeatable.
  -h, --help                      Show this help and exit.
`;

const LS_HELP = `vp ls [<name>]

List the symlinks in a virtual project folder, with broken-target flags.

USAGE
  vp ls                           List the project at cwd.
  vp ls <name>                    List <cwd>/<name>.

EXAMPLES
  vp ls
  vp ls monorepo

OPTIONS
  -h, --help                      Show this help and exit.
`;

function fail(msg: string, code = 1): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(code);
}

function looksLikeProjectName(value: string, cwd: string): boolean {
  if (value.includes("/")) return false;
  try {
    return lstatSync(resolve(cwd, value)).isDirectory();
  } catch {
    return false;
  }
}

function normalizeRemoveName(value: string): string {
  return value.includes("/") ? basename(value) : value;
}

async function runEdit(args: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        remove: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) {
    fail(String((e as Error).message || e));
  }

  const { values, positionals } = parsed;

  if (values.help) {
    process.stdout.write(EDIT_HELP);
    process.exit(0);
  }

  const cwd = process.cwd();
  const removeNames = (values.remove ?? []).map(normalizeRemoveName);

  // Decide whether positionals[0] is a project name or the first add path.
  let name: string | undefined;
  let addPaths: string[];
  if (positionals.length > 0 && looksLikeProjectName(positionals[0]!, cwd)) {
    name = positionals[0];
    addPaths = positionals.slice(1);
  } else {
    addPaths = positionals;
  }

  const isNonInteractive = addPaths.length > 0 || removeNames.length > 0;

  let root: string;
  try {
    root = resolveProjectRoot(name, cwd);
  } catch (e) {
    fail(String((e as Error).message || e));
  }

  if (isNonInteractive) {
    try {
      const result = applyEdit(root, { toAdd: addPaths, toRemove: removeNames, cwd });
      process.stdout.write(summarizeEdit(result) + "\n");
    } catch (e) {
      fail(String((e as Error).message || e));
    }
    return;
  }

  // Interactive edit.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(EDIT_HELP);
    fail(
      "Interactive edit requires a TTY. Use: vp edit [<name>] <path>... or --remove <link>",
    );
  }

  const state = readProject(root);
  // Pre-mark only non-broken targets so broken links drop out on commit.
  const initialMarked = state.links.filter((l) => !l.broken).map((l) => l.target);
  const existingByName = new Map(state.links.map((l) => [l.target, l.name]));
  const existingTargets = new Set(state.links.map((l) => l.target));

  // Browse from cwd for the from-parent workflow; from the parent of cwd when
  // editing the project in place (cwd's own contents are the links, not repos).
  const browseRoot = name ? cwd : dirname(cwd);

  const selected = await selectDirectoriesInteractive(browseRoot, { initialMarked });
  if (selected === null) {
    process.stdout.write("Cancelled.\n");
    process.exit(0);
  }

  const marked = new Set(selected);
  const toAdd: string[] = [];
  for (const target of marked) {
    if (!existingTargets.has(target)) toAdd.push(target);
  }
  const toRemove: string[] = [];
  for (const target of existingTargets) {
    if (!marked.has(target)) {
      const linkName = existingByName.get(target);
      if (linkName) toRemove.push(linkName);
    }
  }

  if (toAdd.length === 0 && toRemove.length === 0) {
    process.stdout.write("No changes.\n");
    process.exit(0);
  }

  try {
    const result = applyEdit(root, { toAdd, toRemove, cwd });
    process.stdout.write("\n" + summarizeEdit(result) + "\n");
  } catch (e) {
    fail(String((e as Error).message || e));
  }
}

function runList(args: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) {
    fail(String((e as Error).message || e));
  }

  const { values, positionals } = parsed;

  if (values.help) {
    process.stdout.write(LS_HELP);
    process.exit(0);
  }

  const cwd = process.cwd();
  const name = positionals[0];

  let root: string;
  try {
    root = resolveProjectRoot(name, cwd);
  } catch (e) {
    fail(String((e as Error).message || e));
  }

  try {
    const state = readProject(root);
    process.stdout.write(listProject(state) + "\n");
  } catch (e) {
    fail(String((e as Error).message || e));
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const sub = argv[0];

  if (sub === "edit") {
    await runEdit(argv.slice(1));
    return;
  }
  if (sub === "ls") {
    runList(argv.slice(1));
    return;
  }

  // Existing create flow.
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        name: { type: "string", short: "n" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) {
    fail(String((e as Error).message || e));
  }

  const { values, positionals } = parsed;

  if (values.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  if (values.version) {
    process.stdout.write(`vp ${VERSION}\n`);
    process.exit(0);
  }

  const cwd = process.cwd();

  if (values.name !== undefined) {
    // Non-interactive create mode.
    const name = values.name;
    if (!name) fail("Virtual project name cannot be empty.");
    if (positionals.length === 0) {
      fail("No directories provided. Usage: vp -n <name> <path>...");
    }
    try {
      const result = createVirtualProject({ name, paths: positionals, cwd });
      process.stdout.write(summarize(result) + "\n");
    } catch (e) {
      fail(String((e as Error).message || e));
    }
    return;
  }

  // Interactive create mode.
  if (positionals.length > 0) {
    fail(
      "Positional paths are only allowed with -n/--name. Use `vp` with no args for interactive mode, or `vp edit` to modify an existing project.",
    );
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(HELP);
    fail("Interactive mode requires a TTY. Use: vp -n <name> <path>...");
  }

  const selected = await selectDirectoriesInteractive(cwd);
  if (selected === null) {
    // Hard cancel (Ctrl-C).
    process.stdout.write("Cancelled.\n");
    process.exit(0);
  }
  if (selected.length === 0) {
    process.stdout.write(
      "No directories selected. Exited without creating project.\n",
    );
    process.exit(0);
  }

  const name = await promptName();
  if (!name) {
    process.stdout.write(
      "Exited without creating project as no name was given.\n",
    );
    process.exit(0);
  }
  try {
    const result = createVirtualProject({ name, paths: selected, cwd });
    process.stdout.write("\n" + summarize(result) + "\n");
  } catch (e) {
    fail(String((e as Error).message || e));
  }
}

main().catch((e) => fail(String((e as Error).message || e)));
