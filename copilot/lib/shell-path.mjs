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

/** `file` as a shell reads it, `slashPath`'s spelling: bare, or in single quotes when it holds whitespace. */
export function shellPath(file, platform = process.platform) {
  const shown = slashPath(file, platform);
  return /\s/.test(shown) ? `'${shown.replace(/'/g, "'\\''")}'` : shown;
}
