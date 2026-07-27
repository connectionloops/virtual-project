import { readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { emitKeypressEvents } from "node:readline";

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "venv",
  "dist",
  "build",
  "target",
]);

interface Key {
  name?: string;
  ctrl?: boolean;
  shift?: boolean;
}

function directoriesAt(path: string): string[] {
  try {
    return readdirSync(path)
      .filter((name) => {
        if (name.startsWith(".") || SKIPPED_DIRECTORIES.has(name)) return false;
        try {
          return statSync(join(path, name)).isDirectory();
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function printable(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]/g, "\ufffd");
}

function truncate(value: string, width: number): string {
  if (width <= 1) return value.slice(0, Math.max(0, width));
  return value.length > width ? value.slice(0, width - 1) + "\u2026" : value;
}

/**
 * Open a dependency-free directory browser rooted at `root`.
 *
 * Navigation:
 *   Up/Down    move the highlight
 *   TAB        descend into the highlighted directory
 *   Shift-TAB  go up one directory
 *   RETURN     toggle the highlighted directory in the selection
 *   ESC        confirm the marked directories
 *   CTRL-C     cancel
 *
 * Typing filters the directories in the current view. Hidden directories and
 * common noisy directories are omitted.
 *
 * `options.initialMarked` (absolute target paths) pre-seeds the selection so
 * callers can show an existing project's links as already marked, which is
 * what `vp edit` uses: toggling a mark off means "remove this link".
 *
 * Returns the selected absolute paths, or `null` if the user cancelled.
 * Requires a TTY.
 */
export function selectDirectoriesInteractive(
  root: string,
  options: { initialMarked?: string[] } = {},
): Promise<string[] | null> {
  const input = process.stdin;
  const output = process.stdout;

  if (!input.isTTY || !output.isTTY || !input.setRawMode) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let browsing = root;
    let query = "";
    let cursor = 0;
    let offset = 0;
    let finished = false;
    const marked = new Set<string>(options.initialMarked ?? []);
    const wasRaw = input.isRaw;

    const visibleDirectories = () => {
      const directories = directoriesAt(browsing);
      if (!query) return directories;
      const needle = query.toLocaleLowerCase();
      return directories.filter((name) =>
        name.toLocaleLowerCase().includes(needle),
      );
    };

    const render = () => {
      const directories = visibleDirectories();
      cursor = Math.max(0, Math.min(cursor, directories.length - 1));

      const rows = Math.max(8, output.rows || 24);
      const columns = Math.max(20, output.columns || 80);
      const listHeight = Math.max(1, rows - 7);

      if (cursor < offset) offset = cursor;
      if (cursor >= offset + listHeight) offset = cursor - listHeight + 1;
      offset = Math.max(
        0,
        Math.min(offset, Math.max(0, directories.length - listHeight)),
      );

      const lines = [
        truncate(`Browsing: ${printable(browsing)}`, columns),
        truncate(`Marked: ${marked.size}`, columns),
        truncate(
          `Selected: ${
            marked.size > 0
              ? [...marked].map((path) => printable(basename(path))).join(", ")
              : "(none)"
          }`,
          columns,
        ),
        truncate(`Filter: ${query || "(type to filter)"}`, columns),
        truncate(
          "\u2191/\u2193 move  TAB descend  \u21e7TAB up  RETURN mark  ESC done  CTRL-C cancel",
          columns,
        ),
        "",
      ];

      const page = directories.slice(offset, offset + listHeight);
      for (let index = 0; index < page.length; index++) {
        const absoluteIndex = offset + index;
        const name = page[index]!;
        const selected = absoluteIndex === cursor ? ">" : " ";
        const marker = marked.has(join(browsing, name)) ? "\u25cf" : "\u25cb";
        lines.push(
          truncate(`${selected} ${marker} ${printable(name)}/`, columns),
        );
      }

      if (directories.length === 0) {
        lines.push(query ? "  No matching directories" : "  No directories");
      }

      output.write("\x1b[H\x1b[2J" + lines.join("\n"));
    };

    const complete = (result: string[] | null) => {
      if (finished) return;
      finished = true;
      input.removeListener("keypress", onKeypress);
      process.removeListener("SIGWINCH", render);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\x1b[?25h\x1b[?1049l");
      resolve(result);
    };

    const changeDirectory = (next: string) => {
      browsing = next;
      query = "";
      cursor = 0;
      offset = 0;
      render();
    };

    const onKeypress = (text: string, key: Key) => {
      const directories = visibleDirectories();

      if (key.ctrl && key.name === "c") {
        complete(null);
        return;
      }

      switch (key.name) {
        case "escape":
          complete([...marked]);
          return;
        case "up":
          cursor = Math.max(0, cursor - 1);
          break;
        case "down":
          cursor = Math.min(Math.max(0, directories.length - 1), cursor + 1);
          break;
        case "pageup":
          cursor = Math.max(0, cursor - Math.max(1, (output.rows || 24) - 7));
          break;
        case "pagedown":
          cursor = Math.min(
            Math.max(0, directories.length - 1),
            cursor + Math.max(1, (output.rows || 24) - 7),
          );
          break;
        case "tab":
          if (key.shift) {
            changeDirectory(dirname(browsing));
          } else if (directories[cursor]) {
            changeDirectory(join(browsing, directories[cursor]));
          }
          return;
        case "return":
        case "enter": {
          const name = directories[cursor];
          if (name) {
            const selected = join(browsing, name);
            if (marked.has(selected)) marked.delete(selected);
            else marked.add(selected);
          }
          break;
        }
        case "backspace":
          query = query.slice(0, -1);
          cursor = 0;
          offset = 0;
          break;
        default:
          if (key.ctrl && key.name === "u") {
            query = "";
            cursor = 0;
            offset = 0;
          } else if (!key.ctrl && text && /^[^\x00-\x1f\x7f]$/.test(text)) {
            query += text;
            cursor = 0;
            offset = 0;
          } else {
            return;
          }
      }

      render();
    };

    emitKeypressEvents(input);
    input.on("keypress", onKeypress);
    process.on("SIGWINCH", render);
    input.setRawMode(true);
    input.resume();
    output.write("\x1b[?1049h\x1b[?25l");
    render();
  });
}

/**
 * Prompt the user for a virtual project name on stdin.
 * Returns the trimmed name, or empty string if the user left it blank.
 */
export function promptName(defaultName = "virtual-project"): Promise<string> {
  process.stdout.write(
    `Name for the virtual project [${defaultName}, or leave blank to cancel]: `,
  );
  return new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.once("data", (data) => {
      process.stdin.pause();
      resolve(String(data).trim());
    });
  });
}
