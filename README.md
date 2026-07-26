# Virtual Project (`vp`)

`vp` lets you create a **virtual project** — a single folder that groups real
directories from anywhere on your filesystem via symlinks — extremely quickly.

## Why

When using AI coding agents (OpenCode, Codex, Claude Code, etc.), you typically
launch them from a single project directory. If a task spans multiple projects,
you're left with two awkward options:

- **Start the agent from a parent directory.** This bloats the context and can
  make the agent explore unrelated code, hurting focus and cost.
- **Create a temp directory and move/copy projects into it.** This disrupts your
  existing layout, breaks git/configs, and requires cleanup.

`vp` gives you a third option: a throwaway virtual folder of symlinks that
presents a unified view of the projects you care about right now — **without
moving anything**.

## How `vp` helps

`vp` creates a virtual project directory by placing symlinks to your selected
directories inside a new folder. Symlinks use **absolute targets**, so the
virtual project is safe to move or rename. Deleting it never touches the
originals.

## Prerequisites

| Tool  | Required for                | Install                                   |
| ----- | --------------------------- | ----------------------------------------- |
| [fzf] | Interactive mode only       | https://github.com/junegunn/fzf           |

Verify it is on your PATH (only needed for interactive mode):

```sh
fzf --version   # e.g. 0.57.x
```

> Non-interactive mode (`-n`) works without `fzf`.
> [Bun] is only required to build from source.

## Installation

### npm

```sh
npm install -g virtual-project
```

Then verify:

```sh
vp --version
```

### From source (Bun)

```sh
git clone https://github.com/connectionloops/virtual-project
cd virtual-project
bun install        # no runtime dependencies; installs dev tooling only
bun run build      # bundles dist/index.js (runs on stock Node)
bun link           # registers the `vp` command on your PATH
```

After `bun link`, verify:

```sh
vp --version
```

To upgrade later, `git pull` in the clone and re-run `bun run build && bun link`.

## Releasing

Releases are published to npm automatically via GitHub Actions using
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) —
no npm tokens are stored in the repo.

1. Bump `version` in `package.json` and commit.
2. Tag the commit: `git tag v0.X.Y && git push --tags`.
3. The `Publish` workflow runs, builds, and publishes to npm with provenance.

## Usage

### Interactive

```sh
vp
```

Opens an `fzf` directory **browser** rooted at the **current working
directory**. Only immediate subdirectories of the current "browsing"
directory are shown (no recursion); the browsing directory starts at the cwd.

| Key            | Action                                            |
| -------------- | ------------------------------------------------- |
| <kbd>Tab</kbd> | Descend into the highlighted directory            |
| <kbd>Shift</kbd>+<kbd>Tab</kbd> | Go up one directory                 |
| <kbd>Return</kbd> | Toggle highlighted dir in selection            |
| <kbd>Esc</kbd> | Finish browsing, then name the project           |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> | Cancel                                    |

The current browsing path, the number of marked directories, and the keyboard
shortcuts are shown in an on-screen status bar. After <kbd>Esc</kbd> you are
prompted for a name: if you give one, the virtual project is created; if you
leave it blank, nothing is created.

### Non-interactive

```sh
vp -n "virtual-project-1" {path1} {path2} {path3}...
```

Creates a `virtual-project-1/` folder containing `path1`, `path2`, `path3` as
symlinks. Paths may be relative to the current working directory.

### Examples

```sh
# Interactive: pick directories with fzf, then name the project
vp

# Group three services into one virtual workspace
vp -n "monorepo" ./backend ./frontend ../shared

# Link a sibling repo in for a cross-cutting task
vp -n "refactor" ./app ~/projects/utils
```

### Deleting a virtual project

Treat it like any other folder:

```sh
rm -rf virtual-project-1
```

Deleting the virtual project removes only the symlinks — **the original
directories are untouched**.

## CLI reference

```
vp (Virtual Project) v0.1.0

USAGE
  vp                              Interactive mode (fzf directory browser)
  vp -n <name> <path>...          Non-interactive mode
  vp -h | --help                  Show this help
  vp -v | --version               Show version

OPTIONS
  -n, --name <name>               Name of the virtual project folder.
  -h, --help                      Print this help and exit.
  -v, --version                   Print version and exit.

ARGUMENTS
  paths                           Directories to symlink into the project.
                                  May be relative. Only used with -n/--name.
```

Run `vp --help` anywhere to see the same reference.

## How it works

1. Each provided/selected directory is resolved to an **absolute path** and
   validated (must exist and be a directory).
2. A new folder named after your project is created in the **current working
   directory** (an error is raised if it already exists).
3. A symlink is created inside it for each target, named after the target's
   basename. If two targets share a basename, the second gets a `-2`, `-3`, …
   suffix.
4. The originals are never modified, moved, or deleted.

## License

MIT
