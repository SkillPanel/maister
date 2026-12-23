/**
 * A path as a printed command names it.
 *
 * It sits at the plugin root because the hooks and the workflow engine both
 * print commands for a session to run. A session may run one in bash, zsh, Git
 * Bash or PowerShell, and the text is the same for all of them.
 *
 * On Windows `\` becomes `/`: bash drops a bare `\`, while Node and PowerShell
 * take `/` in a Windows path. Everywhere else `\` is a legal character in a
 * file name and stays.
 *
 * Only for printed text. A path that is stored, or that a program compares,
 * keeps the platform's own spelling.
 *
 * Zero dependencies, Node >= 20.
 */

/** `file` with `/` for `\` on Windows, unquoted: a folder a reader puts at the front of a path in a command. */
export function slashPath(file, platform = process.platform) {
  return platform === 'win32' ? file.replace(/\\/g, '/') : file;
}

/**
 * The characters no shell reads anything into inside a path; any other puts the
 * path in quotes. `~` is in Windows' short names (`RUNNER~1`), and `…` stands
 * for a script's path in the session-start line. `#` is plain on Windows alone:
 * only zsh reads it, and cmd.exe takes no single quotes, so there `C:/src/C#`
 * works bare and not quoted.
 */
const PLAIN = /^[\p{L}\p{M}\p{N}_./:@+~=%…-]+$/u;
const PLAIN_ON_WINDOWS = /^[\p{L}\p{M}\p{N}_./:@+~=%…#-]+$/u;

/** What ends a `'…'` string: PowerShell takes a typographic quote for a plain one. */
const QUOTES = /['‘’‚‛]/g;

/** What some shell still reads inside `"…"`. */
const LIVE = /[$`"“”„\\!]/;

/**
 * `file` as a shell reads it, `slashPath`'s spelling: bare when every character
 * is plain, else in single quotes. A path holding a quote goes in double quotes,
 * or, beside a character still live in those, has each quote in a pair of its
 * own: after bash's `'\''` escape PowerShell would run a `$(…)`.
 */
export function shellPath(file, platform = process.platform) {
  const shown = slashPath(file, platform);
  if ((platform === 'win32' ? PLAIN_ON_WINDOWS : PLAIN).test(shown)) return shown;
  const escaped = shown.replace(QUOTES, `'"$&"'`);
  return escaped !== shown && !LIVE.test(shown) ? `"${shown}"` : `'${escaped}'`;
}

/** The path `shellPath` printed as `word`, or a session quoted as bash does, its quotes gone; a bare word as it stands. */
export function unquoted(word) {
  if (!/^(?:'[^']*'|"[^"]*"|\\')+$/.test(word)) return word;
  return word.replace(/'([^']*)'|"([^"]*)"|\\'/g, (_, single, double) => single ?? double ?? "'");
}
