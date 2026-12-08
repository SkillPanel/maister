// The one place a test writes a mockup turn's input file. A turn's input is `.turn.json` in the version
// folder `turn.mjs begin` made; the tests hand over the body they care about and this adds the keys every
// turn carries. Today the screens sit inline in the file. `groups` names the screens of each drawing group
// and is accepted now so a test can say it; it changes nothing until the input's layout does.
import fs from 'node:fs';
import path from 'node:path';

/** What a turn's input holds when a test names nothing: an html sketch turn with no grounding. */
export const turnInputDefaults = () => ({ note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false } });

/** The input a turn is given: the defaults, then `body` over them. */
export const turnInput = (body = {}) => ({ ...turnInputDefaults(), ...body });

/**
 * Write one turn's input into `versionDir` (the version folder `begin` returned) and return its path.
 * `body` is the turn's own keys (format, screens with inline `html`/`css`, drop, scope, against, note, ...).
 * `groups` is optional and not used yet.
 */
export function writeMockupInput(versionDir, body = {}, { groups } = {}) {
  void groups;
  const file = path.join(versionDir, '.turn.json');
  fs.writeFileSync(file, JSON.stringify(turnInput(body), null, 2));
  return file;
}
