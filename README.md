# Virtual Project (`vp`)

Create a focused workspace from directories scattered across your filesystem.
`vp` links them into one disposable folder without moving or copying anything.

## Why

Cross-repository work is awkward when your coding agent expects a single
working directory. Opening a broad parent folder exposes unrelated code, which
can send the agent exploring in the wrong direction and waste both time and
tokens. Copying or moving projects can disrupt your layout and configuration;
it also doesn't scale when the same repository needs to appear in multiple
groups.

What you really want is one workspace containing only the projects relevant to
the task.

## How `vp` helps

`vp` creates that workspace as a directory of absolute symlinks. Your tools get
one focused root while every repository, Git history, and local configuration
stays exactly where it is.

```text
cross-service-fix/
├── api    -> /Users/you/projects/api
├── web    -> /Users/you/projects/web
└── shared -> /Users/you/libraries/shared
```

The workspace can be moved, renamed, or deleted without affecting the source
directories.

## Install

```sh
npm install -g @connectionloops/virtual-project

# or
bun add -g @connectionloops/virtual-project
```

`vp` has no external runtime dependencies.

## Use

### Non-interactive

Pass a name and one or more directories:

```sh
vp -n "monorepoX" ./backend ./frontend ../shared
```

Paths may be absolute or relative to the current directory.

```text
vp                              # interactive browser
vp -n <name> <path>...          # create directly
vp -h, --help                   # help
vp -v, --version                # version
```

### Interactive

Run `vp` from the directory where you want to create the workspace:

```sh
vp
```

The built-in browser lets you navigate, filter, and mark directories:

| Key                             | Action                      |
| ------------------------------- | --------------------------- |
| <kbd>Up</kbd>/<kbd>Down</kbd>   | Move the selection          |
| Type / <kbd>Backspace</kbd>     | Filter the current view     |
| <kbd>Tab</kbd>                  | Enter a directory           |
| <kbd>Shift</kbd>+<kbd>Tab</kbd> | Go to the parent directory  |
| <kbd>Return</kbd>               | Mark or unmark              |
| <kbd>Esc</kbd>                  | Finish and name the project |
| <kbd>Ctrl</kbd>+<kbd>C</kbd>    | Cancel                      |

The browser shows the current path and selected projects. Hidden directories
and common dependency/build directories are omitted.

## How it works

`vp` validates each directory, creates the named workspace in the current
directory, and adds one symlink per selection. Duplicate directory names
receive a numeric suffix such as `shared-2`.

To remove a workspace:

```sh
rm -rf monorepoX
```

Only the workspace and its symlinks are removed. The linked directories remain
untouched.

## Develop

[Bun](https://bun.sh/) is required only when building from source.

```sh
git clone https://github.com/connectionloops/virtual-project.git
cd virtual-project
bun install
bun run build
bun link
```

The build produces a standalone Node.js CLI in `dist/index.js`.

Releases are published through GitHub Actions with npm trusted publishing:
bump the version in `package.json`, commit, and push to `main`.

## License

MIT
