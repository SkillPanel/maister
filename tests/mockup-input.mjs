// The one place a test writes a mockup turn's input. A turn's input sits in the version folder
// `turn.mjs begin` made; the tests hand over the body they care about, screens with their markup and
// styles inline, and this lays it out as a turn writes it.
//
// An html sketch is drawn as files: `style.css` (the screens' styles joined in order), one drawing group
// by default (or the groups a test names), each screen's markup in `.draw/<slug>.html`, each group's
// screens in `.draw/<group>.json`, and `.turn.json` listing `groups` with no `screens`. Every other turn
// (ascii, prototype, a written scope) writes `.turn.json` as given.
import fs from 'node:fs';
import path from 'node:path';

/** What a turn's input holds when a test names nothing: an html sketch turn with no grounding. */
export const turnInputDefaults = () => ({ note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false } });

/** The input a turn is given: the defaults, then `body` over them. */
export const turnInput = (body = {}) => ({ ...turnInputDefaults(), ...body });

/** The group a test's screens are drawn in when it names none. */
export const DEFAULT_GROUP = 'main';

/**
 * Write one turn's input into `versionDir` (the version folder `begin` returned) and return the path of
 * its `.turn.json`. `body` is the turn's own keys (format, screens with inline `html`/`css`, drop, scope,
 * against, note, ...). For an html sketch, `groups` maps each group id to its screens' slugs, in drawing
 * order (one group holding every screen when not given), `styles` maps a group id to its `<group>.css`,
 * and every screen needs its `slug`; a screen with `from` gets no markup file.
 */
export function writeMockupInput(versionDir, body = {}, { groups, styles = {} } = {}) {
  const input = turnInput(body);
  const file = path.join(versionDir, '.turn.json');
  if (input.format !== 'html' || input.fidelity !== 'sketch' || !Array.isArray(input.screens)) {
    fs.writeFileSync(file, JSON.stringify(input, null, 2));
    return file;
  }
  const { screens, ...turn } = input;
  for (const screen of screens) {
    if (typeof screen.slug !== 'string') throw new Error(`an html sketch's screen needs its slug: ${JSON.stringify(screen)}`);
  }
  const drawn = groups ?? (screens.length ? { [DEFAULT_GROUP]: screens.map(screen => screen.slug) } : {});
  const draw = path.join(versionDir, '.draw');
  fs.mkdirSync(draw, { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'style.css'), screens.map(screen => screen.css ?? '').filter(css => css !== '').join('\n'));
  for (const [group, slugs] of Object.entries(drawn)) {
    const entries = slugs.map(slug => {
      const screen = screens.find(each => each.slug === slug);
      if (!screen) throw new Error(`group ${group} names ${slug}, which the body does not send`);
      const { html, css, ...entry } = screen;
      if (entry.from === undefined) fs.writeFileSync(path.join(draw, `${slug}.html`), html ?? '');
      return entry;
    });
    fs.writeFileSync(path.join(draw, `${group}.json`), JSON.stringify({ screens: entries }, null, 2));
    if (styles[group] !== undefined) fs.writeFileSync(path.join(draw, `${group}.css`), styles[group]);
  }
  fs.writeFileSync(file, JSON.stringify({ ...turn, groups: Object.keys(drawn) }, null, 2));
  return file;
}
