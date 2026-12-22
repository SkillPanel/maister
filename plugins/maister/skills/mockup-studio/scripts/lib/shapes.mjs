/**
 * The mockup studio's contract: the workflow's inputs and run record, the
 * folder layout a turn writes, and the shape of every file in it, each key
 * declared once with its type and whether every file of that kind carries it.
 *
 * Why this module exists. A driver binding to the `mockup-studio` workflow, a
 * caller reading a mockups folder and the scripts that write it all need the
 * same names. The scripts (`turn.mjs`, `frames.mjs`) take their shapes from
 * here, and the plugin's interface file is generated from here, so what a
 * reader diffs between two commits is what the scripts write.
 *
 * A declaration is `{type, required}`, and for a map `keys`, for a list
 * `items`, for a closed string `values`, for a value described elsewhere `see`
 * — the form of the workflow engine's `interface-shapes.mjs`. `type` is one
 * JSON type, or several joined by `|`: `string`, `boolean`, `integer`,
 * `object`, `array`, `null`. A value that can be null is a union such as
 * `string|null`. A workflow input also carries `input_type` (the engine's
 * input type), `default` when it has one and `maps_to` (the turn input it
 * becomes); a run-record value carries `value_type` (the engine's value type).
 *
 * No command text lives here: the next-turn recipe is described by workflow,
 * inputs and values, and the scripts return codes, never a command to type.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

/** The built-in workflow a driver binds to, and its one node. */
export const WORKFLOW_NAME = 'mockup-studio';
export const TURN_NODE = 'turn';

/** The version `grounding.json` carries, raised when its shape changes in a way a reader must know. */
export const GROUNDING_SCHEMA_VERSION = 1;

/**
 * The formats a version can be written in: drawn screens (`html`, `ascii`), or
 * a written scope (`scope`), a version that is its `scope.md` and holds no
 * screens.
 */
export const FORMATS = ['html', 'ascii', 'scope'];

/** How far a version goes: still screens, or a working page the screens are exported from. */
export const FIDELITIES = ['sketch', 'prototype'];

/** Why a version holds less than the note asked for. A closed set: the manifest's `degraded` names only these. */
export const DEGRADED_REASONS = ['no-node', 'render-touches-dom', 'render-failed', 'grounding-unavailable', 'incomplete', 'reference-missing'];

/**
 * What a grounding source is. A `screen` source backs one or more of the
 * pack's reference pages, which name it; every other kind backs the pack as a
 * whole.
 */
export const SOURCE_KINDS = ['theme', 'tokens', 'lockfile', 'shell', 'i18n', 'screen'];

/** A version id, and a screen slug, as patterns (strings, so the declarations stay plain data). */
export const VERSION_PATTERN = '^v\\d{3,}$';
export const SLUG_PATTERN = '^[a-z0-9]+(-[a-z0-9]+)*$';

/** The width, in CSS pixels, a screen's phone version is drawn at and framed to. */
export const PHONE_WIDTH = 390;

/**
 * How a screen is pictured: the width a desktop drawing is pictured and framed
 * at, the phone width (`PHONE_WIDTH`), the tallest and the largest picture
 * kept (in pixels, and 2 MB as bytes), the device pixel ratio a picture is
 * taken at, and the fragment that holds a page's motion still.
 */
export const CAPTURE = {
  desktop_width: 1280,
  phone_width: PHONE_WIDTH,
  max_height: 6000,
  max_bytes: 2 * 1024 * 1024,
  pixel_ratio: 1,
  still_fragment: 'still',
};

/**
 * Why a screen's picture is not there after the check, in the order the check
 * tests a file: no file (`browser-refused` when the session said its real
 * browser call was refused, else `no-browser-tool` when it said it had none and
 * no shell browser tool is on the machine, else `missing`), not a PNG, not the declared width, taller than `max_height`, larger
 * than `max_bytes`, one colour from corner to corner (`blank`: a picture of a
 * page that never loaded, not of a screen). A file that fails one of the last
 * five is removed. `browser-refused` is the session's word and nothing else: the
 * probe neither runs for it nor overrules it. `blank` is said only of a PNG the check can read the pixels
 * of, eight bits a sample and not interlaced; any other is counted as it was.
 */
export const NOT_PICTURED_REASONS = ['missing', 'not-png', 'wrong-width', 'too-tall', 'too-large', 'blank', 'no-browser-tool', 'browser-refused'];

/**
 * The sentences `capture --check` prints, so that a close and a step's summary
 * carry the check's own words and no reason of their own; `<name>` is a
 * placeholder the check fills. `counted` opens both printed keys. In `close`,
 * `not_pictured` follows when a screen has a reason other than
 * `no-browser-tool` or `browser-refused`, `<screens>` each `<slug> (<reason>)`, comma-joined; then
 * `removed` when the check removed a file, `<files>` each
 * `versions/<version>/<file> (<reason>)`, comma-joined, the path from the
 * mockups folder; and
 * then `no_browser_tool`, or `no_browser_tool_one` for one screen, when any has
 * that reason, and after them `browser_refused`, or `browser_refused_one`, in the same way. `summary` is `counted` when every screen is pictured, else
 * `counted_not_pictured`, which names no screen: `<n>` the screens not
 * pictured and `<reasons>` each `<count> <reason>`, comma-joined, in the order
 * of `NOT_PICTURED_REASONS`.
 */
export const PICTURE_LINES = {
  counted: 'Pictures of <version>: <taken> taken, <copied> copied.',
  not_pictured: 'Not pictured: <screens>.',
  removed: 'The check removed <files>: a picture that fails it is not kept.',
  no_browser_tool: 'No browser tool in this session: the pictures of <n> screens were not taken.',
  no_browser_tool_one: 'No browser tool in this session: the picture of 1 screen was not taken.',
  browser_refused: 'The browser tool was refused in this session: the pictures of <n> screens were not taken.',
  browser_refused_one: 'The browser tool was refused in this session: the picture of 1 screen was not taken.',
  counted_not_pictured: 'Pictures of <version>: <taken> taken, <copied> copied, <n> not pictured (<reasons>).',
};

/** The studio's script, from the plugin root: the verbs below are its own. */
export const TURN_SCRIPT = 'skills/mockup-studio/scripts/turn.mjs';

const text = { type: 'string', required: true };
const optionalText = { type: 'string', required: false };
const nullableText = { type: 'string|null', required: true };
const flag = { type: 'boolean', required: true };
const count = { type: 'integer', required: true };
const strings = required => ({ type: 'array', required, items: { type: 'string' } });
const reasons = required => ({ type: 'array', required, items: { type: 'string', values: DEGRADED_REASONS } });

/**
 * The workflow's inputs, as `mockup-studio.yml` declares them. `input_type` is
 * the engine's type, `type` what the turn receives (an optional input with no
 * default arrives as null), and `maps_to` the turn input it becomes.
 */
export const TURN_INPUTS = {
  task_path: { type: 'string|null', input_type: 'path', required: false, maps_to: 'task_path' },
  output_subdir: { type: 'string', input_type: 'string', required: false, default: 'analysis/mockups', maps_to: 'output_subdir' },
  note: { type: 'string', input_type: 'string', required: true, maps_to: 'turn.note' },
  against: { type: 'string|null', input_type: 'string', required: false, maps_to: 'turn.against' },
  scope: { type: 'string|null', input_type: 'string', required: false, maps_to: 'turn.scope' },
  fidelity: { type: 'string', input_type: 'string', required: false, default: 'sketch', values: FIDELITIES, maps_to: 'fidelity' },
  format: { type: 'string|null', input_type: 'string', required: false, values: [...FORMATS, null], maps_to: 'format' },
  brief: { type: 'string|null', input_type: 'string', required: false, maps_to: 'brief' },
  grounding: { type: 'string', input_type: 'path', required: false, default: '.maister/docs/design-context', maps_to: 'grounding' },
  areas: { type: 'string|null', input_type: 'path', required: false, maps_to: 'areas' },
  context: { type: 'string|null', input_type: 'path', required: false, maps_to: 'context' },
  clickable: { type: 'string|null', input_type: 'string', required: false, maps_to: 'turn.clickable' },
};

/**
 * What one run of the workflow records: the `turn` node's values, which
 * `finish` prints ready to record (lists comma-joined, the count a decimal
 * string), and the run-folder artifact `finish --record` writes.
 */
export const RUN_RECORD = {
  values: {
    version: { type: 'string', value_type: 'id', required: true },
    against: { type: 'string|null', value_type: 'id', required: true },
    screens: { type: 'string', value_type: 'id', required: true },
    changed: { type: 'string', value_type: 'id', required: true },
    degraded: { type: 'boolean', value_type: 'bool', required: true },
    notes_count: { type: 'string', value_type: 'id', required: true },
    format: { type: 'string', value_type: { enum: FORMATS }, required: true, values: FORMATS },
    fidelity: { type: 'string', value_type: { enum: FIDELITIES }, required: true, values: FIDELITIES },
  },
  artifacts: {
    turn_result: { type: 'string', required: true, path: 'turn-result.json', see: 'turn_result' },
  },
};

/**
 * Turn N+1. A fresh run of the same workflow over the same folder; there is no
 * verb that reopens a finished run. The definition's `fidelity` default is a
 * first turn's: a next turn that names none is given the fidelity of the
 * version it builds on, so a prototype is never replaced by a sketch unasked.
 * `after_clickable` replaces the two `inputs` texts of the same names when the
 * previous run drew a clickable version: its `values.version` and
 * `values.fidelity` are then the clickable version's, which no turn builds on
 * by default. Each run's `values.version` and
 * `values.against` bind it to its version without reading the index.
 */
export const NEXT_TURN = {
  workflow: WORKFLOW_NAME,
  fresh_run: true,
  inputs: {
    task_path: 'the same as the previous turn',
    output_subdir: 'the same as the previous turn',
    note: 'the new note',
    against: "the previous run's values.version, or latest in versions/index.json",
    fidelity: "the previous run's values.fidelity, unless the new turn names one",
  },
  after_clickable: {
    against: 'latest in versions/index.json, which a clickable version never becomes; with no latest, the last entry of versions that has no clickable',
    fidelity: "the fidelity in versions/<against>/manifest.json, not the previous run's values.fidelity, unless the new turn names one",
  },
  binds: ['values.version', 'values.against'],
};

/**
 * What a turn returns, and what `turn-result.json` holds: `finish`'s output
 * minus `ok`, `values`, `warnings` and `pictures`. `pictures` is `{due}`, the
 * pictures a published html version declares: while `finish` prints it, the
 * turn still owes its pictures step. `screens` and `changed` are slug lists (for a
 * written version, `screens` is empty and `changed` holds section slugs);
 * `restyled`, written only when it lists any, the carried html screens whose
 * styles the version stylesheet changed while their markup stayed;
 * `gallery` is `versions/<version>/index.html` relative to `task_path`, null
 * for ASCII;
 * `task_path` is the target, relative to the project root.
 */
export const TURN_RESULT_KEYS = {
  version: text,
  against: nullableText,
  screens: strings(true),
  changed: strings(true),
  restyled: strings(false),
  notes: strings(true),
  degraded: reasons(false),
  format: { type: 'string', required: true, values: FORMATS },
  fidelity: { type: 'string', required: true, values: FIDELITIES },
  task_path: text,
  output_subdir: text,
  gallery: nullableText,
};

/**
 * Where a turn writes, under `<task_path>/<output_subdir>/`. `<version>` is a
 * version id, `<slug>` a screen slug. Dot-files are the scripts' own and are
 * skipped by every reader that counts files.
 */
export const LAYOUT = {
  root: '<task_path>/<output_subdir>',
  version_id: VERSION_PATTERN,
  slug: SLUG_PATTERN,
  versions: {
    index: 'versions/index.json',
    lock: 'versions/.lock',
    dir: 'versions/<version>',
    files: {
      manifest: 'versions/<version>/manifest.json',
      pages: 'versions/<version>/<slug>.html',
      gallery: 'versions/<version>/index.html',
      ascii: 'versions/<version>/ascii-mockups.md',
      prototype: 'versions/<version>/prototype.html',
      mockups_json: 'versions/<version>/.mockups.json',
      scope: 'versions/<version>/scope.md',
      style_css: 'versions/<version>/style.css',
      base: 'versions/<version>/base/<reference>.html',
      captures: 'versions/<version>/captures/<slug>-<width>.png',
    },
    transient: ['versions/<version>/.turn.json', 'versions/<version>/.frames.json', 'versions/<version>/.draw/'],
    legacy: {
      mockups_json: 'Only versions written before finish stopped writing it carry this file; finish writes it for no version now, and carry-over reads it when a version has it.',
    },
  },
  flat: {
    pages: '<slug>.html',
    ascii: 'ascii-mockups.md',
    mockups_json: '.mockups.json',
    scope: 'scope.md',
  },
  viewer: {
    shell: 'index.html',
    data: 'viewer-data.js',
    note: 'Both files are written at every publish and by the shell verb, whatever the version\'s format; a preview writes neither. The data file\'s keys are the shell\'s own and are not published.',
  },
  index_rows: '<task_path>/analysis/design-context/INDEX.md',
  note: 'No per-turn design-context/design-resources.md is written: the manifest\'s grounding_digest and grounding_stale record what a turn grounded on, and the grounding pack holds the resolved values.',
  scope_note: 'A written version (format scope) holds scope.md and its rendered index.html, with screens empty and no pages or .mockups.json; one written without Node holds scope.md alone.',
};

/**
 * The link of a clickable version: the version, the area and the option of
 * that area it makes clickable. Written on the clickable version's manifest
 * and index entry, never on the version it links to.
 */
const CLICKABLE = {
  type: 'object',
  required: false,
  keys: { version: text, area: text, option: text },
};

/**
 * One entry of `versions/index.json`, oldest first. `format` is written on
 * every new entry; an older entry has none, and a reader falls back to the
 * version's manifest. `restyled`, written only when it lists any, names the
 * carried screens the version stylesheet restyled, none of them in `changed`.
 * `clickable`, written only on a clickable version, is its link; such a
 * version never becomes `latest`.
 */
const VERSION_ENTRY = {
  version: text,
  created: text,
  note: text,
  parent: nullableText,
  changed: strings(true),
  restyled: strings(false),
  format: { type: 'string', required: false, values: FORMATS },
  clickable: CLICKABLE,
};

/** `versions/index.json`. `bookmarked` is edited by hand; no verb writes it, and `finish` keeps it as found. */
export const VERSIONS_INDEX_KEYS = {
  latest: nullableText,
  versions: { type: 'array', required: true, items: { type: 'object', keys: VERSION_ENTRY } },
  bookmarked: optionalText,
};

/**
 * One screen of a version's manifest. `existing` names the product's screen it
 * changes, and `base` the grounding pack's reference it was built from, whose
 * page the version keeps at `base/<base>.html`; a screen with `existing` and
 * no `base` was drawn without the current screen. `phone` names the screen's
 * phone version: the slug of another screen of the same version, drawn at
 * `PHONE_WIDTH`. A screen without it has no phone design.
 *
 * On an html version every screen names its bare page in `page` (`<slug>.html`
 * in the version folder; its presence means the page is bare) and its picture
 * in `captures`: one entry, at `CAPTURE.phone_width` when another screen of the
 * version names it as `phone`, else at `CAPTURE.desktop_width`, the file
 * `captures/<slug>-<width>.png`. The manifest never says whether the file
 * exists. An ascii version carries neither. `notes` is the screen's one notes
 * line, carried with an unchanged screen. `restyled: true` marks a carried
 * screen of an html version whose styles the version stylesheet changed, its
 * markup as the version built on holds it; such a screen is not `changed`, and
 * its picture is taken again rather than copied. A clickable version marks a
 * screen it exported the same way when only its styles differ. `base_stale`,
 * written only on a changed screen of a turn given its pack, says the
 * reference page the screen was drawn on was stale when it was drawn.
 */
const MANIFEST_SCREEN = {
  slug: text,
  title: text,
  changed: flag,
  restyled: { type: 'boolean', required: false },
  live: optionalText,
  behaviour: strings(false),
  existing: optionalText,
  base: optionalText,
  base_stale: { type: 'boolean', required: false },
  phone: optionalText,
  page: optionalText,
  notes: optionalText,
  captures: { type: 'array', required: false, items: { type: 'object', keys: { width: count, file: text } } },
};

/**
 * One decision area of a version: its id and title, and its options, each
 * with its id, its title, the one line that says what it is (`line`, which its
 * gallery card shows) and the slugs of its desktop screens in order. The
 * ids are the decision areas' own; nothing marks an option as recommended or
 * chosen.
 */
const AREA = {
  id: text,
  title: text,
  options: { type: 'array', required: true, items: { type: 'object', keys: { id: text, title: text, line: optionalText, screens: strings(true) } } },
};
const areas = { type: 'array', required: false, items: { type: 'object', keys: AREA } };

/** One section of a written version: its slug, its heading, how many items it holds and how many carry each mark. */
const MANIFEST_SECTION = {
  slug: text,
  title: text,
  items: count,
  added: count,
  removed: count,
  changed: count,
};

/**
 * `versions/<version>/manifest.json`. A written version has `screens` empty and its `sections` listed.
 * `areas` holds the decision areas the turn was handed, in their order, and is
 * never carried to the next version, but for a clickable version whose turn
 * sent none, which holds those of the version it links to; `reuse` holds the version's reuse hints,
 * a line each, carried from the version built on when the turn sends none.
 * `clickable` is the link of a clickable version: a prototype linked to one
 * option of one area of the version it builds on.
 */
export const MANIFEST_KEYS = {
  version: text,
  created: text,
  note: text,
  parent: nullableText,
  format: { type: 'string', required: true, values: FORMATS },
  fidelity: { type: 'string', required: true, values: FIDELITIES },
  prototype: optionalText,
  screens: { type: 'array', required: true, items: { type: 'object', keys: MANIFEST_SCREEN } },
  sections: { type: 'array', required: false, items: { type: 'object', keys: MANIFEST_SECTION } },
  grounding_digest: nullableText,
  grounding_stale: flag,
  degraded: reasons(false),
  areas,
  reuse: strings(false),
  clickable: CLICKABLE,
};

/** One screen of `.mockups.json`; `id` is the slug. */
const MOCKUP = {
  id: text,
  title: text,
  html: text,
  css: text,
  annotations: { type: 'array', required: true },
};

/**
 * `.mockups.json`: the flat one, and the one a version written before finish
 * stopped writing it carries. `latestId` is the first changed slug, else the
 * first screen.
 */
export const MOCKUPS_JSON_KEYS = {
  latestId: text,
  mockups: { type: 'array', required: true, items: { type: 'object', keys: MOCKUP } },
};

/** One recorded grounding source. `package` and `version` only on a `package-lock.json` entry. */
const GROUNDING_SOURCE = {
  path: text,
  hash: text,
  kind: { type: 'string', required: true, values: SOURCE_KINDS },
  package: optionalText,
  version: optionalText,
};

/**
 * One reference page of the pack, `reference/<slug>.html`: the existing screen
 * it pictures, by the name the product shows, and the source files that
 * produce that screen, each one of the recorded `sources`.
 */
const GROUNDING_REFERENCE = {
  slug: text,
  title: text,
  sources: strings(true),
};

/** Why a rebuild of the grounding pack is full: every reference page and the frame drawn again. */
export const FULL_REASONS = ['pack-missing', 'pack-malformed', 'build-unfinished', 'asked', 'tokens-changed', 'shell-changed', 'schema-older'];

/**
 * Why one reference page is drawn: a full rebuild, a source of its own changed
 * or went, it was named with `--all`, or it was drawn under a frame that has
 * changed since (`frame_stale`).
 */
export const PAGE_REASONS = ['full', 'stale', 'asked', 'frame'];

/**
 * The frame's facts, which a frame agent records beside its sources: every
 * token name the theme and token sources declare with the value it resolves
 * to, and the shell's regions and global navigation labels in screen order.
 * The seal keeps a hash of each part (`frameRecord`), and `ground-frame`
 * compares a frame drawn again by the part whose sources changed: prose drawn
 * again differs in its bytes, the values it records do not.
 */
export const FRAME_FACTS = {
  values: { type: 'array', required: true, items: { type: 'object', keys: { name: text, value: text } } },
  shell: strings(true),
};

/** The shape of `FRAME_FACTS` in words, which every refusal of a malformed frame carries: an agent corrects the file from it. */
export const FRAME_SHAPE = 'The frame\'s facts are two lists, never maps: '
  + '"frame": {"values": [{"name": "--accent", "value": "#336"}], "shell": ["region: header", "nav: Home"]}';

/**
 * What `--ground` would draw (`groundPlan` in `lib/grounding.mjs`), as
 * `ground-status` and `ground-clear --plan` print it. `kind` is `none`,
 * `refresh` or `full`; `why` the full rebuild's reasons, empty otherwise;
 * `redraw` the recorded references drawn again, each with the changed or gone
 * sources of its own; `add` the named screens with no reference; `strings`
 * the changed i18n sources when a refresh draws the strings again; `kept` the
 * references left as sealed; `frame` whether the tokens, shell and strings are
 * drawn first, by one agent; `groups` the pages each drawing agent is given,
 * at most four, by slug for a redraw and by name for an addition; `agents`
 * every agent the plan sends, the frame's included; `asks` whether a person
 * running `--ground` is asked before it. `frame_check` is a refresh whose
 * frame sources changed: the frame is drawn again first and `ground-frame`
 * compares its facts with the sealed ones, widening the plan to a full
 * rebuild only when they differ; `if_frame_differs` is what that rebuild
 * would draw (null when no check runs or the plan is `narrow`). A `narrow`
 * plan, a mockup turn's, never widens and draws no page for sharing a changed
 * source with one it draws: the pages it does not draw are kept, and marked
 * `frame_stale` under a changed frame and with `stale_sources` for a source of
 * theirs that was hashed again.
 */
export const GROUND_PLAN = {
  kind: { type: 'string', required: true, values: ['none', 'refresh', 'full'] },
  why: { type: 'array', required: true, items: { type: 'string', values: FULL_REASONS } },
  redraw: {
    type: 'array',
    required: true,
    items: { type: 'object', keys: { slug: text, why: { type: 'string', required: true, values: PAGE_REASONS }, sources: strings(true) } },
  },
  add: { type: 'array', required: true, items: { type: 'object', keys: { name: text, why: { type: 'string', required: true, values: ['missing'] } } } },
  strings: { type: 'object|null', required: true, keys: { why: { type: 'string', required: true, values: ['strings-changed'] }, sources: strings(true) } },
  kept: count,
  frame: flag,
  groups: { type: 'array', required: true, items: { type: 'object', keys: { id: text, pages: strings(true), strings: flag } } },
  agents: count,
  asks: flag,
  frame_check: flag,
  narrow: flag,
  if_frame_differs: { type: 'object|null', required: true, keys: { pages: count, agents: count } },
};

/**
 * What the last seal drew, kept in `grounding.json`: when, whether it was a
 * full rebuild or a refresh and why (`FULL_REASONS`, empty for a refresh), the
 * references drawn again with their reason and the changed or gone sources of
 * their own (absent in a pack sealed before they were kept), the ones added and dropped by
 * slug, whether the strings were drawn again or updated with a page, and how
 * many references were kept as
 * they were sealed. `frame` is the frame check's outcome when one ran,
 * `frame_compared` the parts of the frame it compared — empty when the pack
 * held nothing to compare them with, which counts as the same — and
 * `left_stale` the references a narrow build kept under a changed frame.
 * A `reseal` record is no build: `ground-reseal` took again the hashes of the
 * pages a check found their change does not show on, and redrew nothing.
 * `resealed` lists those pages with the sources taken again, every re-seal
 * since the last build merged into it; the next seal carries it into its own
 * record, so a build says which pages were re-sealed with no redraw before it.
 */
const LAST_BUILD = {
  at: text,
  kind: { type: 'string', required: true, values: ['refresh', 'full', 'reseal'] },
  why: { type: 'array', required: true, items: { type: 'string', values: FULL_REASONS } },
  redrawn: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, why: { type: 'string', required: true, values: PAGE_REASONS }, sources: strings(false) } } },
  added: strings(true),
  dropped: strings(true),
  strings: flag,
  kept: count,
  frame: { type: 'string', required: false, values: ['same', 'changed'] },
  frame_compared: { type: 'array', required: false, items: { type: 'string', values: ['values', 'shell'] } },
  left_stale: strings(false),
  resealed: { type: 'array', required: false, items: { type: 'object', keys: { slug: text, sources: strings(true) } } },
};

/**
 * The frame's record in `grounding.json`: the hash of its facts, the hash of
 * the values alone and of the shell alone (absent in a pack sealed before they
 * were kept), and how many values and shell entries they hold.
 */
const FRAME_RECORD = { hash: text, values_hash: optionalText, shell_hash: optionalText, values: count, shell: count };

/**
 * `grounding.json`, in the grounding pack. Paths are relative to the project root; hashes are git blob sha1 hex.
 * `references` is written by every seal; a pack sealed before the key existed
 * has none, which reads as no reference recorded. `last_build` is written by
 * every seal from the one that added it on (`LAST_BUILD`). `frame` is
 * written by a seal whose frame agent recorded its facts; a reference drawn
 * under an older frame than the pack's carries `frame_stale`, and one a narrow
 * build kept while it hashed some of its sources again for another page
 * carries those in `stale_sources`. Drawing the page again drops both.
 */
export const GROUNDING_KEYS = {
  schema_version: { type: 'integer', required: true },
  built: text,
  sources: { type: 'array', required: true, items: { type: 'object', keys: GROUNDING_SOURCE } },
  images: { type: 'array', required: true, items: { type: 'object', keys: { path: text, hash: text } } },
  references: { type: 'array', required: false, items: { type: 'object', keys: { ...GROUNDING_REFERENCE, frame_stale: { type: 'boolean', required: false }, stale_sources: strings(false) } } },
  last_build: { type: 'object', required: false, keys: LAST_BUILD },
  frame: { type: 'object', required: false, keys: FRAME_RECORD },
  digest: text,
};

// The input files below are internal: the model writes them with its file
// tool, a script reads and deletes them, and no reader outside the skill sees
// them. They are declared here so the scripts check them against one shape.

/**
 * One screen an ascii turn sends in `.turn.json`. A missing `slug` is resolved by title, then made fresh.
 * A screen that changes a screen the product has names it in `existing` and
 * the reference it started from in `base`; a new screen carries neither. A
 * screen with a phone version names that screen's slug in `phone`, and a
 * screen's notes line goes in `notes`. No screen carries markup: an ascii
 * version is its document, and an html sketch's screens are group files.
 */
const TURN_SCREEN = {
  slug: optionalText,
  title: text,
  existing: optionalText,
  base: optionalText,
  phone: optionalText,
  notes: optionalText,
  annotations: { type: 'array', required: false },
  description: optionalText,
  behaviour: strings(false),
  components: { type: 'array', required: false, items: { type: 'object', keys: { id: text, description: text } } },
};

/**
 * One screen of a drawing group, in `versions/<version>/.draw/<group>.json`:
 * the keys of a turn's screen with `slug` required, and `from`, the slug of
 * the screen whose markup it takes (a phone screen from its desktop screen),
 * one level only. A screen drawn whole has its markup in
 * `.draw/<slug>.html`; one taken `from` another has none.
 */
const GROUP_SCREEN = {
  slug: text,
  title: text,
  notes: optionalText,
  behaviour: strings(false),
  components: { type: 'array', required: false, items: { type: 'object', keys: { id: text, description: text } } },
  description: optionalText,
  existing: optionalText,
  base: optionalText,
  phone: optionalText,
  annotations: { type: 'array', required: false },
  from: optionalText,
  replace: { type: 'array', required: false, items: { type: 'object', keys: { region: text, html: text } } },
};

/** `versions/<version>/.draw/<group>.json`: the screens of one drawing group, in order. */
export const GROUP_FILE = {
  screens: { type: 'array', required: true, items: { type: 'object', keys: GROUP_SCREEN } },
};

/**
 * `versions/<version>/.turn.json`. An html sketch lists its drawing groups in
 * `groups`, in drawing order, and holds no `screens`: each group's screens are
 * `.draw/<group>.json` (`GROUP_FILE`). An ascii turn lists its `screens`, and a
 * prototype holds neither, its scenes coming from `.frames.json`.
 * `against` is the version `begin` returned; absent, `finish` builds on the
 * latest. `areas` and `reuse` become the manifest's; the top-level `notes`
 * are the lines a person reads. `clickable`, `<area id>/<option id>`, makes
 * the version a clickable one: it needs `fidelity: prototype` and `against`,
 * and names an option of `against`'s manifest `areas`.
 */
export const TURN_FILE = {
  note: text,
  format: { type: 'string', required: true, values: FORMATS },
  fidelity: { type: 'string', required: true, values: FIDELITIES },
  against: { type: 'string|null', required: false },
  scope: strings(false),
  grounding: { type: 'object', required: true, keys: { digest: nullableText, stale: flag } },
  screens: { type: 'array', required: false, items: { type: 'object', keys: TURN_SCREEN } },
  groups: strings(false),
  drop: strings(false),
  degraded: reasons(false),
  notes: strings(false),
  prototype: optionalText,
  areas,
  reuse: strings(false),
  clickable: optionalText,
};

/** `versions/<version>/.frames.json`, written by `frames.mjs export`: one screen per scene. */
export const FRAMES_FILE = {
  screens: {
    type: 'array',
    required: true,
    items: {
      type: 'object',
      keys: {
        slug: text,
        title: text,
        html: text,
        css: text,
        annotations: { type: 'array', required: true },
        behaviour: strings(true),
      },
    },
  },
};

/**
 * `<pack>/.sources.json`, read by `ground-seal`: what to hash, and which
 * reference page each screen's sources back. A reference's source that
 * `sources` does not list is hashed as a `screen` source.
 */
export const SOURCES_FILE = {
  sources: {
    type: 'array',
    required: true,
    items: { type: 'object', keys: { path: text, kind: { type: 'string', required: true, values: SOURCE_KINDS }, package: optionalText } },
  },
  images: { type: 'array', required: true, items: { type: 'object', keys: { path: text } } },
  references: { type: 'array', required: false, items: { type: 'object', keys: GROUNDING_REFERENCE } },
  frame: { type: 'object', required: false, keys: FRAME_FACTS },
};

/**
 * `<pack>/.sources/<group>.json`, one per drawing agent (`frame`, `pages-1`,
 * …), so agents drawing at once never write the same file: `ground-seal` reads
 * them with `.sources.json`. A pages agent names the references it drew, the
 * i18n sources when it drew the strings, and in `dropped` the slugs of
 * references it was given whose screen the project no longer has.
 */
export const SOURCES_PART = {
  sources: { ...SOURCES_FILE.sources, required: false },
  images: { ...SOURCES_FILE.images, required: false },
  references: SOURCES_FILE.references,
  dropped: strings(false),
  frame: SOURCES_FILE.frame,
};

/** `<pack>/.reference.json`, read by `ground-add`: the one reference page a sealed pack gains. */
export const REFERENCE_FILE = GROUNDING_REFERENCE;

/** The most diff lines one page's check is given; a page whose diff is longer is drawn again unchecked. */
export const DIFF_LINE_CAP = 1500;

/**
 * Why `ground-diff` leaves a stale page unchecked, so `--ground` draws it
 * again as before: drawn under an older frame, left behind sources hashed for
 * another page, a source of its own gone, a changed source of its own that is
 * not a screen source, a binary source, a sealed content git does not hold,
 * or a diff over `DIFF_LINE_CAP` lines.
 */
export const UNCHECKED_REASONS = ['frame-stale', 'page-stale', 'source-gone', 'not-own-source', 'binary', 'no-old-content', 'too-large'];

/** One source of a checked page: its path, the hash the pack sealed and the hash its diff was taken against. */
const CHECKED_SOURCE = { path: text, sealed: text, now: text };

/**
 * `<pack>/.diff-check.json`, written by `ground-diff` and read by
 * `ground-reseal`: when the diffs were taken and, per checked page, the
 * sources they show.
 */
export const DIFF_CHECK_FILE = {
  at: text,
  pages: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, sources: { type: 'array', required: true, items: { type: 'object', keys: CHECKED_SOURCE } } } } },
};

/**
 * `<pack>/.checks/<group>.json`, one per checking agent: for each page of its
 * group whether any of the change could show on it (`visible`), with the
 * reason in one line. A page with no answer counts as visible.
 */
export const CHECK_ANSWERS_FILE = {
  pages: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, visible: flag, why: optionalText } } },
};

/** The answers file in words, which a refusal of a malformed one carries. */
export const CHECK_ANSWERS_SHAPE = 'Each answers file is {"pages": [{"slug": "<reference slug>", "visible": true, "why": "<one line>"}]}, one entry per page of its group';

/** One picture a capture call names: its screen, its declared width and its file as the manifest spells it. */
const PICTURE = { slug: text, width: count, file: text };

/**
 * The verbs of `TURN_SCRIPT` that a reader of a mockups folder calls, each
 * with its flags and switches as bare names, the refusals it owns (code to
 * message; `<name>` is a placeholder the script fills), the studio's existing
 * codes it also answers with, and the keys each call prints.
 *
 * `capture` pictures one published html version, with exactly one of `plan`
 * and `check`. The check's `removed` lists each file it removed, with the
 * reason: a picture that fails one of the last five reasons of
 * `NOT_PICTURED_REASONS`, as `not_pictured` spells it. A picture that was
 * never there, and a directory in a picture's place, are not in it. The
 * check's `close` and `summary` are sentences, built from
 * `PICTURE_LINES`: the pictures lines of a turn's closing words, and the one
 * line a step's summary carries. In a refusal `<version>` is the id given, or `latest` when none
 * was given and the index names none; `<folder>` the absolute mockups folder;
 * `<versions>` and `<slugs>` comma-joined, `none` when empty; `<kind>` is
 * `an ascii version` or `a written scope`; `<unknown>` the unknown names,
 * comma-joined; `<tool>` the shell browser tool the check's own probe found,
 * `playwright-cli` or `npx playwright cli`. `--no-browser-tool` is the
 * session's word that it has no browser tool, and the check refuses it when
 * that probe, the one `begin` reports as `shell_browser`, finds one.
 * `--browser-refused` is the session's word that its real browser call was
 * refused; the probe neither runs nor overrules it.
 *
 * `shell` writes the viewer's data and then its shell into the root of a
 * mockups folder some turn has published into (`LAYOUT.viewer`), under the
 * folder's lock, and nothing else. In its refusal `<folder>` is the absolute
 * mockups folder.
 *
 * `ground-status` reads the grounding pack against the project and writes
 * nothing: its state, the references with whether each is stale, and the
 * `plan` (`GROUND_PLAN`) of what `--ground` would draw — scoped to the
 * screens `--existing` names, and with `--all` a full rebuild, or the named
 * references whether stale or not. With `--state` it adds the run's `base` and
 * the sources the run `touched`; with `--existing`, `existing`, whose
 * `stale_pages` are the matched references that are stale. A driver reads
 * the plan before `--ground`, and `grounding.json`'s `last_build` after it.
 *
 * `ground-ask` prints the question tool's call a person running `--ground` is
 * asked before a full rebuild of a pack that is there, built from the same
 * plan, and refuses when the plan asks nothing. In its refusal `<kind>` is the
 * plan's kind.
 *
 * `ground-diff` takes, for each stale page whose change is its own screen
 * sources alone (scoped to `--existing` when given), the diff between the
 * content each source was sealed with, read from git, and the file now, writes
 * it to `<pack>/.diffs/<slug>.diff` and the list of what it took to
 * `<pack>/.diff-check.json` (`DIFF_CHECK_FILE`), and prints the pages to check
 * in `groups`, one checking agent each. Every other stale page is in
 * `unchecked` with its reason (`UNCHECKED_REASONS`) and is drawn again as
 * before. `ground-reseal` reads the check and each group's answers
 * (`CHECK_ANSWERS_FILE`), takes again the hashes of the pages answered not
 * visible, records them in `last_build` as a `reseal` and deletes the check's
 * files; `still_stale` is every page still stale after it. In the refusals
 * `<pack>` is the absolute pack folder, `<why>` what the pack lacks or what is
 * wrong with the file, `<file>` the file and `<sources>` the source paths,
 * comma-joined.
 */
export const SCRIPT_VERBS = {
  capture: {
    flags: ['task-path', 'subdir', 'version', 'screens'],
    switches: ['plan', 'check', 'retake', 'no-browser-tool', 'browser-refused'],
    refusals: {
      'capture-version-unknown': '<version> is not a published version of <folder> (versions/index.json lists <versions>). Nothing was written; name one of those with --version, or leave --version out to picture the latest once a turn has published one.',
      'capture-not-html': '<version> is <kind>, so it has no pages to picture. Nothing was written; name an html version with --version.',
      'capture-undeclared': 'The manifest of <version> declares no pictures, so the version was drawn before pictures were declared. Nothing was written; picture a version drawn since, or draw the next version with a turn, whose manifest declares them.',
      'capture-screen-unknown': '--screens names <unknown>, which <version> does not hold (it holds <slugs>). Nothing was written; name screens of that version, or leave --screens out to picture every screen.',
      'capture-browser-tool-found': '--no-browser-tool says this session has no browser tool, but <tool> is on this machine and runs through the shell. Nothing was checked and nothing was removed; take the pictures capture --plan lists with it, then run capture --check without --no-browser-tool, which gives a picture still not there as missing.',
    },
    other_refusals: ['index-malformed', 'folder-unwritable'],
    plan: {
      ok: flag,
      call: { type: 'string', required: true, values: ['plan'] },
      version: text,
      parent: nullableText,
      captures_dir: text,
      copied: { type: 'array', required: true, items: { type: 'object', keys: PICTURE } },
      take: {
        type: 'array',
        required: true,
        items: { type: 'object', keys: { slug: text, width: count, window_height: count, address: text, served: text, file: text } },
      },
      present: count,
    },
    check: {
      ok: flag,
      call: { type: 'string', required: true, values: ['check'] },
      version: text,
      taken: count,
      copied: count,
      not_pictured: {
        type: 'array',
        required: true,
        items: { type: 'object', keys: { ...PICTURE, reason: { type: 'string', required: true, values: NOT_PICTURED_REASONS } } },
      },
      removed: {
        type: 'array',
        required: true,
        items: { type: 'object', keys: { ...PICTURE, reason: { type: 'string', required: true, values: NOT_PICTURED_REASONS } } },
      },
      close: strings(true),
      summary: text,
    },
  },
  shell: {
    flags: ['task-path', 'subdir'],
    switches: [],
    refusals: {
      'shell-folder-unknown': '<folder> has no versions/index.json, so no turn has published into it. Nothing was written; pass the task folder and --subdir of a mockups folder, or publish a first version with a turn.',
    },
    other_refusals: ['index-locked', 'index-malformed', 'folder-unwritable'],
    result: {
      ok: flag,
      root: text,
      shell: text,
      data: text,
      latest: nullableText,
      versions: count,
    },
  },
  'ground-status': {
    flags: ['pack', 'root', 'state', 'existing'],
    switches: ['all'],
    refusals: {},
    other_refusals: ['grounding-malformed', 'base-unknown'],
    result: {
      ok: flag,
      status: { type: 'string', required: true, values: ['fresh', 'stale', 'missing'] },
      pack: text,
      digest: nullableText,
      schema_version: { type: 'integer|null', required: true },
      plugin_schema_version: count,
      reasons: { type: 'array', required: true, items: { type: 'string', values: ['source-changed', 'source-gone', 'schema-older', 'schema-newer', 'frame-stale', 'page-stale'] } },
      changed: strings(true),
      gone: strings(true),
      references: {
        type: 'array',
        required: true,
        items: { type: 'object', keys: { ...GROUNDING_REFERENCE, stale: flag, stale_sources: strings(false) } },
      },
      existing: {
        type: 'object',
        required: false,
        keys: {
          matched: { type: 'array', required: true, items: { type: 'object', keys: { name: text, reference: text } } },
          unmatched: strings(true),
          stale: flag,
          sources: strings(true),
          stale_pages: strings(false),
        },
      },
      base: { type: 'string|null', required: false },
      touched: strings(false),
      plan: { type: 'object', required: true, keys: GROUND_PLAN },
    },
  },
  'ground-diff': {
    flags: ['pack', 'root', 'existing'],
    switches: [],
    refusals: {
      'pack-unsealed': '<pack> <why>, so there is no sealed page to check. Nothing was written; build the pack and seal it with --ground, then run ground-diff again.',
    },
    other_refusals: ['grounding-malformed', 'folder-unwritable'],
    result: {
      ok: flag,
      pages: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, title: text, page: text, diff: text, lines: count } } },
      unchecked: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, why: { type: 'string', required: true, values: UNCHECKED_REASONS } } } },
      groups: { type: 'array', required: true, items: { type: 'object', keys: { id: text, pages: strings(true) } } },
      agents: count,
    },
  },
  'ground-reseal': {
    flags: ['pack', 'root'],
    switches: [],
    refusals: {
      'pack-unsealed': '<pack> <why>, so there is no sealed pack to re-seal. Nothing was written and the check\'s files are kept; build the pack and seal it with --ground, then run ground-diff again.',
      'check-file-missing': '<file> does not exist, so no diff was taken for the answers to speak of. Nothing was written; run ground-diff, have each group\'s pages checked, and run ground-reseal again.',
      'check-answers-malformed': '<file> cannot be read as a check\'s answers: <why>. Nothing was written and the check\'s files are kept; correct the file and run ground-reseal again.',
      'diff-outdated': '<sources> no longer read as they did when the diffs were taken, so the answers speak of a change that is not the one there now. Nothing was written; run ground-diff again, have the pages checked again, and run ground-reseal.',
    },
    other_refusals: ['grounding-malformed', 'folder-unwritable'],
    result: {
      ok: flag,
      digest: text,
      resealed: { type: 'array', required: true, items: { type: 'object', keys: { slug: text, sources: strings(true) } } },
      still_stale: strings(true),
    },
  },
  'ground-ask': {
    flags: ['pack', 'root', 'existing'],
    switches: ['all'],
    refusals: {
      'ground-no-question': 'The plan for this pack is <kind>, and only a full rebuild of a pack that is there asks first. Nothing was written; go on with --ground without asking.',
    },
    other_refusals: [],
  },
};

/**
 * One version of the viewer's data, in the versions index's order. `format`
 * is the entry's, else the manifest's, else `html`; `readable` is false only
 * for an html version whose manifest cannot be read. Another format names its
 * own `document` from the folder's root. A readable html version carries its
 * manifest as it is on disk and the exceptions found when the data was
 * written: the screens whose page was not there, whether the working
 * prototype was not there, the references kept under `base/`, and the changed
 * screens the version built on does not list. A clickable version carries
 * its link, `clickable`, from its index entry.
 */
const VIEWER_VERSION = {
  version: text,
  created: text,
  note: text,
  parent: nullableText,
  format: { type: 'string', required: true, values: FORMATS },
  readable: flag,
  document: optionalText,
  manifest: { type: 'object', required: false },
  missing_pages: strings(false),
  prototype_missing: { type: 'boolean', required: false },
  kept_bases: strings(false),
  new_screens: strings(false),
  clickable: CLICKABLE,
};

/**
 * The viewer's data, `LAYOUT.viewer.data`: one statement assigning this value
 * to `window.MAISTER_MOCKUPS`. The shell's own shape, like the input files':
 * the shell and its data are always written together, so it is not published.
 * `run`, present only when the turn's run holds state with a workflow block and
 * HTML output not off, names the run's title and the addresses, relative to
 * the mockups folder, of its `dashboard.html` and `dashboard-data.js`.
 * `ground_command` is how a person types the studio's `--ground` on this
 * copy's host, which the notes panel names beside a stale reference page.
 */
export const VIEWER_DATA = {
  written: text,
  latest: nullableText,
  versions: { type: 'array', required: true, items: { type: 'object', keys: VIEWER_VERSION } },
  run: { type: 'object', required: false, keys: { title: text, dashboard: text, data: text } },
  ground_command: optionalText,
};

/**
 * Where `value` departs from `declaration`: a key the declaration does not
 * name, a required key missing, a type or a value outside it. Each departure
 * is one line naming its dotted location; an empty list means it conforms.
 */
export function departures(value, declaration, where = 'value') {
  const found = [];
  if (!typeAllowed(value, declaration.type)) return [`${where} is ${describe(value)}, not ${declaration.type}`];
  if (declaration.values && !declaration.values.includes(value)) {
    found.push(`${where} is ${JSON.stringify(value)}, not one of ${declaration.values.map(each => JSON.stringify(each)).join(', ')}`);
  }
  if (declaration.keys && isMap(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(declaration.keys, key)) found.push(`${where}.${key} is not a key this file takes`);
      else found.push(...departures(value[key], declaration.keys[key], `${where}.${key}`));
    }
    for (const [key, spec] of Object.entries(declaration.keys)) {
      if (spec.required && !Object.hasOwn(value, key)) found.push(`${where}.${key} is required and missing`);
    }
  }
  if (declaration.items && Array.isArray(value)) {
    value.forEach((item, index) => found.push(...departures(item, declaration.items, `${where}[${index}]`)));
  }
  return found;
}

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function typeAllowed(value, type) {
  return type.split('|').some(each => ({
    string: typeof value === 'string',
    boolean: typeof value === 'boolean',
    integer: Number.isInteger(value),
    object: isMap(value),
    array: Array.isArray(value),
    null: value === null,
  })[each]);
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  return typeof value === 'object' ? 'a map' : `${typeof value} ${JSON.stringify(value)}`;
}
