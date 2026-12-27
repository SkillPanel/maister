/**
 * `workflow.mjs state-digest --state=<file>`: the digest of a run's state, for a
 * caller that decides on what it read and writes later.
 *
 * It is `sha256:<hex>` over the file's bytes as they stand on disk, line ends
 * included, so a caller that has the file can work it out itself. Handed back
 * in `write-state --based-on`, it refuses the write when the state has changed
 * since (`state-changed`); without that flag nothing reads it.
 *
 * Reads one file and writes nothing, so it takes no lock: the state writer
 * renames a whole file into place, and a reader gets the old one or the new.
 *
 * No stdio. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';

import { Refusal } from '../../../../lib/canonical.mjs';

/** A digest as the verb prints it. */
export const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** The digest of the state file `state`: `{ok, digest}`, or a refusal when it cannot be read. */
export function stateDigest({ state }) {
  try {
    return { ok: true, digest: digestOf(fs.readFileSync(state)) };
  } catch (err) {
    return { ok: false, errors: [new Refusal('state-digest-unreadable', `${state} cannot be read: ${err.message}. Point --state at the run's orchestrator-state.yml`)] };
  }
}

/** Throws `state-changed` when the state file `state` no longer has the digest `basedOn`. */
export function assertBasedOn(state, basedOn) {
  let now;
  try {
    now = digestOf(fs.readFileSync(state));
  } catch {
    now = null;
  }
  if (now === basedOn) return;
  throw new Refusal('state-changed', `the run's state has changed since the one this write was based on (${basedOn} then, ${now ?? 'no state that can be read'} now). `
    + 'Nothing was written. Read the state again, check that the write still holds, and send it with the digest state-digest prints now');
}

function digestOf(bytes) {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}
