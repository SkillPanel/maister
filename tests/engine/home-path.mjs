import os from 'node:os';

/** `words` with the home folder in place of its `~`. */
export const withHome = words => words.replace('~', os.homedir());
