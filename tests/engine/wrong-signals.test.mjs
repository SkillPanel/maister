import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT } from '../helpers.mjs';
import { ID } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';

// Three small wrong signals: a correct requirement id the plan check refuses,
// a stopped run whose dashboard reads as if every phase were done, and mockup
// pages that ask the browser for an icon that is not there.

test('a requirement id may carry more than one letter group, each followed by a hyphen', () => {
  for (const id of ['R-MED-1', 'R-MED-2.1', 'NFR-UI-3']) assert.ok(ID.test(id), `${id} is an id`);
  for (const id of ['R-MED--1', 'R--MED-1', 'R-MED-', '-R-MED-1']) assert.ok(!ID.test(id), `${id} is not an id`);
});

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
const script = fs.readFileSync(path.join(ASSETS, 'dashboard.js'), 'utf8');

function page() {
  const context = vm.createContext({});
  vm.runInContext(script, context);
  return context;
}

const phase = (id, name, status, extra = {}) => ({ id, name, status, started: null, completed: null, skip_reason: null, summary: null, decisions: [], risks: [], artifacts: [], gate: null, ...extra });
const text = markup => markup.replace(/<[^>]+>/g, '');

test('a stopped run never reads as if every phase were done', () => {
  const data = {
    generated: '2026-12-02T21:20:00Z',
    task: { title: 'Stopped run', type: 'development', status: 'stopped', description: null, path: '.maister/tasks/development/x', current_activity: null },
    characteristics: {},
    phases: [
      phase('analysis', 'Analysis', 'completed'),
      phase('planning', 'Planning', 'completed', { gate: { question: 'Approve the plan?', answer: 'Stop here' } }),
      phase('implementation', 'Implementation', 'skipped', { stopped: true }),
      phase('verification', 'Verification', 'skipped', { stopped: true }),
    ],
    verification: { status: null, suite_run: null, suite_rule: null, issues: [], fixes: [], reverify_count: 0 },
    pages: [],
  };
  const lead = text(page().leadBand(data, Date.parse('2026-12-02T21:20:00Z')));
  assert.ok(!lead.includes('4 of 4 phases'), lead);
  assert.ok(lead.includes('2 of 4 phases'), lead);
});

const MOCKUP = path.join(ROOT, 'plugins/maister/skills/mockup-studio');
const ICON = '<link rel="icon" href="data:,">';

test('every mockup page head names an empty icon, so the browser asks for none', () => {
  for (const file of ['assets/shell.html', 'assets/template.html']) {
    assert.ok(fs.readFileSync(path.join(MOCKUP, file), 'utf8').includes(ICON), file);
  }
  const render = fs.readFileSync(path.join(MOCKUP, 'scripts/lib/render.mjs'), 'utf8');
  assert.equal(render.split(ICON).length - 1, (render.match(/<head>/g) || []).length, 'each head render.mjs builds');
});
