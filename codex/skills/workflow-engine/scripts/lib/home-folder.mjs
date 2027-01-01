/**
 * The machine's home folder in words that are compared. A driver may write `~`
 * for it in all it shows and sends back, while the run keeps the path, so both
 * sides are compared with `~`. Nothing recorded is changed.
 */

import fs from 'node:fs';
import os from 'node:os';

const LETTER = '\\p{L}\\p{N}\\p{M}';
let patterns = null;

/** The folder as it is set and as the disk names it, a whole part of a path alone; on Windows with either slash, doubled or not. */
function patternsOf() {
  const windows = process.platform === 'win32';
  const folders = new Set();
  try {
    folders.add(os.homedir());
    folders.add(fs.realpathSync.native(os.homedir()));
  } catch { /* the folder as it is set is enough */ }
  return [...folders].map(folder => String(folder ?? '').split(windows ? /[\\/]+/ : /\/+/).filter(Boolean)).flatMap(parts => {
    const drive = windows && /^[A-Za-z]:$/.test(parts[0] ?? '') ? parts.shift() : null;
    if (parts.length === 0) return [];
    const slash = windows ? '[\\\\/]{1,2}' : '/';
    const path = parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(slash);
    return [new RegExp(`(?<![${LETTER}_.~-])${drive === null ? '' : `(?:${drive}|/${drive[0]})`}${slash}${path}(?![${LETTER}_@+~$%-]|\\.[${LETTER}_.-])`, process.platform === 'linux' ? 'gu' : 'giu')];
  });
}

/** `text` with the home folder written `~`, for comparing only. */
export const withoutHome = text => (patterns ??= patternsOf()).reduce((out, each) => out.replace(each, '~'), String(text ?? ''));

/** How words compare with the recorded question `asked`: with `~` for the home folder where the question has a `~`, as a driver sends it back, else as they are. */
export const asIn = asked => (String(asked ?? '').includes('~') ? withoutHome : text => String(text ?? ''));
