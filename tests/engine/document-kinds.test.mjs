import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { documentKindsOf, ownedDocuments } from '../../plugins/maister/skills/workflow-engine/scripts/lib/companions.mjs';
import { foldDefinition, resolve } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { ENGINE_DIR, FIXTURES, verb } from '../helpers.mjs';

// The `document_kinds:` block: which markdown artifacts of which steps a closing
// write checks, and as which kind. Carried, merged and checked as `html_companions:`
// is, and kept out of the graph hash.

const BASE = path.join(FIXTURES, 'definitions/companions.yml');
const BLOCK = 'html_companions:\n  analysis: [report]\n  specification: [spec]\n  review: [report]\n';
const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');

/** A scratch copy of the companions fixture with `block` (raw YAML) after its companions block, and extra files beside it. */
function scratchDir(t, block = '', extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-kinds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const text = fs.readFileSync(BASE, 'utf8');
  assert.ok(text.includes(BLOCK), 'the fixture carries the block this helper extends');
  fs.writeFileSync(path.join(dir, 'companions.yml'), text.replace(BLOCK, BLOCK + block));
  fs.copyFileSync(path.join(FIXTURES, 'definitions/companions.md'), path.join(dir, 'companions.md'));
  for (const [name, content] of Object.entries(extra)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

function validate(args) {
  const result = verb(['validate', ...args]);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

const kindWarnings = report => report.warnings.filter(warning => warning.startsWith('document-kind-'));
const plain = value => JSON.parse(JSON.stringify(value));

test('merge: an overlay entry replaces a step\'s whole, {} clears it, the profile has the last word, a malformed entry adds nothing', t => {
  const dir = scratchDir(t, 'document_kinds:\n  analysis: {report: document}\n  specification: {spec: document, notes: note}\n  review: {report: document}\n', {
    'kinds.overlay.yml': 'extends: companions.yml\ndocument_kinds:\n  specification: {spec: note}\n  analysis: {}\n'
      + 'profiles:\n  lean:\n    document_kinds:\n      review: {report: note}\n',
  });
  const definition = readDefinition(path.join(dir, 'companions.yml'));
  const overlay = readDefinition(path.join(dir, 'kinds.overlay.yml'));

  const base = documentKindsOf({ definition });
  assert.equal(Object.getPrototypeOf(base), null);
  assert.deepEqual(plain(base), { analysis: { report: 'document' }, specification: { spec: 'document', notes: 'note' }, review: { report: 'document' } });
  assert.deepEqual(plain(documentKindsOf({ definition, overlays: [overlay] })),
    { specification: { spec: 'note' }, review: { report: 'document' } });
  assert.deepEqual(plain(documentKindsOf({ definition, overlays: [overlay], profile: 'lean' })),
    { specification: { spec: 'note' }, review: { report: 'note' } });

  const malformed = { file: 'x.overlay.yml', doc: { document_kinds: { review: 'note', analysis: { report: 'page' }, specification: { spec: 1 } } } };
  assert.deepEqual(plain(documentKindsOf({ definition, overlays: [malformed] })), plain(base));
  assert.deepEqual(plain(documentKindsOf({ definition: { file: 'y.yml', doc: { document_kinds: ['report'] } } })), {});
  assert.deepEqual(plain(documentKindsOf()), {});

  const folded = foldDefinition({ definition, overlays: [overlay] });
  assert.deepEqual(ownedDocuments({ merged: base, definition: folded }, 'specification'),
    [{ key: 'spec', path: 'implementation/spec.md', kind: 'document' }, { key: 'notes', path: 'implementation/notes.md', kind: 'note' }]);
  assert.deepEqual(ownedDocuments({ merged: { analysis: { data: 'document', missing: 'note', report: 'note' } }, definition: folded }, 'analysis'),
    [{ key: 'report', path: 'analysis/report.md', kind: 'note' }], 'a non-markdown path and an undeclared key are left out');
  assert.deepEqual(ownedDocuments({ merged: base, definition: folded }, 'wrap-up'), []);
});

test('each malformed shape is an error, located at its path, in a definition, an overlay and a profile', t => {
  const cases = [
    ['document_kinds: [report]\n', 'document_kinds', /^document_kinds is a mapping of step id to a mapping of artifact key to a kind; .* is not$/],
    ['document_kinds:\n  Analysis_1: {report: document}\n', 'document_kinds.Analysis_1', /^"Analysis_1" is not a node id$/],
    ['document_kinds:\n  analysis: report\n', 'document_kinds.analysis', /^document_kinds\.analysis is a mapping of the step's artifact keys to a kind; "report" is not$/],
    ['document_kinds:\n  analysis: [report]\n', 'document_kinds.analysis', /is a mapping of the step's artifact keys to a kind/],
    ['document_kinds:\n  analysis: {report: page}\n', 'document_kinds.analysis.report', /^a document's kind is document or note; "page" is not$/],
    ['document_kinds:\n  analysis: {report: 1}\n', 'document_kinds.analysis.report', /^a document's kind is document or note; .* is not$/],
    ['document_kind:\n  analysis: {report: document}\n', 'document_kind', /did you mean "document_kinds"\?/],
  ];
  for (const [block, at, message] of cases) {
    const dir = scratchDir(t, block);
    const { code, report } = validate([`--definition=${path.join(dir, 'companions.yml')}`]);
    assert.equal(code, 1, block);
    const found = report.errors.filter(error => error.path === at);
    assert.equal(found.length, 1, `${block}: ${JSON.stringify(report.errors)}`);
    assert.match(found[0].message, message, block);
  }

  const dir = scratchDir(t, '', {
    'bad.overlay.yml': 'extends: companions.yml\ndocument_kinds:\n  analysis: report\n'
      + 'profiles:\n  lean:\n    document_kinds:\n      review: {report: page}\n',
  });
  const overlay = path.join(dir, 'bad.overlay.yml');
  const { code, report } = validate([`--definition=${path.join(dir, 'companions.yml')}`, `--overlay=${overlay}`]);
  assert.equal(code, 1);
  assert.deepEqual(report.errors.map(error => [error.file, error.path]).sort(),
    [[overlay, 'document_kinds.analysis'], [overlay, 'profiles.lean.document_kinds.review.report']]);
});

test('an unknown step, an undeclared artifact and a non-markdown path each warn and validate; a disabled step is silent', t => {
  const dir = scratchDir(t, 'document_kinds:\n  ghost: {report: document}\n  analysis: {missing: document, data: note, report: document}\n', {
    'warn.overlay.yml': 'extends: companions.yml\nprofiles:\n  wide:\n    document_kinds:\n      phantom: {log: note}\n',
    'trim.overlay.yml': 'extends: companions.yml\ndisable: [review]\ndocument_kinds:\n  review: {report: document}\n',
  });
  const definition = path.join(dir, 'companions.yml');
  const { code, report } = validate([`--definition=${definition}`]);
  assert.equal(code, 0, JSON.stringify(report.errors));
  assert.deepEqual(kindWarnings(report), [
    'document-kind-unknown-node:document_kinds.ghost:ghost',
    'document-kind-unknown-artifact:document_kinds.analysis.missing:analysis',
    'document-kind-not-markdown:document_kinds.analysis.data:analysis',
  ]);
  const profiled = validate([`--definition=${definition}`, `--overlay=${path.join(dir, 'warn.overlay.yml')}`, '--profile=wide']);
  assert.equal(profiled.code, 0, JSON.stringify(profiled.report.errors));
  assert.ok(kindWarnings(profiled.report).includes('document-kind-unknown-node:profiles.wide.document_kinds.phantom:phantom'));
  const trimmed = validate([`--definition=${definition}`, `--overlay=${path.join(dir, 'trim.overlay.yml')}`]);
  assert.equal(trimmed.code, 0, JSON.stringify(trimmed.report.errors));
  assert.ok(!kindWarnings(trimmed.report).some(warning => warning.includes(':review')), 'a removed step is not warned about');
});

test('resolve omits the block and the block leaves the graph hash where it was', t => {
  const kinds = 'document_kinds:\n  analysis: {report: document}\n  specification: {spec: note}\n';
  const withBlock = verb(['resolve', `--definition=${path.join(scratchDir(t, kinds), 'companions.yml')}`]);
  assert.equal(withBlock.code, 0, withBlock.stdout);
  assert.ok(!withBlock.stdout.includes('document_kinds'));
  const without = verb(['resolve', `--definition=${path.join(scratchDir(t, ''), 'companions.yml')}`]);
  assert.equal(JSON.parse(withBlock.stdout).graph_hash, JSON.parse(without.stdout).graph_hash);

  for (const name of ['development', 'research', 'performance', 'migration', 'product-design']) {
    const definition = readDefinition(path.join(WORKFLOWS, `${name}.yml`));
    const { document_kinds: _kinds, ...doc } = definition.doc;
    assert.ok(definition.doc.document_kinds, `${name} declares the block`);
    assert.equal(resolve({ definition }).graph_hash, resolve({ definition: { ...definition, doc } }).graph_hash, name);
  }
});

// The specification's table, step: documents, with the keys of a `note` apart.
const TABLE = {
  development: {
    document: {
      'codebase-analysis': ['analysis', 'clarifications'], 'gap-analysis': ['gap', 'scope'],
      specification: ['requirements', 'spec', 'technical_clarifications'], 'spec-audit': ['audit'],
      planning: ['plan', 'visual_coverage'], verification: ['report'], 'e2e-verification': ['e2e', 'fidelity'],
    },
    note: { 'tdd-red': ['red_gate'], 'tdd-green': ['green_gate'] },
  },
  performance: {
    document: {
      'codebase-analysis': ['analysis', 'clarifications'], 'bottleneck-analysis': ['performance_analysis'],
      specification: ['requirements', 'spec'], 'spec-audit': ['audit'], planning: ['plan'], verification: ['report'],
    },
  },
  migration: {
    document: {
      'current-state-analysis': ['analysis', 'clarifications'], 'gap-analysis': ['target_state'],
      specification: ['requirements', 'spec', 'rollback_plan'], planning: ['plan'], verification: ['report', 'compatibility'],
    },
  },
  research: {
    document: {
      'research-foundation': ['plan', 'synthesis', 'report'], 'solution-generation': ['exploration'],
      'high-level-design': ['design', 'decision_log'],
    },
  },
  'product-design': {
    document: {
      intake: ['scope'], problem: ['problem_statement', 'personas'], alternatives: ['alternatives'],
      convergence: ['decisions'], specification: ['spec'], brief: ['brief'],
    },
  },
};

test('the built-ins check exactly the specification\'s documents, each a declared markdown artifact, and validate with no new warning', () => {
  for (const [name, expected] of Object.entries(TABLE)) {
    const file = path.join(WORKFLOWS, `${name}.yml`);
    const definition = readDefinition(file);
    const wanted = {};
    for (const [kind, steps] of Object.entries(expected)) {
      for (const [step, keys] of Object.entries(steps)) wanted[step] = Object.fromEntries(keys.map(key => [key, kind]));
    }
    assert.deepEqual(plain(documentKindsOf({ definition })), wanted, name);

    const merged = documentKindsOf({ definition });
    const folded = foldDefinition({ definition });
    for (const [step, entry] of Object.entries(merged)) {
      assert.deepEqual(ownedDocuments({ merged, definition: folded }, step).map(each => each.key), Object.keys(entry),
        `${name}.${step}: every key is declared and its path is literal markdown`);
    }
    const { code, report } = validate([`--definition=${file}`]);
    assert.equal(code, 0, `${name}: ${JSON.stringify(report.errors)}`);
    assert.deepEqual(kindWarnings(report), [], name);
  }
});
