/**
 * The shape check: how a document departs from the fixed shape its kind is
 * written in.
 *
 * `shapeOf(kind, blocks)` takes a document's kind (`spec`, `feature-spec`,
 * `design-decisions`, `implementation-plan`, or `document` for any other) and
 * its blocks as `readMarkdown` returns them, and returns each departure as
 * `{heading, expected}`: the heading the departure is under and what was
 * expected there, the words `draw-pages` prints after "expected" and a page
 * prints after "this view needs". It is pure, reads no file and changes
 * nothing; a departure never refuses and never stops a run.
 *
 * The specification, the feature specification and the design decisions have
 * rules (`readSpecification` and `readDesignDecisions` hold them); every other
 * kind departs from nothing.
 * Heading names are matched without regard to case. An id is one to three
 * letters, optional, then digits, with dotted parts allowed (`7`, `R10.1`).
 */

import { headingsOf } from './markdown.mjs';
import { plainText, sameHeading, sectionsOf } from './page.mjs';

/** The kinds a document's file name gives it. */
export const SHAPE_KINDS = Object.freeze(['spec', 'feature-spec', 'design-decisions', 'implementation-plan', 'document']);

/** A requirement's id: one to three letters, optional, then digits, dotted parts allowed. */
export const ID = /^[A-Za-z]{0,3}\d+(?:\.\d+)*$/;

const STORY_HEADING = /^(user-story-([a-z0-9-]+)) \(((?:confirmed|drafted)[^)]*)\)$/i;
const ACTION = /^\*\*Action:?\*\*:?\s*/i;
const SERVES_LABEL = /^\*\*Serves:?\*\*:?\s*/i;
const COLUMNS = ['Id', 'Requirement', 'Serves', 'Settled in'];
const STORY_IDS = /^[a-z0-9][a-z0-9-]*$/;

const WORDS = {
  goal: 'a second-level heading named "Goal" with a paragraph under it',
  story: 'a heading of the form "user-story-<id> (confirmed)" or "user-story-<id> (drafted, not confirmed)"',
  action: 'a list item labelled "Action"',
  table: 'one table with the columns Id, Requirement, Serves, Settled in',
  scope: 'a list',
  screens: 'one numbered second-level heading per screen or step, as "1. <title>"',
  serves: 'the section to open with a line labelled "Serves" listing story ids',
  direction: 'a second-level heading named "The chosen direction"',
};

/** The departures of `blocks` from the shape of `kind`, as `{heading, expected}`. */
export function shapeOf(kind, blocks) {
  if (kind === 'design-decisions') return readDesignDecisions(blocks).departures;
  if (kind !== 'spec' && kind !== 'feature-spec') return [];
  return readSpecification(kind, blocks).departures;
}

/**
 * The design decisions: a second-level heading named "The chosen direction".
 * Everything else on its page comes from the areas file and the record, so the
 * document has no other rule.
 */
export function readDesignDecisions(blocks) {
  const found = blocks.some(block => block.type === 'heading' && block.level === 2 && same(block.text, 'The chosen direction'));
  return { departures: found ? [] : [{ heading: 'The chosen direction', expected: WORDS.direction }] };
}

function same(text, name) {
  return sameHeading(text, name);
}

/** The text of the first block of an item, when it is a paragraph; else ''. */
function firstText(item) {
  const first = item.blocks[0];
  return first && first.type === 'paragraph' ? first.text : '';
}

/** The ids of a Serves cell or line: 'all', or story ids with or without their prefix; null when it is neither. */
function servesOf(text, known = null) {
  const cell = plainText(text).trim();
  if (cell.toLowerCase() === 'all') return 'all';
  const ids = cell.split(',').map(part => part.trim().replace(/^user-story-/, ''));
  if (ids.some(id => !STORY_IDS.test(id))) return null;
  if (known !== null && ids.some(id => !known.has(id))) return null;
  return ids;
}

/**
 * A specification as the page and the check read it:
 *   {goal, storiesHeading, stories, requirements, screens, outOfScope, headings, departures}
 * each part null when the document has none, and `fault` on the parts that
 * depart: the words after "expected" the part's own view needs. `departures`
 * lists every departure, in the document's order of rules.
 */
export function readSpecification(kind, blocks) {
  const feature = kind === 'feature-spec';
  const titleAt = blocks.findIndex(block => block.type === 'heading');
  const { sections } = sectionsOf(titleAt === -1 ? blocks : [...blocks.slice(0, titleAt), ...blocks.slice(titleAt + 1)]);
  const all = headingsOf(blocks);
  const departures = [];
  const out = { goal: null, storiesHeading: null, storiesFault: null, stories: [], requirements: null, screens: null, outOfScope: null, headings: all, departures };
  const find = name => sections.find(section => same(section.heading.text, name));
  const depart = (heading, expected) => departures.push({ heading, expected });

  // Goal.
  const goal = find('Goal');
  if (goal) {
    out.goal = { section: goal, fault: goal.blocks.some(block => block.type === 'paragraph') ? null : WORDS.goal };
    if (out.goal.fault) depart(plainText(goal.heading.text).trim(), WORDS.goal);
  } else depart('Goal', WORDS.goal);

  // Stories: only when the document has the heading.
  const storySection = find('User Stories');
  if (storySection) {
    out.storiesHeading = storySection;
    const parts = [];
    out.storiesLead = [];
    for (const block of storySection.blocks) {
      if (block.type === 'heading' && block.level === 3) parts.push({ heading: block, blocks: [] });
      else if (parts.length) parts[parts.length - 1].blocks.push(block);
      else out.storiesLead.push(block);
    }
    let fault = null;
    for (const part of parts) {
      const heading = plainText(part.heading.text).trim();
      const found = STORY_HEADING.exec(heading);
      // The mark is matched without regard to case; the id is lowercase letters, digits and hyphens.
      const matched = found && found[1] === found[1].toLowerCase() ? found : null;
      const story = { heading: part.heading, blocks: part.blocks, name: matched ? matched[1] : heading, id: matched ? matched[2] : null, mark: matched ? matched[3] : null, action: null };
      if (!matched) {
        depart(heading, WORDS.story);
        fault ??= WORDS.story;
      }
      for (const block of part.blocks) {
        if (block.type !== 'list' || story.action !== null) continue;
        const item = block.items.find(each => ACTION.test(firstText(each)));
        if (item) story.action = { item, text: firstText(item).replace(ACTION, '') };
      }
      if (story.action === null) {
        depart(heading, WORDS.action);
        fault ??= WORDS.action;
      }
      out.stories.push(story);
    }
    out.storiesFault = fault;
  }
  const known = storySection ? new Set(out.stories.filter(story => story.id !== null).map(story => story.id)) : null;

  if (!feature) {
    // Core Requirements: the first block is one table with fixed columns.
    const core = find('Core Requirements');
    if (!core) depart('Core Requirements', WORDS.table);
    else {
      const first = core.blocks[0];
      const columns = first && first.type === 'table' ? first.head.map(cell => plainText(cell).trim().toLowerCase()) : null;
      const requirements = { section: core, table: null, rows: [], sections: [], rest: [], fault: null };
      out.requirements = requirements;
      if (columns === null || columns.length !== COLUMNS.length || columns.some((name, at) => name !== COLUMNS[at].toLowerCase())) {
        requirements.fault = WORDS.table;
        depart(plainText(core.heading.text).trim(), WORDS.table);
      } else {
        requirements.table = first;
        const names = new Set(all.map(heading => plainText(heading.text).trim().toLowerCase()));
        for (const row of first.rows) {
          const id = plainText(row[0] ?? '').trim();
          const serves = known === null ? 'none' : servesOf(row[2] ?? '', known);
          const settled = plainText(row[3] ?? '').trim() === '' ? [] : plainText(row[3]).split(';').map(name => name.trim());
          const entry = { id, text: row[1] ?? '', serves: serves === 'none' ? null : serves, settled };
          requirements.rows.push(entry);
          if (serves === null) {
            const words = `row ${id} to serve story ids of this document or "all"`;
            depart(plainText(core.heading.text).trim(), words);
            requirements.fault ??= words;
          }
          if (settled.some(name => !names.has(name.toLowerCase()))) {
            const words = `row ${id} to name headings of this document under "Settled in"`;
            depart(plainText(core.heading.text).trim(), words);
            requirements.fault ??= words;
          }
        }
        // The third-level sections after the table: `Requirement <id>` opens its row.
        let current = null;
        for (const block of core.blocks.slice(1)) {
          if (block.type === 'heading' && block.level === 3) {
            const named = /^requirement\s+(\S+)$/i.exec(plainText(block.text).trim());
            current = named && ID.test(named[1]) ? { id: named[1], heading: block, blocks: [] } : null;
            if (current) requirements.sections.push(current);
            else requirements.rest.push(block);
          } else if (current && !(block.type === 'heading' && block.level <= 3)) current.blocks.push(block);
          else requirements.rest.push(block);
        }
      }
    }
  } else {
    // Screens and steps: numbered second-level headings, each opening with a Serves line.
    const screens = sections.filter(section => /^\d+\.\s+\S/.test(plainText(section.heading.text).trim()));
    if (!screens.length) depart('Screens and steps', WORDS.screens);
    else {
      out.screens = { fault: null, items: [] };
      for (const section of screens) {
        const text = plainText(section.heading.text).trim();
        const [, number, title] = /^(\d+)\.\s+(.*)$/.exec(text);
        const first = section.blocks[0];
        const label = first && first.type === 'paragraph' && SERVES_LABEL.test(first.text) ? first.text.replace(SERVES_LABEL, '') : null;
        const serves = label === null ? null : servesOf(label);
        if (serves === null) {
          depart(text, WORDS.serves);
          out.screens.fault ??= WORDS.serves;
        }
        out.screens.items.push({ section, number, title, serves });
      }
    }
  }

  // Out of scope: a list.
  const scope = find('Out of Scope');
  if (!scope) depart('Out of Scope', WORDS.scope);
  else {
    const lists = scope.blocks.filter(block => block.type === 'list');
    out.outOfScope = { section: scope, items: lists.flatMap(list => list.items), fault: lists.length ? null : WORDS.scope };
    if (out.outOfScope.fault) depart(plainText(scope.heading.text).trim(), WORDS.scope);
  }
  return out;
}
