/**
 * Start a program by its bare name, as a shell would.
 *
 * Why this module exists. Node looks a bare name up in the folders of the
 * PATH and gives up at the first one it is refused: under a sandbox that hides
 * one folder, `git` then answers EPERM although a later folder holds a git the
 * sandbox lets run. A shell passes such a folder over. `startProgram` does the
 * same: when the start itself was refused, it looks the program up on its own
 * and starts it by its full path. A program that is refused there too answers
 * with that refusal, so a caller tells the two apart by nothing new.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The start errors that a blocked folder of the PATH can cause. */
const REFUSED = new Set(['EPERM', 'EACCES']);

/** The full path of the first `name` on the PATH of `env` that is a file this process may run, or null. */
export function programOnPath(name, env = process.env) {
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not there, or a folder this process may not look into.
    }
  }
  return null;
}

/** `spawnSync(name, args, options)`, tried again by full path when the start was refused. */
export function startProgram(name, args, options = {}) {
  const result = spawnSync(name, args, options);
  if (!REFUSED.has(result.error?.code) || process.platform === 'win32' || name.includes('/')) return result;
  const file = programOnPath(name, options.env ?? process.env);
  return file === null ? result : spawnSync(file, args, options);
}
