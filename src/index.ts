#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { createVirtualProject, summarize } from "./create.ts";
import { fzfAvailable, selectDirectoriesInteractive, promptName } from "./select.ts";

const VERSION = "0.1.0";

const HELP = `vp (Virtual Project) v${VERSION}

Create a virtual project directory composed of symlinks to real directories.
The virtual project is created in the current working directory.

USAGE
  vp                              Interactive mode (fzf directory browser)
  vp -n <name> <path>...          Non-interactive mode
  vp -h | --help                  Show this help
  vp -v | --version               Show version

OPTIONS
  -n, --name <name>               Name of the virtual project folder.
                                  When set, the trailing positional args
                                  are treated as directories to link.
  -h, --help                      Print this help and exit.
  -v, --version                   Print version and exit.

ARGUMENTS
  paths                           One or more directories to symlink into the
                                  virtual project. May be relative paths. Only
                                  used with -n/--name.

EXAMPLES
  vp
      Opens an fzf directory *browser* rooted at the current working directory.
      Only immediate subdirectories of the current browsing directory are
      shown (no recursion). Navigate with:
        TAB         descend into the highlighted directory
        SHIFT-TAB   go up one directory
        RETURN      toggle the highlighted directory in the selection
        ESC         finish browsing, then name the virtual project
        CTRL-C      cancel
      The current browsing path, marked count, and shortcuts are shown in the
      on-screen status bar. After ESC, you are prompted for a name: if given,
      the project is created; if left blank, nothing is created.

  vp -n "monorepo" ./backend ./frontend ../shared
      Creates ./monorepo/ with symlinks backend, frontend, shared.

NOTES
  - Symlinks use absolute targets, so the virtual project is safe to move.
  - Deleting the virtual project (rm -rf <name>) never deletes the originals.
  - Requires: bun, fzf (fzf only needed for interactive mode).
`;

function fail(msg: string, code = 1): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(code);
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: Bun.argv.slice(2),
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
    // Non-interactive mode.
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

  // Interactive mode.
  if (positionals.length > 0) {
    fail(
      "Positional paths are only allowed with -n/--name. Use `vp` with no args for interactive mode.",
    );
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(HELP);
    fail("Interactive mode requires a TTY. Use: vp -n <name> <path>...");
  }

  if (!fzfAvailable()) {
    fail(
      "fzf was not found on PATH. Install it (https://github.com/junegunn/fzf) or use: vp -n <name> <path>...",
    );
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
