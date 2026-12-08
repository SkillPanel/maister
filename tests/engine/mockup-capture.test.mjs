import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { ROOT, run, snapshot } from '../helpers.mjs';
import { flatColour, pngSize } from '../../plugins/maister/skills/mockup-studio/scripts/lib/png.mjs';

// The pictures of a published mockup version: `turn.mjs capture --plan` copies
// what an unchanged screen can take from the version built on and lists what a
// browser tool is to take; `capture --check` holds each picture to its declared
// width and limits and removes one that fails. Every call runs the real script
// as a child process on a scratch project, the way the skill runs it.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-capture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  const mockups = path.join(task, 'analysis', 'mockups');
  return { root, task, mockups, versions: path.join(mockups, 'versions') };
}

function turn(where, verbName, args = [], env = {}) {
  const result = run(TURN, [verbName, `--task-path=${where.task}`, ...args], undefined, env, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

/** One published version: begin, the input file, finish. */
function publish(where, body) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const dir = started.json.version_dir;
  if (body.format === 'ascii') fs.writeFileSync(path.join(dir, 'ascii-mockups.md'), '# Mockups\n');
  fs.writeFileSync(path.join(dir, '.turn.json'), JSON.stringify({
    note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false }, ...body,
  }));
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  return started.json.version;
}

const screen = (slug, more = {}) => ({ slug, title: slug, html: `<main>${slug}</main>`, ...more });

/** A PNG's signature and IHDR chunk for `width` by `height`, padded to `size` bytes. */
function png(width, height, { size = 0, fill = 0 } = {}) {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12, 'latin1');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  head[24] = 8;
  head[25] = 6;
  return size > head.length ? Buffer.concat([head, Buffer.alloc(size - head.length, fill)]) : head;
}

/** The Paeth predictor, as an encoder uses it. */
function paethOf(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const [byLeft, byUp, byUpLeft] = [left, up, upLeft].map(each => Math.abs(estimate - each));
  if (byLeft <= byUp && byLeft <= byUpLeft) return left;
  return byUp <= byUpLeft ? up : upLeft;
}

/**
 * A whole PNG a decoder can read: `pixel(x, y)` gives each pixel's samples,
 * and every row is written with `filter` (0 none, 1 sub, 2 up, 3 average,
 * 4 Paeth). `type` is the colour type (6 RGB with alpha, 2 RGB, 0 grey),
 * `depth` and `interlace` go to the header as given. Chunk checksums are zero:
 * the studio's reader does not check them.
 */
function drawn(width, height, pixel, { filter = 0, type = 6, depth = 8, interlace = 0 } = {}) {
  const samples = { 0: 1, 2: 3, 6: 4 }[type];
  const stride = width * samples;
  const rows = [];
  let above = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < width; x += 1) Buffer.from(pixel(x, y)).copy(row, x * samples);
    const out = Buffer.alloc(stride + 1);
    out[0] = filter;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= samples ? row[x - samples] : 0;
      const upLeft = x >= samples ? above[x - samples] : 0;
      const predicted = [0, left, above[x], (left + above[x]) >> 1, paethOf(left, above[x], upLeft)][filter];
      out[x + 1] = (row[x] - predicted) & 0xff;
    }
    rows.push(out);
    above = row;
  }
  const chunk = (name, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(name, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = type;
  header[12] = interlace;
  const packed = zlib.deflateSync(Buffer.concat(rows));
  const half = Math.ceil(packed.length / 2);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    // the image data in two chunks, as an encoder may split it
    chunk('IDAT', packed.subarray(0, half)),
    chunk('IDAT', packed.subarray(half)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const WHITE = [255, 255, 255, 255];
/** A page with something on it: white, with one dark block. */
const page = (x, y) => (x >= 4 && x < 12 && y >= 4 && y < 8 ? [20, 30, 40, 255] : WHITE);

const capturesOf = (where, version) => path.join(where.versions, version, 'captures');
const picture = (where, version, name) => path.join(capturesOf(where, version), name);
const put = (file, bytes) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
};

/** PATH replaced whole, under every spelling the parent carries: no browser tool can be found on it. */
const pathEnv = dir => Object.fromEntries([...Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH'), 'PATH'].map(key => [key, dir]));

/** A `PATH` of one empty folder: the machine the call sees has no shell browser tool, whatever the developer's own holds. */
function noTool(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-no-browser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return pathEnv(dir);
}

/** A `PATH` of one folder holding an executable `playwright-cli`: the machine the call sees has the shell browser tool. */
function withTool(t) {
  const windows = process.platform === 'win32';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-fake-browser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = path.join(dir, windows ? 'playwright-cli.cmd' : 'playwright-cli');
  fs.writeFileSync(fake, windows ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
  fs.chmodSync(fake, 0o755);
  return pathEnv(dir);
}

test('the PNG reader takes width and height from the header, and nothing from a file that is not a PNG', () => {
  assert.deepEqual(pngSize(png(1280, 900)), { width: 1280, height: 900 });
  assert.deepEqual(pngSize(png(390, 6001, { size: 200 })), { width: 390, height: 6001 });
  assert.equal(pngSize(Buffer.from('<html>not a picture</html>, long enough to hold a header')), null, 'no signature');
  assert.equal(pngSize(png(1280, 900).subarray(0, 20)), null, 'a header cut short');
  const noHeader = png(1280, 900);
  noHeader.write('IDAT', 12, 'latin1');
  assert.equal(pngSize(noHeader), null, 'a first chunk that is not the header');
});

test('the PNG reader tells a picture that is one colour from a picture with anything on it, and says nothing of a PNG it cannot read', () => {
  for (const filter of [0, 1, 2, 3, 4]) {
    assert.equal(flatColour(drawn(64, 40, () => WHITE, { filter })), true, `flat white, filter ${filter}`);
    assert.equal(flatColour(drawn(64, 40, page, { filter })), false, `a page with a block on it, filter ${filter}`);
    assert.equal(flatColour(drawn(64, 40, (x, y) => (x === 63 && y === 39 ? [255, 255, 254, 255] : WHITE), { filter })), false, `one sample of the last pixel differs, filter ${filter}`);
  }
  assert.equal(flatColour(drawn(64, 40, () => [30, 30, 30, 255])), true, 'one dark colour is flat too');
  assert.equal(flatColour(drawn(64, 40, () => [255, 255, 255], { type: 2, filter: 4 })), true, 'RGB without alpha');
  assert.equal(flatColour(drawn(64, 40, x => [x], { type: 0, filter: 1 })), false, 'a grey ramp');
  assert.equal(flatColour(drawn(64, 40, () => WHITE, { filter: 0 }).subarray(0, 60)), null, 'image data cut short');

  // what the reader does not decode is never called blank
  assert.equal(flatColour(drawn(64, 40, () => WHITE, { depth: 16 })), null, 'sixteen bits a sample');
  assert.equal(flatColour(drawn(64, 40, () => WHITE, { interlace: 1 })), null, 'interlaced');
  assert.equal(flatColour(png(1280, 900)), null, 'a header with no image data');
  assert.equal(flatColour(png(1280, 900, { size: 5000 })), null, 'a header followed by bytes that are not chunks of image data');
  assert.equal(flatColour(Buffer.from('<html>not a picture</html>, long enough to hold a header')), null, 'not a PNG');
  const damaged = drawn(64, 40, () => WHITE);
  damaged.fill(0x55, 45, 60);
  assert.equal(flatColour(damaged), null, 'image data that does not inflate');
});

test('the check reports a picture that is one flat colour as blank, removes it and never counts it as taken', t => {
  const where = project(t);
  publish(where, { screens: ['empty', 'empty-too', 'real', 'kept'].map(slug => screen(slug)) });
  // a page that never loaded, pictured twice with the same bytes; a real page; a real page carried to the next version
  put(picture(where, 'v001', 'empty-1280.png'), drawn(1280, 40, () => WHITE, { filter: 2 }));
  put(picture(where, 'v001', 'empty-too-1280.png'), drawn(1280, 40, () => WHITE, { filter: 2 }));
  put(picture(where, 'v001', 'real-1280.png'), drawn(1280, 40, page, { filter: 4 }));
  put(picture(where, 'v001', 'kept-1280.png'), drawn(1280, 40, page, { filter: 1 }));

  const checked = turn(where, 'capture', ['--check']);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.deepEqual(checked.json.not_pictured, [
    { slug: 'empty', width: 1280, file: 'captures/empty-1280.png', reason: 'blank' },
    { slug: 'empty-too', width: 1280, file: 'captures/empty-too-1280.png', reason: 'blank' },
  ]);
  assert.equal(checked.json.taken, 2);
  assert.deepEqual(checked.json.removed, checked.json.not_pictured, 'each blank file is named as removed, with its reason');
  assert.deepEqual(checked.json.close, [
    'Pictures of v001: 2 taken, 0 copied.',
    'Not pictured: empty (blank), empty-too (blank).',
    'The check removed versions/v001/captures/empty-1280.png (blank), versions/v001/captures/empty-too-1280.png (blank): a picture that fails it is not kept.',
  ]);
  assert.equal(checked.json.summary, 'Pictures of v001: 2 taken, 0 copied, 2 not pictured (2 blank).');
  assert.deepEqual(fs.readdirSync(capturesOf(where, 'v001')).sort(), ['kept-1280.png', 'real-1280.png'], 'each blank file is removed');

  // two real pictures with the same bytes are both kept: sameness alone is not the test
  put(picture(where, 'v001', 'empty-1280.png'), drawn(1280, 40, page, { filter: 4 }));
  const same = turn(where, 'capture', ['--check', '--screens=empty,real']);
  assert.deepEqual([same.json.taken, same.json.not_pictured], [2, []]);

  // a blank picture copied in from the version built on is blank here too, and a wider fault is named first
  put(picture(where, 'v001', 'empty-too-1280.png'), drawn(1280, 40, () => WHITE));
  publish(where, { against: 'v001', screens: [screen('real', { html: '<main>real, redrawn</main>' })] });
  assert.equal(turn(where, 'capture', ['--plan']).code, 0);
  put(picture(where, 'v002', 'real-1280.png'), drawn(640, 40, () => WHITE));
  const carried = turn(where, 'capture', ['--check']);
  assert.deepEqual(carried.json.not_pictured.map(each => [each.slug, each.reason]), [['empty-too', 'blank'], ['real', 'wrong-width']]);
  assert.deepEqual([carried.json.taken, carried.json.copied], [0, 2]);
  assert.equal(carried.json.summary, 'Pictures of v002: 0 taken, 2 copied, 2 not pictured (1 wrong-width, 1 blank).');
});

test('the plan lists each picture to take, copies an unchanged screen\'s picture from the version built on, and --retake lists named ones again', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox', { phone: 'inbox-phone' }), screen('inbox-phone'), screen('settings')] });

  const first = turn(where, 'capture', ['--plan']);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  const v1 = path.join(where.versions, 'v001');
  assert.deepEqual(first.json, {
    ok: true,
    call: 'plan',
    version: 'v001',
    parent: null,
    captures_dir: path.join(v1, 'captures'),
    copied: [],
    take: [
      { slug: 'inbox', width: 1280, window_height: 820, address: `${pathToFileURL(path.join(v1, 'inbox.html')).href}#still`, served: 'versions/v001/inbox.html#still', file: path.join(v1, 'captures', 'inbox-1280.png') },
      { slug: 'inbox-phone', width: 390, window_height: 844, address: `${pathToFileURL(path.join(v1, 'inbox-phone.html')).href}#still`, served: 'versions/v001/inbox-phone.html#still', file: path.join(v1, 'captures', 'inbox-phone-390.png') },
      { slug: 'settings', width: 1280, window_height: 820, address: `${pathToFileURL(path.join(v1, 'settings.html')).href}#still`, served: 'versions/v001/settings.html#still', file: path.join(v1, 'captures', 'settings-1280.png') },
    ],
    present: 0,
  });
  assert.ok(fs.statSync(capturesOf(where, 'v001')).isDirectory(), 'the plan makes the captures folder');
  put(picture(where, 'v001', 'inbox-1280.png'), png(1280, 900));
  put(picture(where, 'v001', 'inbox-phone-390.png'), png(390, 1200));
  put(picture(where, 'v001', 'settings-1280.png'), png(1280, 700));

  publish(where, { against: 'v001', screens: [screen('settings', { html: '<main>settings, redrawn</main>' })] });
  const second = turn(where, 'capture', ['--plan']);
  assert.equal(second.code, 0, second.stdout + second.stderr);
  assert.equal(second.json.version, 'v002');
  assert.equal(second.json.parent, 'v001');
  assert.deepEqual(second.json.copied, [
    { slug: 'inbox', width: 1280, file: 'captures/inbox-1280.png' },
    { slug: 'inbox-phone', width: 390, file: 'captures/inbox-phone-390.png' },
  ]);
  assert.deepEqual(second.json.take.map(line => [line.slug, line.served]), [['settings', 'versions/v002/settings.html#still']]);
  assert.equal(second.json.present, 0);
  assert.deepEqual(fs.readFileSync(picture(where, 'v002', 'inbox-1280.png')), png(1280, 900), 'a plain byte copy');
  assert.equal(fs.existsSync(picture(where, 'v002', 'settings-1280.png')), false, 'a changed screen is never copied');

  const again = turn(where, 'capture', ['--plan']);
  assert.deepEqual([again.json.copied, again.json.take.map(line => line.slug), again.json.present], [[], ['settings'], 2]);

  const retake = turn(where, 'capture', ['--plan', '--retake', '--screens=inbox']);
  assert.equal(retake.code, 0, retake.stdout + retake.stderr);
  assert.deepEqual([retake.json.copied, retake.json.take.map(line => line.slug), retake.json.present], [[], ['inbox'], 0]);
  assert.ok(fs.existsSync(picture(where, 'v002', 'inbox-1280.png')), 'a retaken picture stays until the tool writes over it');
});

test('the check removes a picture that fails, names each reason in order, and counts taken and copied pictures', t => {
  const where = project(t);
  publish(where, { screens: ['missing', 'text', 'narrow', 'tall', 'heavy', 'good', 'kept'].map(slug => screen(slug)) });
  put(picture(where, 'v001', 'kept-1280.png'), png(1280, 500));
  publish(where, { against: 'v001', screens: ['missing', 'text', 'narrow', 'tall', 'heavy', 'good'].map(slug => screen(slug, { html: `<main>${slug} again</main>` })) });
  assert.equal(turn(where, 'capture', ['--plan']).json.copied.length, 1, 'kept is copied');
  put(picture(where, 'v002', 'text-1280.png'), Buffer.from('<html>a page saved under the wrong name</html>'));
  put(picture(where, 'v002', 'narrow-1280.png'), png(1000, 800));
  put(picture(where, 'v002', 'tall-1280.png'), png(1280, 6001));
  put(picture(where, 'v002', 'heavy-1280.png'), png(1280, 900, { size: 2 * 1024 * 1024 + 1 }));
  put(picture(where, 'v002', 'good-1280.png'), png(1280, 6000, { size: 2 * 1024 * 1024 }));

  const checked = turn(where, 'capture', ['--check']);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.deepEqual(checked.json, {
    ok: true,
    call: 'check',
    version: 'v002',
    taken: 1,
    copied: 1,
    not_pictured: [
      { slug: 'missing', width: 1280, file: 'captures/missing-1280.png', reason: 'missing' },
      { slug: 'text', width: 1280, file: 'captures/text-1280.png', reason: 'not-png' },
      { slug: 'narrow', width: 1280, file: 'captures/narrow-1280.png', reason: 'wrong-width' },
      { slug: 'tall', width: 1280, file: 'captures/tall-1280.png', reason: 'too-tall' },
      { slug: 'heavy', width: 1280, file: 'captures/heavy-1280.png', reason: 'too-large' },
    ],
    // what the check itself took away: every failing file, never the picture that was not there
    removed: [
      { slug: 'text', width: 1280, file: 'captures/text-1280.png', reason: 'not-png' },
      { slug: 'narrow', width: 1280, file: 'captures/narrow-1280.png', reason: 'wrong-width' },
      { slug: 'tall', width: 1280, file: 'captures/tall-1280.png', reason: 'too-tall' },
      { slug: 'heavy', width: 1280, file: 'captures/heavy-1280.png', reason: 'too-large' },
    ],
    close: [
      'Pictures of v002: 1 taken, 1 copied.',
      'Not pictured: missing (missing), text (not-png), narrow (wrong-width), tall (too-tall), heavy (too-large).',
      'The check removed versions/v002/captures/text-1280.png (not-png), versions/v002/captures/narrow-1280.png (wrong-width), versions/v002/captures/tall-1280.png (too-tall), versions/v002/captures/heavy-1280.png (too-large): a picture that fails it is not kept.',
    ],
    summary: 'Pictures of v002: 1 taken, 1 copied, 5 not pictured (1 missing, 1 not-png, 1 wrong-width, 1 too-tall, 1 too-large).',
  });
  assert.deepEqual(fs.readdirSync(capturesOf(where, 'v002')).sort(), ['good-1280.png', 'kept-1280.png'], 'each failing file is removed');

  // a picture of an unchanged screen retaken with other bytes is taken, not copied
  put(picture(where, 'v002', 'kept-1280.png'), png(1280, 501));
  const retaken = turn(where, 'capture', ['--check', '--screens=kept,good']);
  assert.deepEqual([retaken.json.taken, retaken.json.copied, retaken.json.not_pictured, retaken.json.removed], [2, 0, [], []]);
  assert.deepEqual(retaken.json.close, ['Pictures of v002: 2 taken, 0 copied.'], 'nothing removed, nothing said of it');

  const without = turn(where, 'capture', ['--check', '--no-browser-tool', '--screens=missing,text,good'], noTool(t));
  assert.deepEqual(without.json.not_pictured.map(each => [each.slug, each.reason]), [['missing', 'no-browser-tool'], ['text', 'no-browser-tool']]);
  assert.equal(without.json.taken, 1);
  assert.deepEqual(without.json.removed, [], 'a picture that is not there was not removed by this check');
});

test('a check told the session has no browser tool is refused when a shell browser tool is on the machine, and checks nothing', t => {
  const where = project(t);
  publish(where, { screens: ['missing', 'text', 'good'].map(slug => screen(slug)) });
  put(picture(where, 'v001', 'text-1280.png'), Buffer.from('not a picture'));
  put(picture(where, 'v001', 'good-1280.png'), png(1280, 800));
  const before = snapshot(where.task);

  const refused = turn(where, 'capture', ['--check', '--no-browser-tool'], withTool(t));
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.deepEqual(refused.json, {
    ok: false,
    code: 'capture-browser-tool-found',
    message: '--no-browser-tool says this session has no browser tool, but playwright-cli is on this machine and runs through the shell. Nothing was checked and nothing was removed; take the pictures capture --plan lists with it, then run capture --check without --no-browser-tool, which gives a picture still not there as missing.',
  });
  assert.deepEqual(snapshot(where.task), before, 'the failing picture is still there: nothing was checked');

  // the refusals about the version and its screens still come first
  assert.equal(turn(where, 'capture', ['--check', '--no-browser-tool', '--version=v009'], withTool(t)).json.code, 'capture-version-unknown');
  assert.equal(turn(where, 'capture', ['--check', '--no-browser-tool', '--screens=away'], withTool(t)).json.code, 'capture-screen-unknown');

  // without the switch the same machine is never probed, and a picture not there is missing
  const plain = turn(where, 'capture', ['--check'], withTool(t));
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.deepEqual(plain.json.not_pictured.map(each => [each.slug, each.reason]), [['missing', 'missing'], ['text', 'not-png']]);
  assert.equal(plain.json.taken, 1);

  // and on a machine with no shell browser tool the session's word stands
  const without = turn(where, 'capture', ['--check', '--no-browser-tool'], noTool(t));
  assert.equal(without.code, 0, without.stdout + without.stderr);
  assert.deepEqual(without.json.not_pictured.map(each => [each.slug, each.reason]), [['missing', 'no-browser-tool'], ['text', 'no-browser-tool']]);
});

test('the check prints the pictures lines itself: the close\'s sentences and one counted line for a summary, in its own reasons', t => {
  const where = project(t);
  publish(where, { screens: ['inbox', 'settings', 'profile'].map(slug => screen(slug)) });
  const lines = (args = [], env = {}) => {
    const result = turn(where, 'capture', ['--check', ...args], env);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return [result.json.close, result.json.summary];
  };

  // nothing taken: every screen is named with the check's reason, and the summary names none
  assert.deepEqual(lines(), [
    ['Pictures of v001: 0 taken, 0 copied.', 'Not pictured: inbox (missing), settings (missing), profile (missing).'],
    'Pictures of v001: 0 taken, 0 copied, 3 not pictured (3 missing).',
  ]);

  // the session's word, where no shell browser tool is on the machine: counted, never listed
  const none = noTool(t);
  assert.deepEqual(lines(['--no-browser-tool'], none), [
    ['Pictures of v001: 0 taken, 0 copied.', 'No browser tool in this session: the pictures of 3 screens were not taken.'],
    'Pictures of v001: 0 taken, 0 copied, 3 not pictured (3 no-browser-tool).',
  ]);
  assert.deepEqual(lines(['--no-browser-tool', '--screens=inbox'], none), [
    ['Pictures of v001: 0 taken, 0 copied.', 'No browser tool in this session: the picture of 1 screen was not taken.'],
    'Pictures of v001: 0 taken, 0 copied, 1 not pictured (1 no-browser-tool).',
  ]);

  // a file that fails is named, a picture not there is counted under the session's word
  put(picture(where, 'v001', 'inbox-1280.png'), png(1280, 800));
  put(picture(where, 'v001', 'settings-1280.png'), png(640, 800));
  assert.deepEqual(lines(['--no-browser-tool'], none), [
    ['Pictures of v001: 1 taken, 0 copied.', 'Not pictured: settings (wrong-width).',
      'The check removed versions/v001/captures/settings-1280.png (wrong-width): a picture that fails it is not kept.',
      'No browser tool in this session: the picture of 1 screen was not taken.'],
    'Pictures of v001: 1 taken, 0 copied, 2 not pictured (1 wrong-width, 1 no-browser-tool).',
  ]);

  // every screen pictured: one sentence each, and the two are the same
  put(picture(where, 'v001', 'settings-1280.png'), png(1280, 700));
  put(picture(where, 'v001', 'profile-1280.png'), png(1280, 600));
  assert.deepEqual(lines(), [['Pictures of v001: 3 taken, 0 copied.'], 'Pictures of v001: 3 taken, 0 copied.']);

  // a version built on it copies the unchanged pictures, and the lines count them
  publish(where, { against: 'v001', screens: [screen('inbox', { html: '<main>inbox, redrawn</main>' })] });
  assert.equal(turn(where, 'capture', ['--plan']).code, 0);
  assert.deepEqual(lines(), [
    ['Pictures of v002: 0 taken, 2 copied.', 'Not pictured: inbox (missing).'],
    'Pictures of v002: 0 taken, 2 copied, 1 not pictured (1 missing).',
  ]);
});

test('a directory where a picture should be is named as not a PNG and left, the other pictures are still checked, and the plan lists it to take', t => {
  const where = project(t);
  publish(where, { screens: ['kept', 'folder', 'text', 'good'].map(slug => screen(slug)) });
  put(picture(where, 'v001', 'kept-1280.png'), png(1280, 500));
  put(picture(where, 'v001', 'folder-1280.png'), png(1280, 500));
  publish(where, { against: 'v001', screens: ['text', 'good'].map(slug => screen(slug, { html: `<main>${slug} again</main>` })) });
  // `folder` is unchanged and its picture is in v001: the plan would copy it, were the directory not in the way.
  fs.mkdirSync(picture(where, 'v002', 'folder-1280.png'), { recursive: true });
  put(picture(where, 'v002', 'text-1280.png'), Buffer.from('not a picture'));
  put(picture(where, 'v002', 'good-1280.png'), png(1280, 800));

  const planned = turn(where, 'capture', ['--plan']);
  assert.equal(planned.code, 0, planned.stdout + planned.stderr);
  assert.deepEqual(planned.json.take.map(each => [each.slug, each.width]), [['folder', 1280]], 'the directory is a picture to take');
  assert.deepEqual(planned.json.copied.map(each => each.slug), ['kept']);
  assert.equal(planned.json.present, 2, 'the two files, not the directory');

  const checked = turn(where, 'capture', ['--check']);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.deepEqual(checked.json.not_pictured, [
    { slug: 'folder', width: 1280, file: 'captures/folder-1280.png', reason: 'not-png' },
    { slug: 'text', width: 1280, file: 'captures/text-1280.png', reason: 'not-png' },
  ]);
  assert.deepEqual([checked.json.taken, checked.json.copied], [1, 1]);
  assert.deepEqual(checked.json.removed, [{ slug: 'text', width: 1280, file: 'captures/text-1280.png', reason: 'not-png' }], 'the directory was left, so it is not named as removed');
  assert.equal(checked.json.close[2], 'The check removed versions/v002/captures/text-1280.png (not-png): a picture that fails it is not kept.');
  assert.deepEqual(fs.readdirSync(capturesOf(where, 'v002')).sort(), ['folder-1280.png', 'good-1280.png', 'kept-1280.png'], 'the failing file is removed, the directory is left');
  assert.equal(fs.statSync(picture(where, 'v002', 'folder-1280.png')).isDirectory(), true);

  assert.deepEqual(turn(where, 'capture', ['--check', '--no-browser-tool', '--screens=folder'], noTool(t)).json.not_pictured.map(each => each.reason), ['not-png'], 'something is there, so the reason is not the missing one');
});

test('each refusal says what is wrong in its declared words, exits 1 and writes nothing', t => {
  const where = project(t);
  const folder = where.mockups;
  const refused = (args, code, message) => {
    const before = fs.existsSync(where.task) ? snapshot(where.task) : {};
    const result = turn(where, 'capture', args);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.deepEqual(result.json, { ok: false, code, message });
    assert.deepEqual(snapshot(where.task), before, 'nothing was written');
  };
  refused(['--plan'], 'capture-version-unknown',
    `latest is not a published version of ${folder} (versions/index.json lists none). Nothing was written; name one of those with --version, or leave --version out to picture the latest once a turn has published one.`);

  publish(where, { screens: [screen('inbox'), screen('settings')] });
  publish(where, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
  refused(['--check', '--version=v009'], 'capture-version-unknown',
    `v009 is not a published version of ${folder} (versions/index.json lists v001, v002). Nothing was written; name one of those with --version, or leave --version out to picture the latest once a turn has published one.`);
  refused(['--plan'], 'capture-not-html',
    'v002 is an ascii version, so it has no pages to picture. Nothing was written; name an html version with --version.');
  refused(['--plan', '--version=v001', '--screens=inbox,profile,billing'], 'capture-screen-unknown',
    '--screens names profile, billing, which v001 does not hold (it holds inbox, settings). Nothing was written; name screens of that version, or leave --screens out to picture every screen.');

  const file = path.join(where.versions, 'v001', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const each of manifest.screens) delete each.captures;
  fs.writeFileSync(file, JSON.stringify(manifest));
  refused(['--check', '--version=v001'], 'capture-undeclared',
    'The manifest of v001 declares no pictures, so the version was drawn before pictures were declared. Nothing was written; picture a version drawn since, or draw the next version with a turn, whose manifest declares them.');

  const written = project(t);
  const started = turn(written, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'scope.md'), '# Inbox\n## In scope\n- Reply from the inbox\n');
  fs.writeFileSync(path.join(started.json.version_dir, '.turn.json'), JSON.stringify({ note: 'a scope', format: 'scope', fidelity: 'sketch', grounding: { digest: null, stale: false } }));
  assert.equal(turn(written, 'finish', [`--version=${started.json.version}`]).code, 0);
  const scope = turn(written, 'capture', ['--plan']);
  assert.deepEqual(scope.json, { ok: false, code: 'capture-not-html', message: 'v001 is a written scope, so it has no pages to picture. Nothing was written; name an html version with --version.' });
});

test('a call with neither or both calls, or a switch that belongs to the other call, is a usage error at exit 2', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox')] });
  for (const args of [
    [],
    ['--plan', '--check'],
    ['--check', '--retake', '--screens=inbox'],
    ['--plan', '--retake'],
    ['--plan', '--no-browser-tool'],
    ['--plan', '--format=html'],
  ]) {
    const result = turn(where, 'capture', args);
    assert.equal(result.code, 2, `${args.join(' ')}: ${result.stdout}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^turn: /);
  }
  assert.equal(fs.existsSync(capturesOf(where, 'v001')), false, 'a usage error writes nothing');
});

test('with no browser tool on the path, both calls answer, write only PNG files under captures/, and answer the same when run again', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox'), screen('settings')] });
  put(picture(where, 'v001', 'inbox-1280.png'), png(1280, 900));
  publish(where, { against: 'v001', screens: [screen('settings', { html: '<main>settings, redrawn</main>' })] });
  const empty = fs.mkdtempSync(path.join(where.root, 'empty-bin-'));
  const env = pathEnv(empty);
  const before = snapshot(where.task);

  const plan = turn(where, 'capture', ['--plan'], env);
  assert.equal(plan.code, 0, plan.stdout + plan.stderr);
  const check = turn(where, 'capture', ['--check', '--no-browser-tool'], env);
  assert.equal(check.code, 0, check.stdout + check.stderr);
  assert.deepEqual(check.json.not_pictured, [{ slug: 'settings', width: 1280, file: 'captures/settings-1280.png', reason: 'no-browser-tool' }]);
  assert.deepEqual(check.json.removed, []);
  assert.equal(check.json.copied, 1);

  const after = snapshot(where.task);
  const added = Object.keys(after).filter(name => !Object.hasOwn(before, name));
  assert.deepEqual(added, ['analysis/mockups/versions/v002/captures/inbox-1280.png']);
  assert.deepEqual(Object.keys(before).filter(name => before[name] !== after[name]), [], 'no other file changed');

  const planAgain = turn(where, 'capture', ['--plan'], env);
  assert.deepEqual(turn(where, 'capture', ['--plan'], env).json, planAgain.json);
  assert.deepEqual(turn(where, 'capture', ['--check', '--no-browser-tool'], env).json, check.json);
  assert.deepEqual(snapshot(where.task), after, 'a call run again writes nothing new');
});

test('a check told the browser call was refused gives every picture not there as browser-refused, in one close line, and the probe does not overrule it', t => {
  const where = project(t);
  publish(where, { screens: ['inbox', 'settings', 'profile'].map(slug => screen(slug)) });
  put(picture(where, 'v001', 'inbox-1280.png'), png(1280, 800));
  const before = snapshot(where.task);

  // a shell browser tool is on the machine: the probe proves it is installed, not that this session may run it
  const refused = turn(where, 'capture', ['--check', '--browser-refused'], withTool(t));
  assert.equal(refused.code, 0, refused.stdout + refused.stderr);
  assert.deepEqual(refused.json.not_pictured.map(each => [each.slug, each.reason]), [['settings', 'browser-refused'], ['profile', 'browser-refused']]);
  assert.equal(refused.json.taken, 1);
  assert.deepEqual(refused.json.removed, []);
  assert.deepEqual(refused.json.close, [
    'Pictures of v001: 1 taken, 0 copied.',
    'The browser tool was refused in this session: the pictures of 2 screens were not taken.',
  ]);
  assert.equal(refused.json.summary, 'Pictures of v001: 1 taken, 0 copied, 2 not pictured (2 browser-refused).');
  assert.deepEqual(snapshot(where.task), before, 'a picture not there is not a file the check removes');

  // one screen is said in the singular, and a machine with no tool reads the same
  const one = turn(where, 'capture', ['--check', '--browser-refused', '--screens=settings'], noTool(t));
  assert.equal(one.code, 0, one.stdout + one.stderr);
  assert.deepEqual(one.json.close, [
    'Pictures of v001: 0 taken, 0 copied.',
    'The browser tool was refused in this session: the picture of 1 screen was not taken.',
  ]);

  // the switch says one thing about the session: with --no-browser-tool, or on the plan, it is a usage error
  assert.equal(turn(where, 'capture', ['--check', '--browser-refused', '--no-browser-tool'], noTool(t)).code, 2);
  assert.equal(turn(where, 'capture', ['--plan', '--browser-refused']).code, 2);
});
