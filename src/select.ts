import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Check whether fzf is available on PATH.
 */
export function fzfAvailable(): boolean {
  const result = spawnSync("command", ["-v", "fzf"], { shell: true });
  return result.status === 0;
}

/**
 * The helper shell script that powers the browser. It has four subcommands:
 *   list <browsingFile> <marksFile>
 *       Prints a status line (current dir + marked count) followed by one
 *       line per immediate subdirectory, formatted as "<marker>\t<name>".
 *       Hidden dirs and common noisy dirs (node_modules, venv, dist, build,
 *       target) are skipped.
 *   descend <browsingFile> <name>
 *       Sets the browsing dir to <browsingDir>/<name> (if it is a directory).
 *   up <browsingFile>
 *       Sets the browsing dir to its parent.
 *   toggle <browsingFile> <marksFile> <name>
 *       Toggles <browsingDir>/<name> in the marks file.
 */
const HELPER_SCRIPT = `#!/bin/sh
set -eu
sub="$1"
BF="$2"
case "$sub" in
  list)
    MF="$3"
    b=$(cat "$BF")
    count=$(cat "$MF" 2>/dev/null | wc -l)
    count=$(printf '%s' "$count" | tr -d ' \\t')
    printf 'Browsing: %s  |  Marked: %s\\n' "$b" "$count"
    for d in "$b"/*/ ; do
      [ -d "$d" ] || continue
      name=$(basename "$d")
      case "$name" in
        node_modules|venv|dist|build|target) continue ;;
      esac
      abs="$b/$name"
      if grep -qxFe "$abs" "$MF" 2>/dev/null; then m="\u25CF"; else m="\u25CB"; fi
      printf '%s\\t%s\\n' "$m" "$name"
    done
    ;;
  descend)
    name="$3"
    b=$(cat "$BF")
    new="$b/$name"
    [ -d "$new" ] && printf '%s\\n' "$new" > "$BF"
    ;;
  up)
    b=$(cat "$BF")
    parent=$(dirname "$b")
    printf '%s\\n' "$parent" > "$BF"
    ;;
  toggle)
    MF="$3"; name="$4"
    b=$(cat "$BF")
    abs="$b/$name"
    if grep -qxFe "$abs" "$MF" 2>/dev/null; then
      grep -vxFe "$abs" "$MF" > "$MF.tmp" && mv "$MF.tmp" "$MF"
    else
      printf '%s\\n' "$abs" >> "$MF"
    fi
    ;;
esac
`;

/** Single-quote a string for safe embedding in a shell command. */
function sq(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Open an fzf directory *browser* rooted at `root`.
 *
 * Navigation:
 *   TAB        descend into the highlighted directory
 *   Shift-TAB  go up one directory
 *   Ctrl-Space toggle the highlighted directory in the selection
 *   ENTER      confirm — create the project from all marked directories
 *   ESC        cancel
 *
 * Only immediate subdirectories of the current "browsing" directory are shown
 * (no recursion). The browsing directory starts at `root` and is tracked in a
 * temp file so it survives fzf reloads. Marked directories are accumulated in
 * another temp file; on ENTER fzf `become`s `cat` on that file, emitting the
 * selected absolute paths on stdout.
 *
 * Returns the selected absolute paths, or `null` if the user cancelled.
 * Requires a TTY.
 */
export function selectDirectoriesInteractive(
  root: string,
): Promise<string[] | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return Promise.resolve(null);
  }

  const tmp = mkdtempSync(join(tmpdir(), "vp-browse-"));
  const scriptPath = join(tmp, "vp-browse.sh");
  const browsingFile = join(tmp, "browsing");
  const marksFile = join(tmp, "marks");

  writeFileSync(scriptPath, HELPER_SCRIPT, { mode: 0o700 });
  // Seed browsing dir with the root; start with an empty marks file.
  writeFileSync(browsingFile, root + "\n");
  closeSync(openSync(marksFile, "w"));

  const sB = sq(browsingFile);
  const sM = sq(marksFile);
  const sS = sq(scriptPath);

  const header =
    "TAB descend  \u21E7TAB up  RETURN toggle mark  ESC done  CTRL-C cancel";

  const args = [
    "--height", "60%",
    "--layout", "reverse",
    "--border",
    "--prompt", "browsing> ",
    "--header", header,
    "--header-lines", "1",
    "--delimiter", "\t",
    "--with-nth", "1,2",
    "--tiebreak", "index",
    "--preview", `cd "$(cat ${sB})" && ls -la {2} | head -40`,
    "--preview-window", "right:50%:wrap",
    "--bind", `tab:execute(${sS} descend ${sB} {2})+reload(${sS} list ${sB} ${sM})`,
    "--bind", `btab:execute(${sS} up ${sB})+reload(${sS} list ${sB} ${sM})`,
    "--bind", `enter:execute(${sS} toggle ${sB} ${sM} {2})+reload(${sS} list ${sB} ${sM})`,
    "--bind", `esc:become(cat ${sM})`,
  ];

  // Initial source: run the lister and pipe into fzf. Subsequent refreshes
  // happen via the `reload(...)` actions above.
  const lister = spawn(scriptPath, ["list", browsingFile, marksFile], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const fzf = spawn("fzf", args, { stdio: ["pipe", "pipe", "inherit"] });

  lister.stdout.on("error", () => {});
  fzf.stdin.on("error", () => {});
  lister.stdout.pipe(fzf.stdin);
  lister.on("error", () => {});

  const chunks: Buffer[] = [];
  fzf.stdout?.on("data", (c: Buffer) => chunks.push(c));

  return new Promise((done) => {
    fzf.on("close", (code) => {
      const out = Buffer.concat(chunks).toString("utf8");
      // Clean up temp dir.
      try {
        spawnSync("rm", ["-rf", tmp], { stdio: "ignore" });
      } catch {
        /* ignore */
      }
      // code 0 => ESC (become cat marksFile) — return marks (possibly []).
      // non-zero => CTRL-C / abort — return null.
      if (code === 0) {
        const selected = out
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        done(selected);
      } else {
        done(null);
      }
    });
    fzf.on("error", () => {
      try {
        spawnSync("rm", ["-rf", tmp], { stdio: "ignore" });
      } catch {
        /* ignore */
      }
      done(null);
    });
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
