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
 * The specification, the feature specification, the design decisions and the
 * implementation plan have rules (`readSpecification`, `readDesignDecisions`
 * and `readPlanGroups` hold them); every other kind departs from nothing.
 * Heading names are matched without regard to case. An id is letter groups
 * of one to three letters, each but the last followed by a hyphen, then digits,
 * with dotted parts allowed (`7`, `R10.1`, `FR-1`, `R-MED-1`).
 */

import { headingsOf } from './markdown.mjs';
import { plainText, sameHeading, sectionsOf } from './page.mjs';
import { GROUP_ID_PATTERN, groupKey } from './group-id.mjs';
import { listOf } from './planned-waves.mjs';

/** The kinds a document's file name gives it. */
export const SHAPE_KINDS = Object.freeze(['spec', 'feature-spec', 'design-decisions', 'implementation-plan', 'document']);

/** A requirement's id: letter groups of one to three letters, each but the last followed by a hyphen and the last one's hyphen optional, then digits, dotted parts allowed. */
export const ID = /^(?:[A-Za-z]{1,3}-)*(?:[A-Za-z]{1,3}-?)?\d+(?:\.\d+)*$/;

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
  dependencies: '"Dependencies" as group ids separated by commas, or "None"',
  files: '"Files to Modify" as paths separated by commas, or "None"',
  tier: '"Tier" to open with light, standard or deep',
  servesIds: '"Serves" as requirement ids separated by commas, or "None"',
  criteria: '"Acceptance Criteria" followed by a list',
};

/** The words the plan's rules print after "expected", for the plan's page. */
export const PLAN_WORDS = Object.freeze({ dependencies: WORDS.dependencies, files: WORDS.files, tier: WORDS.tier, serves: WORDS.servesIds, criteria: WORDS.criteria });

/** The departures of `blocks` from the shape of `kind`, as `{heading, expected}`. */
export function shapeOf(kind, blocks) {
  if (kind === 'design-decisions') return readDesignDecisions(blocks).departures;
  if (kind === 'implementation-plan') return readPlanGroups(blocks).departures;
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
 * A story's name as a person reads it, from its key: `user-story-quiet-night`,
 * or its id `quiet-night`, is "Quiet night", and one that is only a number is
 * "Story 3".
 */
export function storyTitle(key) {
  const words = key.replace(/^user-story-/, '').split('-').filter(Boolean).join(' ');
  return /^\d+$/.test(words) ? `Story ${words}` : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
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

const GROUP_TITLE = new RegExp(`^Task Group (${GROUP_ID_PATTERN}):\\s*(.*)$`);
const LABEL_LINE = /^\*\*([^*]+?):?\*\*:?\s*(.*)$/;
const FACTS = ['Dependencies', 'Files to Modify', 'Tier', 'Serves'];
const TIER = /^(light|standard|deep)\b/i;
const STEP_LABEL = /^(\S+)\s+([\s\S]*)$/;

/**
 * The implementation plan's groups as the page and the check read them:
 *   {groups, departures}
 * each group `{id, title, heading, blocks, facts, steps, criteria, notes,
 * faults}`, in plan order, `blocks` the section's own blocks as read. `facts` holds the four labelled lines as written (`null` for a
 * line the group lacks) and as read: `deps` the ids (null when the line is not
 * ids or "None"), `files` the entries (null when the line is missing or not
 * paths), `tier` its opening word (null when it opens with none of the three),
 * `serves` the requirement ids (null when not ids or "None"). `steps` are the
 * checkbox steps, each `{label, text, task, cases}`, `cases` the plain lists
 * under the group's first step and empty for the others — a `<id>.0` step holding the
 * others is the group itself, not a step, and its line goes to the notes; `criteria` the list after
 * "Acceptance Criteria", or null; `notes` every other block of the section, in
 * order. `faults` maps each rule a group departs from to its words.
 */
export function readPlanGroups(blocks) {
  const found = [];
  let current = null;
  for (const block of blocks) {
    if (block.type === 'heading' && block.level <= 3) {
      const named = block.level === 3 ? GROUP_TITLE.exec(plainText(block.text).trim()) : null;
      current = named ? { id: named[1], title: named[2], heading: block, blocks: [] } : null;
      if (current) found.push(current);
    } else if (current) current.blocks.push(block);
  }
  const keys = new Set(found.map(group => groupKey(group.id)));
  const departures = [];
  const groups = found.map(group => {
    const read = readGroup(group);
    const facts = read.written;
    const faults = {};
    const depsList = facts.Dependencies === null ? null : listOf(plainText(facts.Dependencies));
    const deps = depsList !== null && depsList.every(id => keys.has(groupKey(id))) ? depsList : null;
    if (deps === null) faults.dependencies = WORDS.dependencies;
    const filesList = facts['Files to Modify'] === null ? null : listOf(plainText(facts['Files to Modify']));
    const files = filesList !== null && (filesList.length || /^none\.?$/i.test(plainText(facts['Files to Modify']).trim())) && filesList.every(entry => !/\s/.test(entry)) ? filesList : null;
    if (files === null) faults.files = WORDS.files;
    const tierWord = facts.Tier === null ? null : TIER.exec(plainText(facts.Tier).trim());
    if (tierWord === null) faults.tier = WORDS.tier;
    const servesList = facts.Serves === null ? null : listOf(plainText(facts.Serves));
    const serves = servesList !== null && servesList.every(id => ID.test(id)) ? servesList : null;
    if (serves === null) faults.serves = WORDS.servesIds;
    if (read.criteria === null) faults.criteria = WORDS.criteria;
    for (const words of Object.values(faults)) departures.push({ heading: `Task Group ${group.id}`, expected: words });
    return {
      id: group.id,
      title: group.title,
      heading: group.heading,
      blocks: group.blocks,
      facts: { written: facts, deps, files, tier: tierWord ? tierWord[1].toLowerCase() : null, serves },
      steps: read.steps,
      criteria: read.criteria,
      notes: read.notes,
      faults,
    };
  });
  return { groups, departures };
}

/** One group's section: its labelled lines, its steps, its criteria and the rest as notes. */
function readGroup(group) {
  const written = Object.fromEntries(FACTS.map(label => [label, null]));
  const steps = [];
  const notes = [];
  let criteria = null;
  let awaiting = false;
  for (const block of group.blocks) {
    if (block.type === 'paragraph') {
      const kept = [];
      awaiting = false;
      for (const line of block.text.split('\n')) {
        const label = LABEL_LINE.exec(line.trim());
        const name = label ? FACTS.find(each => each.toLowerCase() === label[1].trim().toLowerCase()) : null;
        if (name && written[name] === null) {
          written[name] = label[2].trim();
          // A tier's reason is something else the section says.
          if (name === 'Tier' && plainText(label[2]).trim().split(/\s+/).length > 1) kept.push(line);
          awaiting = false;
          continue;
        }
        if (label && label[1].trim().toLowerCase() === 'acceptance criteria' && label[2].trim() === '') {
          awaiting = true;
          continue;
        }
        awaiting = false;
        kept.push(line);
      }
      // Each labelled line opens a paragraph of its own; a line under it continues it.
      const chunks = [];
      for (const line of kept) {
        if (!chunks.length || LABEL_LINE.test(line.trim())) chunks.push([line]);
        else chunks[chunks.length - 1].push(line);
      }
      for (const chunk of chunks) notes.push({ ...block, text: chunk.join('\n') });
      continue;
    }
    if (block.type === 'list' && awaiting && criteria === null && block.items.every(item => item.task === null)) {
      criteria = block;
      awaiting = false;
      continue;
    }
    awaiting = false;
    if (block.type === 'list') stepsOf(block, group.id, steps, notes);
    else notes.push(block);
  }
  return { written, steps, criteria, notes };
}

/** Whether a step's label is `<id>.1` of its own group, whose id may hold a dot: `2b.1.1` in group `2b.1`. */
function isFirst(label, id) {
  return label.endsWith('.1') && groupKey(label.slice(0, -2)) === groupKey(id);
}

/** The checkbox steps of a list of group `id`, into `steps`; whatever else the list holds, into `notes`. */
function stepsOf(list, id, steps, notes) {
  const loose = [];
  for (const item of list.items) {
    if (item.task === null) {
      loose.push(item);
      continue;
    }
    const [first, ...rest] = item.blocks;
    const text = first && first.type === 'paragraph' ? first.text : '';
    const labelled = STEP_LABEL.exec(text);
    const label = labelled ? labelled[1] : '';
    const nested = rest.filter(block => block.type === 'list' && block.items.some(each => each.task !== null));
    // The plain lists under the group's own first step say what it tests; they stay with the step.
    const cases = isFirst(label, id) ? rest.filter(block => block.type === 'list' && !nested.includes(block)) : [];
    const other = rest.filter(block => !nested.includes(block) && !cases.includes(block));
    // A `<id>.0` box holding the steps is the group's own: its line and its mark stay in the notes.
    if (nested.length && /\.0$/.test(label)) notes.push({ type: 'list', ordered: false, start: null, tight: true, items: [{ task: item.task, blocks: first ? [first] : [] }] });
    else steps.push({ label, text: labelled ? labelled[2] : text, task: item.task, cases });
    if (other.length) notes.push({ type: 'paragraph', text: `**${label || 'Step'}**` }, ...other);
    for (const each of nested) stepsOf(each, id, steps, notes);
  }
  if (loose.length) notes.push({ ...list, items: loose });
}
