import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { OPERATOR, freeze, scratch, verb } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { askedText, withPointsRead } from '../../plugins/maister/skills/workflow-engine/scripts/lib/driven-read.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// A run of three steps, each with a checkpoint, for the tests of what a person
// reads and answers there, driven or at the terminal.

export const RISK = 'Two commands run at the same moment can lose a reservation';
export const X = { risk: RISK, tag: 'open', harm: 'fault', left: 'choice' };
export const SENTENCE = `I accept the risk that ${RISK[0].toLowerCase()}${RISK.slice(1)}. List it as accepted.`;
export const PERSON = { answered_by: OPERATOR, at: '2026-01-05T09:05:00Z', via: 'cockpit', actor: { kind: 'person', id: OPERATOR } };
const DEFINITION = `name: three-gates
version: 1
description: "Three steps, each with a checkpoint."
nodes:
${[1, 2, 3].map(n => `  step-${n}:
    uses: direct:step
    needs: [${n === 1 ? '' : `gate-${n - 1}`}]
  gate-${n}:
    type: gate
    needs: [step-${n}]
    ask: "Step ${n} is done. Go on?"
    options:
      go-on: continue
      again: {effect: revise, reruns: step-${n}}
      halt: stop
`).join('')}`;

/** A run of three checkpoints, answered by a driver, or at the terminal. */
export function begun(t, { driven = true, config = null } = {}) {
  const run = scratch(t);
  const definition = path.join(run.root, 'three-gates.yml');
  fs.writeFileSync(definition, DEFINITION);
  fs.writeFileSync(path.join(run.root, 'three-gates.md'), '# Three gates\n\n## step\n\nDo the step.\n');
  if (config !== null) fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
  if (config !== null) fs.writeFileSync(path.join(run.root, '.maister/config.yml'), config);
  freeze(run, { definition, ...(driven ? { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } } : {}) });
  const text = () => fs.readFileSync(run.state, 'utf8');
  const doc = () => parse(text());
  const patch = value => { const result = writeState({ state: run.state, patch: value }); assert.ok(result.ok, JSON.stringify(result.errors)); return result.notes.join('\n'); };
  const brief = node => { const result = gateBrief({ state: run.state, node, form: 'json' }); assert.ok(result.ok, JSON.stringify(result)); return result; };
  const question = node => brief(node).picker.question;
  const points = () => Object.values(doc().points ?? {}).map(entries => entries.map(each => each.is));
  const fileOf = node => path.join(run.dir, 'gates', `${node}.request.yml`);
  return {
    run, text, doc, patch, question, points,
    step: (n, risks, more = {}) => patch({ nodes: { [`step-${n}`]: { status: 'completed' } }, node_summaries: { [`step-${n}`]: { summary: 'Done.', headline: 'Done.', ...(risks === undefined ? {} : { risks }), ...more } } }),
    /** Asks the checkpoint as a driver does, its request kept with the question's text, or what `change` makes of it. */
    ask(node, change = request => request) {
      const { checkpoint } = brief(node);
      const request = change({
        node, kind: 'approval', question: checkpoint.ask, options: checkpoint.options.map(({ id, label, effect }) => ({ id, label, effect })),
        context: { summary: 'Done.', artifacts: [], checkpoint: JSON.parse(JSON.stringify(checkpoint)), asked_text: askedText({ state: run.state, node }) },
      });
      fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
      fs.writeFileSync(fileOf(node), `${JSON.stringify({ version: 1, ...request, asked_at: '2026-01-05T09:00:00Z' })}\n`);
      refreshIndex(run.dir);
      patch({ orchestrator: { gate_pending: { node, request: `gates/${node}.request.yml`, since: '2026-01-05T09:00:00Z' } }, nodes: { [node]: { status: 'suspended' } } });
      return request;
    },
    /** Records the answer as a driver's own verb does: the request first, then the state in one write. */
    answer(node, request, more = {}) {
      const answer = { option: 'go-on', ...PERSON, ...more };
      fs.writeFileSync(fileOf(node), `${JSON.stringify({ version: 1, ...request, asked_at: '2026-01-05T09:00:00Z', answer })}\n`);
      const edited = text().replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
        .replace(new RegExp(`^( {4}${node}: \\{kind: gate, status: )suspended`, 'm'), '$1completed')
        .replace(/^node_summaries:\n/m, `node_summaries:\n  ${node}:\n    answer: ${answer.option}\n`);
      const given = { text: edited, node, request, answer };
      const result = withPointsRead(given);
      fs.writeFileSync(run.state, result.text);
      patch({});
      return { ...result, given };
    },
    passes: node => verb(['node-brief', `--state=${run.state}`, `--node=${node}`]).stdout,
  };
}

/** What a person typed at the first checkpoint, recorded as an answer of its step. */
export const typed = (question, more = {}) => ({ decision: 'The risk is accepted.', by: 'operator', question_id: 'step-1-typed-risk', question, answer: SENTENCE, actor: PERSON.actor, ...more });
