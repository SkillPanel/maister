// The plugin's hooks module (hooks/display.mjs), run by `claude plugin test`
// through `make test-mod`. It reads the display files the engine writes and
// draws them; here the files are answered from memory, and so are the session's
// id, root and surfaces, so each case says exactly what is on disk. A shell call
// beneath the plugin changes the files as the engine's verb would.

import { describe, expect, mock, test } from 'claude-code/testing'

const ROOT = '/project'
const SESSION = 'session-a'
const RUN = `${ROOT}/.maister/tasks/development/2026-10-07-sample`
const RUN_URL = `file://${RUN}`
const DASHBOARD = `file://${RUN}/dashboard.html`
const POINTER = `${ROOT}/.maister/display/sessions/${SESSION}.json`
const STATUS = `${RUN}/display/status.json`
const BANNER = `${RUN}/display/banner.json`
const NEXT = `${RUN}/display/next.json`
const BRIEF_STAMP = `${RUN}/display/brief.json`
const PATCH = `${RUN}/.state-patch.json`

const FROZEN = '2026-10-07T16:24:39Z'
const LATER = '2026-10-07T16:33:39Z'
const PHASE_STARTED = '2026-10-07T16:31:09Z'
const LINE = 'Development · phase 5/12 · Specification · Add count() to the store'
const ENGINE = 'node "/plugin/skills/workflow-engine/scripts/workflow.mjs"'
const WRITE = `${ENGINE} write-state --state=${RUN}/orchestrator-state.yml --patch-file=${PATCH}`
const BRIEF = `${ENGINE} gate-brief --state=${RUN}/orchestrator-state.yml --node=specification-approval --json`
const RESUME = `${ENGINE} resume-check --state=${RUN}/orchestrator-state.yml`
const ASK = 'Specification complete. Ready to go on?'
const GLANCE = [
  'Checkpoint 2/10 · Specification',
  'The spec adds store.count(), which returns how many notes the store holds.',
  'Decided: 1 · open risks: 1',
  'Next: Specification audit',
  'Review: implementation/spec.md',
]
const PARTS = [
  { key: 'title', label: 'Checkpoint 2 of 10', text: 'Specification' },
  { key: 'headline', label: 'Done', text: 'The spec adds store.count(), which returns how many notes the store holds.' },
  { key: 'counts', label: 'Decided', text: '1', risks: '1 open risk', open: 1 },
  { key: 'next', label: 'Next', text: 'Specification audit' },
  {
    key: 'review',
    label: 'Review',
    files: [
      { label: 'spec.md', path: 'implementation/spec.md', href: `${RUN_URL}/implementation/spec.md` },
      { label: 'spec.html', path: 'implementation/spec.html', href: `${RUN_URL}/implementation/spec.html` },
    ],
    more: 1,
  },
]
const QUESTIONS = [{
  question: ASK,
  header: 'Spec',
  multiSelect: false,
  options: [{ label: 'Continue (Recommended)', description: 'go on' }, { label: 'Stop here', description: 'end' }],
}]

const json = (value: unknown) => JSON.stringify(value)
const NODES = {
  intake: { title: 'Intake', status: 'completed' },
  'codebase-analysis': { title: 'Codebase analysis', status: 'running' },
  'specification-approval': { title: 'Specification approval', status: 'pending' },
}
const statusDoc = (fields: Record<string, unknown> = {}) => json({
  version: 1,
  workflow: 'Development',
  task: 'Add count() to the store',
  phase: { index: 5, total: 12, title: 'Specification', started: FROZEN },
  checkpoint: { index: 2, total: 10, title: 'Specification approval' },
  status: 'in_progress',
  line: LINE,
  run_dir: RUN,
  run_url: RUN_URL,
  dashboard: DASHBOARD,
  started: FROZEN,
  nodes: NODES,
  saved: [],
  gate_open: false,
  artifacts: ['analysis/research-context', 'analysis/scope-clarifications.md', 'implementation/spec.md'],
  updated: LATER,
  ...fields,
})
const bannerDoc = json({
  version: 1,
  frozen: FROZEN,
  lines: ['Maister run started: Development', 'Task: Add count() to the store'],
  workflow: 'Development',
  task: 'Add count() to the store',
  checkpoints: 10,
  first_phase: 'Intake',
  run_dir: RUN,
  run_url: RUN_URL,
  dashboard: DASHBOARD,
})
const pointer = json({ version: 1, run_dir: RUN, updated: FROZEN })
const SET_ASK = 'Which notes does the tag filter keep?'
const SET_QUESTIONS = [{
  question: SET_ASK,
  header: 'Tag filter',
  multiSelect: false,
  options: [{ label: 'All of them (Recommended)', description: 'keep every note' }, { label: 'Only the tagged ones', description: 'drop the rest' }],
}]
const questionDoc = () => json({
  version: 1,
  kind: 'question',
  node: 'codebase-analysis',
  header: 'Analysis',
  question: SET_ASK,
  glance: ['Phase 2 of 12 · Codebase analysis', 'Tag filter · 3 questions'],
  position: { index: 2, total: 12 },
  questions: 3,
  parts: [
    { key: 'title', label: 'Phase 2 of 12', text: 'Codebase analysis' },
    { key: 'questions', label: 'Tag filter', text: '3 questions', count: 3 },
  ],
})
const nextDoc = (question: string, fields: Record<string, unknown> = {}) =>
  json({ version: 1, kind: 'gate', node: 'specification-approval', header: 'Spec', question, glance: GLANCE, parts: PARTS, ...fields })

type Shell = { stdout?: string; stderr?: string; error?: string; files?: Record<string, string>; gone?: string[] }
type Written = { error?: string }
type Seen = { status: Array<string | undefined>; logs: string[]; ids: string[]; results: unknown[] }

/**
 * The engine beneath the plugin: these files on disk, this session drawn on
 * these surfaces, and each shell call answered by the next of `shells`, which
 * changes the files as the verb would and exits as it would.
 */
function beneath(on: any, files: Record<string, string>, { surfaces = ['terminal'], shells = [] as Shell[], writes = [] as Written[], root = ROOT, cwd = root } = {}): Seen {
  const seen: Seen = { status: [], logs: [], ids: [], results: [] }
  on('session.id', () => ({ value: SESSION }))
  on('session.root', () => ({ value: root }))
  on('session.cwd', () => ({ value: cwd }))
  on('session.surfaces', () => ({ value: surfaces }))
  // Off Windows the kit reads a drive path as relative and puts its own folder before it.
  const asked = (path: string) => path.replace(/^.*\/(?=[A-Z]:)/, '')
  on('fs.exists', ($: unknown, e: { path: string }) => ({ value: Object.keys(files).some(file => file === asked(e.path) || file.startsWith(`${asked(e.path)}/`)) }))
  on('fs.read', ($: unknown, e: { path: string }) => (asked(e.path) in files ? { value: files[asked(e.path)] } : { deny: `${e.path}: missing` }))
  on('ui.status', ($: unknown, e: { text?: string }) => {
    seen.status.push(e.text)
    return { value: undefined }
  })
  on('ui.log', ($: unknown, e: { text: string }) => {
    seen.logs.push(e.text)
    return { value: undefined }
  })
  on('ui.render', () => ({ type: 'engine', ref: 0 }))
  on('session.start', () => ({ cwd: ROOT }))
  on('tool.call', { tool: 'Bash' }, ($: unknown, e: { tool_use_id: string }) => {
    seen.ids.push(e.tool_use_id)
    const shell = shells.shift() ?? {}
    Object.assign(files, shell.files ?? {})
    for (const file of shell.gone ?? []) delete files[file]
    const answer = shell.error !== undefined
      ? { isError: true, result: shell.error, text: shell.error }
      : { result: { stdout: shell.stdout ?? '', stderr: shell.stderr ?? '', interrupted: false } }
    seen.results.push(answer)
    return answer
  })
  on('tool.call', { tool: 'Write' }, ($: unknown, e: { tool_use_id: string; file_path: string }) => {
    seen.ids.push(e.tool_use_id)
    const write = writes.shift() ?? {}
    if (write.error !== undefined) return { isError: true, result: write.error, text: write.error }
    return { result: { type: 'create', filePath: e.file_path, content: '' } }
  })
  return seen
}

/** A tool row as the transcript draws it once the call has returned. */
const toolRow = (id: string, tool: string, input: unknown, fields: Record<string, unknown> = {}) =>
  ({ tool_use_id: id, tool, input, isRunning: false, isErrored: false, isInterrupted: false, output: {}, ...fields })

/** Mount one row on a surface and read what it draws. */
async function row($: any, surface: 'terminal' | 'desktop', id: string, tool = 'Bash', fields: Record<string, unknown> = {}) {
  const ui = await $.ui.mount({ plugin: 'maister', surface, component: 'ToolUse', requestId: id, props: toolRow(id, tool, {}, fields) })
  const drawn = await ui.drawn()
  const texts = (await ui.findAll({ type: 'Text' })).map((each: any) => each.text)
  const links = (await ui.findAll({ type: 'Link' })).map((each: any) => ({ href: each.props.href, text: flatten(each) }))
  const styles = (await ui.findAll({ type: 'Link' })).map((each: any) => each.children?.[0]?.props)
  const colours = Object.fromEntries((await ui.findAll({ type: 'Text' })).map((each: any) => [each.text, each.props.color]))
  await ui.unmount()
  return { drawn, texts, links, styles, colours }
}

const BAND = { hasSurvey: false, isWorking: true, maxRows: 6, bodyColumns: 100, scroll: { offset: 0, bodyRows: 6, total: 2 }, view: {} }

/** Mount the band on a surface and read what it draws. */
async function band($: any, surface: 'terminal' | 'desktop', props: Record<string, unknown> = {}) {
  const ui = await $.ui.mount({ plugin: 'maister', surface, component: 'AbovePrompt', props: { ...BAND, ...props } })
  const drawn = await ui.drawn()
  const texts = (await ui.findAll({ type: 'Text' })).map((each: any) => each.text)
  const links = (await ui.findAll({ type: 'Link' })).map((each: any) => ({ href: each.props.href, text: flatten(each) }))
  const colours = Object.fromEntries((await ui.findAll({ type: 'Text' })).map((each: any) => [each.text, each.props.color]))
  await ui.unmount()
  return { drawn, texts, links, colours }
}

/** Ask the gate's question, after any calls `first` makes, and read what each surface draws around the dialog while it is open. */
async function askAndDraw($: any, on: any, questions = QUESTIONS, first = async () => {}) {
  const drawn: Record<string, { texts: string[]; links: Array<{ href: unknown; text: string }>; rows: number } | undefined> = {}
  on('tool.call', { tool: 'AskUserQuestion' }, async () => {
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: 'maister', surface, component: 'AskUserQuestion', props: { tool: 'AskUserQuestion', questions } })
      const tree: any = await ui.drawn()
      const box = tree?.type === 'Box' ? tree.children?.[0] : null
      if (box?.type === 'Box' && box.props?.borderStyle) {
        drawn[surface] = {
          texts: (box.children ?? []).map(flatten),
          links: (await ui.findAll({ type: 'Link' })).map((each: any) => ({ href: each.props.href, text: flatten(each) })),
          rows: around(box, surface === 'terminal'),
        }
      }
      await ui.unmount()
    }
    return { result: { answers: {} } }
  })
  await first()
  await $.tool.call({ tool: 'AskUserQuestion', questions })
  return drawn
}

/**
 * The rows a tree takes around the dialog, as Claude Code's own check counts
 * them (read from its validator): an inline element outside another one row, a
 * string one more per forty characters (and a row of its own outside an inline
 * element), a link the rows of a space and its URL where it is drawn as one, a
 * border two. The test kit does not hold a tree to it; this does.
 */
function around(node: any, links: boolean, inline = false): number {
  if (typeof node === 'string') return (inline ? 0 : 1) + Math.floor(node.length / 40)
  if (!node || typeof node !== 'object') return 0
  const isInline = node.type === 'Text' || node.type === 'Link'
  let rows = isInline && !inline ? 1 : 0
  if (node.type === 'Link' && links) rows += Math.floor((1 + String(node.props?.href ?? '').length) / 40)
  if (node.props?.borderStyle !== undefined) rows += 2
  for (const child of node.children ?? []) rows += around(child, links, inline || isInline)
  return rows
}

/** An element's shown text, its nested children joined. */
function flatten(node: any): string {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  return (node.children ?? []).map(flatten).join('')
}

// ---------------------------------------------------------------------------
// B: the start card
// ---------------------------------------------------------------------------

describe('start card', () => {
  const freeze = (stderr = ''): Shell => ({
    stdout: 'Show the person...\nMaister run started: Development\n',
    stderr,
    files: { [POINTER]: pointer, [STATUS]: statusDoc({ updated: FROZEN, phase: { index: 1, total: 12, title: 'Intake' } }), [BANNER]: bannerDoc },
  })

  test('draws in place of the freeze\'s row, with links to the dashboard and the task folder where they open', async ($: any, on: any) => {
    const seen = beneath(on, {}, { shells: [freeze()] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    for (const surface of ['terminal', 'desktop'] as const) {
      const drawn = await row($, surface, seen.ids[0])
      expect(drawn.texts).toContain('Development run started')
      expect(drawn.texts).toContain('Add count() to the store')
      expect(drawn.texts).toContain('up to 10 checkpoints · first: Intake')
      expect(drawn.links).toEqual(surface === 'terminal' ? [
        { href: DASHBOARD, text: 'Open dashboard ↗' },
        { href: RUN_URL, text: 'Open task folder ↗' },
      ] : [])
      for (const style of drawn.styles) expect(style).toMatchObject({ color: '#7cc4e8', underline: true })
      expect((drawn.drawn as any).type).not.toBe('engine')
      expect((drawn.drawn as any).props).toMatchObject({ borderStyle: 'round', borderColor: '#4a4f5a', paddingX: 2, paddingY: 1 })
    }
    expect(seen.logs).toEqual([])
  })

  test('draws under the row it does not replace when the freeze wrote a warning', async ($: any, on: any) => {
    const seen = beneath(on, {}, { shells: [freeze('warning: dashboard-data.js was not written')] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn = await row($, 'terminal', seen.ids[0])
    expect(drawn.texts).toContain('Development run started')
    expect(JSON.stringify(drawn.drawn)).toContain('"engine"')
  })

  test('draws under a compound freeze\'s row, which it does not replace', async ($: any, on: any) => {
    const seen = beneath(on, {}, { shells: [freeze()] })
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT} && ${WRITE}` })
    const drawn = await row($, 'terminal', seen.ids[0])
    expect(drawn.texts).toContain('Development run started')
    expect(JSON.stringify(drawn.drawn)).toContain('"engine"')
  })

  test('falls back to the banner\'s log lines, once, where no surface draws the card', async ($: any, on: any) => {
    const seen = beneath(on, {}, { surfaces: ['vscode'], shells: [freeze(), {}] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.logs).toEqual(['Maister run started: Development', 'Task: Add count() to the store'])
    const drawn = await row($, 'terminal', seen.ids[0])
    expect(drawn.drawn).toMatchObject({ type: 'engine' })
  })

  test('is not drawn once a later write has moved the run on, nor for an unrelated row', async ($: any, on: any) => {
    const seen = beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [BANNER]: bannerDoc }, { shells: [{}] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
    expect(seen.logs).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// C: the run band
// ---------------------------------------------------------------------------

describe('run band', () => {
  test('draws the run, its links, the phase as dots and how long it has run, never the next checkpoint', async ($: any, on: any) => {
    const clock = mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    for (const surface of ['terminal', 'desktop'] as const) {
      const drawn = await band($, surface)
      expect(drawn.texts).toContain('Development')
      expect(drawn.texts).toContain('Add count() to the store')
      expect(drawn.texts).toContain('●●●●●●●●●●●●')
      expect(drawn.texts).toContain('phase 5 of 12 · Specification')
      expect(drawn.texts).toContain('running for 9 min')
      expect(drawn.texts.join(' ')).not.toMatch(/checkpoint/)
      expect(drawn.links).toEqual(surface === 'terminal' ? [{ href: DASHBOARD, text: 'Dashboard ↗' }, { href: RUN_URL, text: 'Task folder ↗' }] : [])
      expect(drawn.colours).toMatchObject({ Development: '#907aca', '●●●●': '#79c08b', '●': '#e3bd59', '●●●●●●●': '#5a5f69' })
      if (surface === 'terminal') expect(drawn.colours).toMatchObject({ 'Dashboard ↗': '#7cc4e8', 'Task folder ↗': '#7cc4e8' })
    }
    await clock.advance(60_000)
    expect((await band($, 'terminal')).texts).toContain('running for 10 min')
  })

  test('keeps a skipped phase in its place as a hollow dim dot, so the total holds', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ phase: { index: 7, total: 12, title: 'Implementation', skipped: [3, 4] } }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const drawn = await band($, 'terminal')
    expect(drawn.texts).toContain('●●○○●●●●●●●●')
    expect(drawn.texts).toContain('phase 7 of 12 · Implementation')
    expect(drawn.colours).toMatchObject({ '●●': '#79c08b', '○○': '#8c909a', '●': '#e3bd59', '●●●●●': '#5a5f69' })
  })

  test('times the phase under way from its own start, never the run\'s', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ phase: { index: 12, total: 15, title: 'Verification', started: PHASE_STARTED } }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const drawn = await band($, 'terminal')
    expect(drawn.texts).toContain('phase 12 of 15 · Verification')
    expect(drawn.texts).toContain('running for 2 min')
    expect(drawn.texts.join(' ')).not.toContain('running for 9 min')
  })

  test('shows no clock while no phase is under way, though the run has a start', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ phase: { index: 5, total: 12, title: 'Specification', started: null } }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const drawn = await band($, 'terminal')
    expect(drawn.texts).toContain('phase 5 of 12 · Specification')
    expect(drawn.texts.join(' ')).not.toMatch(/running for/)
  })

  test('never says how long anything will take', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const text = (await band($, 'terminal')).texts.join(' ')
    expect(text).not.toMatch(/usually|about|left|remaining|estimate|eta/i)
  })

  test('yields while a survey holds the band', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect((await band($, 'terminal', { hasSurvey: true })).drawn).toMatchObject({ type: 'engine' })
  })

  test('keeps to one row when the band has one', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const drawn: any = (await band($, 'terminal', { maxRows: 1 })).drawn
    expect(drawn.props.flexDirection).toBe('row')
    expect((await band($, 'terminal', { maxRows: 0 })).drawn).toMatchObject({ type: 'engine' })
  })

  test('frames the band with no blank row of its own when the rows allow', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    for (const maxRows of [4, 5, 6]) {
      const drawn: any = (await band($, 'terminal', { maxRows })).drawn
      expect(drawn.props).toMatchObject({ flexDirection: 'column', borderStyle: 'round', borderColor: '#4a4f5a', paddingX: 1 })
      for (const space of ['margin', 'marginTop', 'marginBottom', 'marginY', 'padding', 'paddingTop', 'paddingBottom', 'paddingY', 'height', 'minHeight']) expect(drawn.props[space]).toBeUndefined()
      expect(drawn.children).toHaveLength(2)
    }
  })

  test('drops the frame as the rows shrink', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    for (const maxRows of [2, 3]) {
      const drawn: any = (await band($, 'terminal', { maxRows })).drawn
      expect(drawn.props).toMatchObject({ flexDirection: 'column', marginLeft: 2 })
      expect(drawn.props.borderStyle).toBeUndefined()
      expect(drawn.props.marginTop).toBeUndefined()
      expect(drawn.children).toHaveLength(2)
    }
  })

  const GROUPS = {
    node: 'implementation',
    kind: 'groups',
    wave: 2,
    items: ['done', 'done', 'done', 'running', 'running', 'reverted', 'to_run'].map(state => ({ state })),
    line: 'groups 3 of 7 done · 2 running in wave 2 · 1 reverted · 1 to run',
  }

  test('draws a phase\'s parts as a third line, a segment per part, when the rows allow', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ parts: GROUPS }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: 'maister', surface, component: 'AbovePrompt', props: { ...BAND, maxRows: 5 } })
      const drawn: any = await ui.drawn()
      expect(drawn.props.borderStyle).toBe('round')
      expect(drawn.children).toHaveLength(3)
      const line = drawn.children[2]
      expect(flatten(line)).toBe(`■■■■■■■${GROUPS.line}`)
      const segments = line.children[0].children.map((each: any) => each.props.color)
      expect(segments).toEqual(['#79c08b', '#79c08b', '#79c08b', '#e3bd59', '#e3bd59', '#e06c75', '#5a5f69'])
      await ui.unmount()
    }
    const text = (await band($, 'terminal', { maxRows: 5 })).texts.join(' ')
    expect(text).not.toMatch(/usually|about|left|remaining|estimate|eta|of \d+ waves/i)
  })

  test('folds the parts line away before anything else as the rows shrink', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ parts: GROUPS }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const framed: any = (await band($, 'terminal', { maxRows: 4 })).drawn
    expect(framed.props.borderStyle).toBe('round')
    expect(framed.children).toHaveLength(2)
    for (const maxRows of [2, 3]) {
      const drawn: any = (await band($, 'terminal', { maxRows })).drawn
      expect(drawn.props.borderStyle).toBeUndefined()
      expect(drawn.children).toHaveLength(2)
    }
    expect((await band($, 'terminal', { maxRows: 1 })).texts.join(' ')).not.toContain('groups')
  })

  test('draws no parts line for a run without parts or one that has ended', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ parts: null }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect((await band($, 'terminal', { maxRows: 6 })).drawn).toMatchObject({ props: { borderStyle: 'round' } })
    expect(((await band($, 'terminal', { maxRows: 6 })).drawn as any).children).toHaveLength(2)
  })

  test('an ended run draws no parts line even when the status carries one', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ status: 'completed', parts: GROUPS }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect((await band($, 'terminal', { maxRows: 6 })).texts.join(' ')).not.toContain('groups')
  })

  test('names how an ended run ended, with no dots and no clock', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc({ status: 'completed' }) })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const drawn = await band($, 'terminal')
    expect(drawn.texts).toContain('completed')
    expect(drawn.texts.join(' ')).not.toMatch(/running for|●/)
  })

  test('draws nothing, and sets no status line, when this session drives no run', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    const seen = beneath(on, {}, { surfaces: ['vscode'] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((await band($, 'terminal')).drawn).toMatchObject({ type: 'engine' })
    expect(seen.status).toEqual([])
  })

  test('a run another session last wrote draws from the resume check that points this session at it', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    const seen = beneath(on, { [STATUS]: statusDoc() }, { shells: [{ stdout: '{"ok":true}\n', files: { [POINTER]: pointer } }] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect((await band($, 'terminal')).drawn).toMatchObject({ type: 'engine' })
    await $.tool.call({ tool: 'Bash', command: RESUME })
    const drawn = await band($, 'terminal')
    expect(drawn.texts).toContain('Development')
    expect(drawn.texts).toContain('phase 5 of 12 · Specification')
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a run in another checkout than the session\'s folder draws from the pointer in the session\'s folder', async ($: any, on: any) => {
    const seen = beneath(on, { '/workspace/.maister/display/sessions/session-a.json': pointer, [STATUS]: statusDoc() }, { surfaces: ['vscode'], root: '/workspace' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual([LINE])
  })

  test('a session in a subfolder draws from the nearest .maister above it', async ($: any, on: any) => {
    const seen = beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() }, { surfaces: ['vscode'], root: `${ROOT}/packages/store` })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual([LINE])
  })

  test('a nearer .maister without a pointer is where the search ends', async ($: any, on: any) => {
    const seen = beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [`${ROOT}/packages/.maister/config.yml`]: '' }, { surfaces: ['vscode'], root: `${ROOT}/packages/store` })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual([])
  })

  test('a session on a Windows path finds its pointer above a subfolder', async ($: any, on: any) => {
    const seen = beneath(on, { 'C:\\work/.maister/display/sessions/session-a.json': pointer, [STATUS]: statusDoc() }, { surfaces: ['vscode'], root: 'C:\\work\\packages\\store' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual([LINE])
  })

  test('with a pointer under the start folder and one under the folder the shell moved to, the later one draws', async ($: any, on: any) => {
    const other = '/other/.maister/tasks/development/2026-10-07-other'
    const moved = json({ version: 1, run_dir: other, updated: LATER })
    const files = {
      [POINTER]: pointer, [STATUS]: statusDoc(),
      '/other/.maister/display/sessions/session-a.json': moved, [`${other}/display/status.json`]: statusDoc({ line: 'Other run', run_dir: other }),
    }
    const seen = beneath(on, files, { surfaces: ['vscode'], cwd: '/other' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    files[POINTER] = json({ version: 1, run_dir: RUN, updated: '2026-10-07T16:40:00.000Z' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual(['Other run', LINE])
  })

  test('a refused resume check points at nothing, so nothing draws', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    beneath(on, { [STATUS]: statusDoc() }, { shells: [{ stdout: '{"ok":false}\n' }] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: RESUME })
    expect((await band($, 'terminal')).drawn).toMatchObject({ type: 'engine' })
  })

  test('the status line stands in for it only where no surface draws the band', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    const drawn = beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() }, { surfaces: ['terminal', 'vscode'] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(drawn.status).toEqual([])
  })

  test('the status line is the fallback on a surface without the band', async ($: any, on: any) => {
    mock.clock(on, { now: Date.parse(LATER) })
    const seen = beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() }, { surfaces: ['vscode'] })
    await $.session.start({ cwd: ROOT, surface: 'vscode', isInteractive: true })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(seen.status).toEqual([LINE, LINE])
  })
})

// ---------------------------------------------------------------------------
// D: the gate panel
// ---------------------------------------------------------------------------

describe('gate panel', () => {
  test('the panel is two lines with links: the checkpoint, what was decided and the risks, then the review files', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK) })
    const drawn = await askAndDraw($, on)
    for (const surface of ['terminal', 'desktop'] as const) {
      const panel = drawn[surface]!
      expect(panel.texts).toEqual([
        'Checkpoint 2 of 10 · Specification · 1 decided · 1 open risk',
        'Review  spec.md  spec.html  +1 more',
      ])
      expect(panel.links).toEqual(surface === 'terminal' ? [
        { href: `${RUN_URL}/implementation/spec.md`, text: 'spec.md' },
        { href: `${RUN_URL}/implementation/spec.html`, text: 'spec.html' },
      ] : [])
      expect(panel.rows).toBeLessThanOrEqual(12)
    }
  })

  test('a run resumed at its gate draws the panel before the gate is answered', async ($: any, on: any) => {
    beneath(on, { [STATUS]: statusDoc() }, { shells: [
      { stdout: '{"ok":true}\n', files: { [POINTER]: pointer } },
      { stdout: '{}\n', files: { [NEXT]: nextDoc(ASK) } },
    ] })
    const drawn = await askAndDraw($, on, QUESTIONS, async () => {
      await $.tool.call({ tool: 'Bash', command: RESUME })
      await $.tool.call({ tool: 'Bash', command: BRIEF })
    })
    expect(drawn.terminal!.texts[0]).toBe('Checkpoint 2 of 10 · Specification · 1 decided · 1 open risk')
  })

  test('names how many fixes the run applied beside the decisions', async ($: any, on: any) => {
    const parts = PARTS.map(part => (part.key !== 'counts' ? part : { ...part, fixed: 2 }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    const panel = (await askAndDraw($, on)).terminal!
    expect(panel.texts[0]).toBe('Checkpoint 2 of 10 · Specification · 1 decided · 2 fixed · 1 open risk')
    expect(panel.rows).toBeLessThanOrEqual(12)
  })

  test('draws no fixed count when the run fixed nothing', async ($: any, on: any) => {
    const parts = PARTS.map(part => (part.key !== 'counts' ? part : { ...part, fixed: 0 }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    const panel = (await askAndDraw($, on)).terminal!
    expect(panel.texts[0]).toBe('Checkpoint 2 of 10 · Specification · 1 decided · 1 open risk')
  })

  test('draws a step title whole beside its checkpoint, however much of the row it takes', async ($: any, on: any) => {
    const title = 'Implementation planning for the store count and its paging'
    const parts = PARTS.map(part => (part.key !== 'title' ? part : { ...part, label: 'Checkpoint 6 of 10', text: title }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    const panel = (await askAndDraw($, on)).terminal!
    expect(panel.texts[0]).toBe(`Checkpoint 6 of 10 · ${title} · 1 decided · 1 open risk`)
    expect(panel.rows).toBeLessThanOrEqual(12)
  })

  test('names the review files without links where their URLs would take the panel past twelve rows', async ($: any, on: any) => {
    const deep = `${RUN_URL}/${'a-very-long-directory-name/'.repeat(12)}`
    const parts = PARTS.map(part => (part.key !== 'review' ? part : {
      ...part,
      files: part.files!.map(file => ({ ...file, href: `${deep}${file.path}` })),
    }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    const drawn = await askAndDraw($, on)
    const panel = drawn.terminal!
    expect(panel.links).toEqual([])
    expect(panel.texts[1]).toBe('Review  spec.md  spec.html  +1 more')
    expect(panel.rows).toBeLessThanOrEqual(12)
  })

  test('links the review files that fit and names the rest', async ($: any, on: any) => {
    const deep = `${RUN_URL}/${'a-very-long-directory-name/'.repeat(12)}`
    const parts = PARTS.map(part => (part.key !== 'review' ? part : {
      ...part,
      files: part.files!.map((file, index) => ({ ...file, href: index === 0 ? file.href : `${deep}${file.path}` })),
    }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    const panel = (await askAndDraw($, on)).terminal!
    expect(panel.links).toEqual([{ href: `${RUN_URL}/implementation/spec.md`, text: 'spec.md' }])
    expect(panel.texts[1]).toBe('Review  spec.md  spec.html  +1 more')
    expect(panel.rows).toBeLessThanOrEqual(12)
  })

  test('marks open risks in amber, the checkpoint in the brand colour, and the review files as links', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK) })
    let colours: Record<string, unknown> = {}
    let styles: unknown[] = []
    on('tool.call', { tool: 'AskUserQuestion' }, async () => {
      const ui = await $.ui.mount({ plugin: 'maister', surface: 'terminal', component: 'AskUserQuestion', props: { tool: 'AskUserQuestion', questions: QUESTIONS } })
      colours = Object.fromEntries((await ui.findAll({ type: 'Text' })).map((each: any) => [each.text, each.props.color]))
      styles = (await ui.findAll({ type: 'Link' })).map((each: any) => each.children?.[0]?.props)
      await ui.unmount()
      return { result: { answers: {} } }
    })
    await $.tool.call({ tool: 'AskUserQuestion', questions: QUESTIONS })
    expect(colours).toMatchObject({ '1 open risk': '#e3bd59', 'Checkpoint 2 of 10': '#907aca', '1 decided': '#8c909a' })
    expect(styles).toEqual([{ color: '#7cc4e8', underline: true }, { color: '#7cc4e8', underline: true }])
  })

  test('draws no open risks dim', async ($: any, on: any) => {
    const parts = PARTS.map(part => (part.key !== 'counts' ? part : { ...part, risks: 'no open risks', open: 0 }))
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts }) })
    let colour: unknown
    on('tool.call', { tool: 'AskUserQuestion' }, async () => {
      const ui = await $.ui.mount({ plugin: 'maister', surface: 'terminal', component: 'AskUserQuestion', props: { tool: 'AskUserQuestion', questions: QUESTIONS } })
      colour = (await ui.findAll({ type: 'Text' })).find((each: any) => each.text === 'no open risks')?.props.color
      await ui.unmount()
      return { result: { answers: {} } }
    })
    await $.tool.call({ tool: 'AskUserQuestion', questions: QUESTIONS })
    expect(colour).toBe('#8c909a')
  })

  test('draws the plain glance from a brief without parts', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc(ASK, { parts: undefined }) })
    const drawn = await askAndDraw($, on)
    expect(drawn.terminal!.texts).toEqual(GLANCE)
  })

  test('draws nothing above a question that is not the gate\'s', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: nextDoc('Which line endings should toCsv write?') })
    const drawn = await askAndDraw($, on)
    expect(drawn.terminal).toBeUndefined()
    expect(drawn.desktop).toBeUndefined()
  })

  test('a question set\'s panel names the step and its place, then the first header and the count', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc(), [NEXT]: questionDoc() })
    const drawn = await askAndDraw($, on, SET_QUESTIONS)
    for (const surface of ['terminal', 'desktop'] as const) {
      const panel = drawn[surface]!
      expect(panel.texts).toEqual(['Phase 2 of 12 · Codebase analysis', 'Tag filter · 3 questions'])
      expect(panel.links).toEqual([])
      expect(panel.rows).toBeLessThanOrEqual(12)
    }
  })

  test('draws nothing when no gate brief is open', async ($: any, on: any) => {
    beneath(on, { [POINTER]: pointer, [STATUS]: statusDoc() })
    const drawn = await askAndDraw($, on)
    expect(drawn.terminal).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// E: quiet bookkeeping
// ---------------------------------------------------------------------------

describe('quiet bookkeeping', () => {
  const saved = (fields: Record<string, unknown> = {}): Shell => ({
    stdout: 'workflow.nodes.intake\nworkflow.nodes.codebase-analysis\n',
    files: {
      [STATUS]: statusDoc({
        updated: '2026-10-07T16:40:00Z',
        saved: [
          { node: 'intake', title: 'Intake', status: 'completed' },
          { node: 'codebase-analysis', title: 'Codebase analysis', status: 'running' },
        ],
        ...fields,
      }),
    },
    gone: [PATCH],
  })
  const files = () => ({ [POINTER]: pointer, [STATUS]: statusDoc(), [BANNER]: bannerDoc })

  test('a clean state write draws as one line naming what it saved, the result unchanged for the model', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    const ran = await $.tool.call({ tool: 'Bash', command: WRITE })
    expect(ran.result).toEqual((seen.results[0] as any).result)
    for (const surface of ['terminal', 'desktop'] as const) {
      const drawn = await row($, surface, seen.ids[0])
      expect(drawn.texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
      expect(drawn.colours).toMatchObject({ '· maister · saved · intake → done, codebase analysis → running': '#8c909a', maister: '#907aca' })
    }
    const result = await $.ui.mount({ plugin: 'maister', surface: 'terminal', component: 'ToolResult', props: { tool_use_id: seen.ids[0], tool: 'Bash', output: {}, isErrored: false } })
    expect(await result.findAll({ type: 'Text' })).toEqual([])
    await result.unmount()
  })

  test('a state write by here-string draws as the same one quiet line', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ ...saved(), gone: [] }] })
    const content = json({ nodes: { intake: { status: 'completed' }, 'codebase-analysis': { status: 'running' } } })
    const ran = await $.tool.call({ tool: 'Bash', command: `${ENGINE} write-state --state=${RUN}/orchestrator-state.yml <<< '${content}'` })
    expect(ran.result).toEqual((seen.results[0] as any).result)
    const drawn = await row($, 'terminal', seen.ids[0])
    expect(drawn.texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
  })

  test('a quiet line sits under the row\'s bullet, dim, as a tool result\'s line does', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn: any = (await row($, 'terminal', seen.ids[0])).drawn
    expect(drawn).toMatchObject({ type: 'Box', props: { marginLeft: 2 } })
    expect(drawn.children[0].props.color).toBe('#8c909a')
  })

  test('an empty write draws nothing', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved({ saved: [] })] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn = await row($, 'terminal', seen.ids[0])
    expect(drawn.texts).toEqual([])
    expect((drawn.drawn as any).type).toBe('Box')
  })

  test('a repeat is dropped: the brief of the checkpoint a write already opened draws nothing', async ($: any, on: any) => {
    const parts = PARTS.map(part => (part.key !== 'title' ? part : { ...part, text: 'Specification approval' }))
    const seen = beneath(on, files(), { shells: [saved({ gate_open: true }), { stdout: '{"ok":true}', files: { [NEXT]: nextDoc(ASK, { parts }) } }, saved({ updated: '2026-10-07T16:41:00Z', saved: [{ node: 'intake', title: 'Intake', status: 'completed' }] }), saved({ updated: '2026-10-07T16:42:00Z', saved: [{ node: 'intake', title: 'Intake', status: 'completed' }] })] })
    for (const command of [WRITE, BRIEF, WRITE, WRITE]) await $.tool.call({ tool: 'Bash', command })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · checkpoint 2 of 10 · Specification approval', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual([])
    expect((await row($, 'terminal', seen.ids[2])).texts).toEqual(['· maister · saved · intake → done', 'maister'])
    expect((await row($, 'terminal', seen.ids[3])).texts).toEqual([])
  })

  test('a write that opens a gate draws as the checkpoint it opened', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved({ gate_open: true })] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · checkpoint 2 of 10 · Specification approval', 'maister'])
  })

  test('a clean gate brief draws as the checkpoint it briefs', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: '{"ok":true}', files: { [NEXT]: nextDoc(ASK) } }] })
    await $.tool.call({ tool: 'Bash', command: BRIEF })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · checkpoint 2 of 10 · Specification', 'maister'])
  })

  test('a clean question set brief draws as the questions it asks', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: '{}', files: { [NEXT]: questionDoc() } }] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} gate-brief --state=${RUN}/orchestrator-state.yml --node=codebase-analysis --request --patch-file=${PATCH}` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · 3 questions · Codebase analysis', 'maister'])
  })

  test('a refusal is never collapsed', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ error: 'Exit code 1\nstate-node-unknown: no node named intak' }] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0], 'Bash', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a write that landed with a warning draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ ...saved(), stderr: 'warning: display/status.json was not written' }] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a write the files do not show landing draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: '' }] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('another command that moves the run on is not the engine\'s verb, and draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: 'make test' })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  const STARTED = `${ENGINE} node-brief --state=${RUN}/orchestrator-state.yml --node=specification`
  const started = (fields: Record<string, unknown> = {}): Shell => ({
    stdout: 'the step\'s brief\n',
    files: { [STATUS]: statusDoc({ updated: '2026-10-07T16:40:00Z', saved: [{ node: 'specification', title: 'Specification', status: 'running' }], ...fields }) },
  })

  test('a step brief that recorded its start draws as one line naming the step, the result unchanged for the model', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [started()] })
    const ran = await $.tool.call({ tool: 'Bash', command: STARTED })
    expect(ran.result).toEqual((seen.results[0] as any).result)
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · started · specification', 'maister'])
  })

  test('a write and a step brief sent together each collapse, however close their stamps', async ($: any, on: any) => {
    // The engine stamps the status to the millisecond, one stamp per write: two calls in one second still differ.
    const seen = beneath(on, files(), { shells: [saved({ updated: '2026-10-07T16:40:00.120Z' }), started({ updated: '2026-10-07T16:40:00.480Z' })] })
    for (const command of [WRITE, STARTED]) await $.tool.call({ tool: 'Bash', command })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual(['· maister · started · specification', 'maister'])
  })

  test('a step brief after a write that leaves the stamp where the write put it draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved({ updated: '2026-10-07T16:40:00.120Z' }), { stdout: 'the step\'s brief\n' }] })
    for (const command of [WRITE, STARTED]) await $.tool.call({ tool: 'Bash', command })
    expect((await row($, 'terminal', seen.ids[1])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a step brief that recorded no start, the step already running, draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: 'the step\'s brief\n' }] })
    await $.tool.call({ tool: 'Bash', command: STARTED })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a refused step brief draws in full, and one that warned does too', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { ...started(), error: 'Exit code 1\nnode-brief-unknown-node' },
      { ...started({ updated: '2026-10-07T16:41:00Z' }), stderr: 'node-brief-graph-drift: the definition now resolves to another graph' },
    ] })
    for (const _ of [1, 2]) await $.tool.call({ tool: 'Bash', command: STARTED })
    for (const id of seen.ids) expect((await row($, 'terminal', id)).drawn).toMatchObject({ type: 'engine' })
  })

  test('a verb this module has never named collapses by the same proof', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} some-future-verb --state=${RUN}/orchestrator-state.yml` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
  })

  test('a verb that moved the status and no step draws nothing', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved({ saved: [] })] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} some-future-verb --state=${RUN}/orchestrator-state.yml` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual([])
  })

  const printed = (node: string, title: string, at: string, kind = 'step') => json({ version: 1, node, title, kind, printed: at })
  const briefOf = (node: string) => `${ENGINE} node-brief --state=${RUN}/orchestrator-state.yml --node=${node}`

  test('a checkpoint\'s brief, which starts nothing, collapses by the stamp it printed', async ($: any, on: any) => {
    const seen = beneath(on, { ...files(), [BRIEF_STAMP]: printed('intake', 'Intake', '2026-10-07T16:39:00.000Z') }, { shells: [
      { stdout: 'the gate\'s brief\n', files: { [BRIEF_STAMP]: printed('gap-approval', 'Gap approval', '2026-10-07T16:40:00.120Z', 'gate') } },
    ] })
    const ran = await $.tool.call({ tool: 'Bash', command: briefOf('gap-approval') })
    expect(ran.result).toEqual((seen.results[0] as any).result)
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · brief · gap approval', 'maister'])
  })

  test('the brief of a step the session then skips collapses, and so does the skip', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { stdout: 'the step\'s brief\n', files: { [BRIEF_STAMP]: printed('tdd-red', 'TDD red', '2026-10-07T16:40:00.120Z') } },
      saved({ updated: '2026-10-07T16:40:00.480Z', saved: [{ node: 'tdd-red', title: 'TDD red', status: 'skipped' }] }),
    ] })
    for (const command of [briefOf('tdd-red'), WRITE]) await $.tool.call({ tool: 'Bash', command })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · brief · TDD red', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual(['· maister · saved · TDD red → skipped', 'maister'])
  })

  test('two briefs of one node in one second each collapse, by their stamps to the millisecond', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { stdout: 'b\n', files: { [BRIEF_STAMP]: printed('gap-approval', 'Gap approval', '2026-10-07T16:40:00.120Z', 'gate') } },
      { stdout: 'b\n', files: { [BRIEF_STAMP]: printed('mockup-approval', 'Mockup approval', '2026-10-07T16:40:00.121Z', 'gate') } },
    ] })
    for (const node of ['gap-approval', 'mockup-approval']) await $.tool.call({ tool: 'Bash', command: briefOf(node) })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · brief · gap approval', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual(['· maister · brief · mockup approval', 'maister'])
  })

  test('a brief whose stamp did not move, or that warned, draws in full', async ($: any, on: any) => {
    const stamp = printed('gap-approval', 'Gap approval', '2026-10-07T16:40:00.120Z', 'gate')
    const seen = beneath(on, { ...files(), [BRIEF_STAMP]: stamp }, { shells: [
      { stdout: 'b\n' },
      { stdout: 'b\n', stderr: 'warning: display-unwritable: display/brief.json: EACCES', files: { [BRIEF_STAMP]: printed('gap-approval', 'Gap approval', '2026-10-07T16:41:00.000Z', 'gate') } },
    ] })
    for (const _ of [1, 2]) await $.tool.call({ tool: 'Bash', command: briefOf('gap-approval') })
    for (const id of seen.ids) expect((await row($, 'terminal', id)).drawn).toMatchObject({ type: 'engine' })
  })

  test('a read-only verb collapses on a clean exit, naming what it did', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: '{"model":"opus"}\n' }, { stdout: '== SKILL.md\n' }, { stdout: '{"next":"inline"}\n' }] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} dispatch-model --agent=Explore --host=claude` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} reference --at=SKILL.md` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} runner-step --state=${RUN}/orchestrator-state.yml --node=verification` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · picked the agent\'s model', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual(['· maister · printed a plugin reference', 'maister'])
    expect((await row($, 'terminal', seen.ids[2])).texts).toEqual(['· maister · read the runner\'s next step', 'maister'])
  })

  test('a read-only verb collapses before any run exists', async ($: any, on: any) => {
    const seen = beneath(on, {}, { shells: [{ stdout: '{"ok":true}\n' }] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} validate --definition=/plugin/skills/workflow-engine/workflows/development.yml` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · checked the workflow', 'maister'])
  })

  test('a read-only verb with a word on stderr, or a non-zero exit, draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { stdout: '{"model":"opus"}\n', stderr: 'warning: dispatch-model-config-unread' },
      { error: 'Exit code 1\nreference-unknown-section: references/verbs.md has no heading "finding-brief"' },
      { stdout: '', stderr: 'usage: scratch-dir needs --for' },
    ] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} dispatch-model --agent=Explore --host=claude` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} reference --at="references/verbs.md § finding-brief"` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} scratch-dir` })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[1], 'Bash', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[1])).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[2])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a findings brief and a run\'s close collapse on a clean exit, naming what they did', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { stdout: '{\n  "questions": []\n}\n' },
      { stdout: 'RUN-COMPLETE\n', stderr: 'wrap-up sections: Done, Needs you, Follow-ups, Next, Files, Dashboard — one last message\n' },
      { stdout: 'RUN-COMPLETE\n', stderr: 'child run: no wrap-up — the parent\'s walk goes on\n' },
    ] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} finding-brief --state=${RUN}/orchestrator-state.yml --node=spec-audit --findings-file=analysis/findings.json` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · briefed the findings', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).texts).toEqual(['· maister · wrapped up the run', 'maister'])
    // The same line again is the repeat a quiet line drops.
    expect((await row($, 'terminal', seen.ids[2])).texts).toEqual([])
    expect((await row($, 'terminal', seen.ids[2])).drawn).not.toMatchObject({ type: 'engine' })
  })

  test('a run\'s close that prints its standard candidate lines below the pointer still collapses, and one with a warning among them draws in full', async ($: any, on: any) => {
    const block = 'wrap-up sections: Done, Needs you, Follow-ups, Next, Files, Dashboard — one last message\n'
      + 'Standard candidates of development/2026-01-05-sample (/work/.maister/tasks/development/2026-01-05-sample), filed in .maister/standard-candidates/:\n'
      + '- New, seen in 1 run: Reject bad options early → standards/global/conventions.md; evidence: group 1 [2026-01-05-reject-bad-options-early-b9a336]\n'
      + '- Already held: Held — held by standards/global/errors.md § Errors\n'
    const seen = beneath(on, files(), { shells: [
      { stdout: 'RUN-COMPLETE\n', stderr: block },
      { stdout: 'RUN-COMPLETE\n', stderr: `${block}warning: candidates: /work/.maister/standard-candidates/x.json: could not read the candidate\n` },
    ] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · wrapped up the run', 'maister'])
    expect((await row($, 'terminal', seen.ids[1])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a findings brief or a run\'s close that errored or warned draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [
      { error: 'Exit code 1\nfinding-brief-list-invalid: analysis/findings.json is not a findings list' },
      { stdout: '', stderr: 'warning: analysis/findings.json could not be read; ask the findings in words\n' },
      { stdout: 'RUN-COMPLETE\n', stderr: 'warning: dashboard was not refreshed\nwrap-up sections: Done, Needs you, Follow-ups, Next, Files, Dashboard\n' },
      { error: 'Exit code 1\nRUN-FAILED: run-unfinished-nodes' },
    ] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} finding-brief --state=${RUN}/orchestrator-state.yml --node=spec-audit --findings-file=analysis/findings.json` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} finding-brief --state=${RUN}/orchestrator-state.yml --node=spec-audit --findings-file=analysis/findings.json` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} run-complete --state=${RUN}/orchestrator-state.yml` })
    expect((await row($, 'terminal', seen.ids[0], 'Bash', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[1])).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[2])).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[3], 'Bash', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
  })

  test('a read-only verb inside a compound command draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ stdout: '== SKILL.md\n' }] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} reference --at=SKILL.md | head -20` })
    expect((await row($, 'terminal', seen.ids[0])).drawn).toMatchObject({ type: 'engine' })
  })

  test('a compound command that moved the run draws in full, whichever side the engine is on', async ($: any, on: any) => {
    const commands = [`cd ${ROOT} && ${WRITE}`, `${WRITE} && echo done`, `${WRITE}; ls`, `${WRITE} | tail -1`, `${WRITE} 2>&1`, `${WRITE} 2>/dev/null`, `${WRITE}\nls`, `echo $(${WRITE})`]
    const seen = beneath(on, files(), { shells: commands.map((_, index) => saved({ updated: `2026-10-07T16:4${index}:00Z` })) })
    for (const command of commands) await $.tool.call({ tool: 'Bash', command })
    for (const id of seen.ids) expect((await row($, 'terminal', id)).drawn).toMatchObject({ type: 'engine' })
  })

  test('what a here-string carries is data: a separator inside its quotes joins nothing', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: `${ENGINE} write-state --state=${RUN}/orchestrator-state.yml <<< '{"summary":"a; b && c | d\\n"}'` })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
  })

  test('a write that points the session at another run collapses by the stamp they share', async ($: any, on: any) => {
    const seen = beneath(on, { [POINTER]: json({ version: 1, run_dir: `${ROOT}/.maister/tasks/research/other`, updated: FROZEN }), [STATUS]: statusDoc() }, { shells: [{
      stdout: 'workflow.nodes.intake\n',
      files: { [POINTER]: json({ version: 1, run_dir: RUN, updated: '2026-10-07T16:40:00Z' }), [STATUS]: statusDoc({ updated: '2026-10-07T16:40:00Z', saved: [{ node: 'intake', title: 'Intake', status: 'completed' }] }) },
    }] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0])).texts).toEqual(['· maister · saved · intake → done', 'maister'])
  })

  test('a row that errors after it was drawn quiet draws in full again', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0], 'Bash', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
  })

  test('the patch file draws as one line, then nothing once a write lands it', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const content = json({ nodes: { intake: { status: 'completed' }, 'codebase-analysis': { status: 'running' } } })
    await $.tool.call({ tool: 'Write', file_path: PATCH, content })
    const write = seen.ids[0]
    expect((await row($, 'terminal', write, 'Write')).texts).toEqual(['· maister · patch · intake → done, codebase analysis → running', 'maister'])
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const after = await row($, 'terminal', write, 'Write')
    expect(after.texts).toEqual([])
    expect((after.drawn as any).type).toBe('Box')
  })

  test('a patch whose write is refused keeps its line', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{ error: 'Exit code 1\nstate-patch-invalid' }] })
    await $.tool.call({ tool: 'Write', file_path: PATCH, content: json({ nodes: { intake: { status: 'completed' } } }) })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await row($, 'terminal', seen.ids[0], 'Write')).texts).toEqual(['· maister · patch · intake → done', 'maister'])
  })

  test('a Write of any other file draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files())
    await $.tool.call({ tool: 'Write', file_path: `${ROOT}/notes.md`, content: 'x' })
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/analysis/notes-to-self.md`, content: 'x' })
    expect((await row($, 'terminal', seen.ids[0], 'Write')).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[1], 'Write')).drawn).toMatchObject({ type: 'engine' })
  })

  test('an artifact write collapses to one line, its path a link where links open', async ($: any, on: any) => {
    const seen = beneath(on, files())
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/analysis/scope-clarifications.md`, content: '# Scope' })
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/analysis/research-context/sources.md`, content: '# Sources' })
    for (const surface of ['terminal', 'desktop'] as const) {
      const drawn = await row($, surface, seen.ids[0], 'Write')
      expect(flatten(drawn.drawn)).toBe('· maister · wrote analysis/scope-clarifications.md')
      expect(drawn.links).toEqual(surface === 'terminal' ? [{ href: `${RUN_URL}/analysis/scope-clarifications.md`, text: 'analysis/scope-clarifications.md' }] : [])
      for (const style of drawn.styles) expect(style).toMatchObject({ color: '#7cc4e8', underline: true })
    }
    expect(flatten((await row($, 'terminal', seen.ids[1], 'Write')).drawn)).toBe('· maister · wrote analysis/research-context/sources.md')
  })

  test('a failed artifact write draws in full', async ($: any, on: any) => {
    const seen = beneath(on, files(), { writes: [{ error: 'EACCES: permission denied' }] })
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/analysis/scope-clarifications.md`, content: '# Scope' })
    expect((await row($, 'terminal', seen.ids[0], 'Write')).drawn).toMatchObject({ type: 'engine' })
    expect((await row($, 'terminal', seen.ids[0], 'Write', { isErrored: true })).drawn).toMatchObject({ type: 'engine' })
  })

  test('without a declared list, any file in the task folder but the engine\'s own is an artifact', async ($: any, on: any) => {
    const seen = beneath(on, { ...files(), [STATUS]: statusDoc({ artifacts: undefined }) })
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/analysis/notes.md`, content: 'x' })
    await $.tool.call({ tool: 'Write', file_path: `${RUN}/orchestrator-state.yml`, content: 'x' })
    expect(flatten((await row($, 'terminal', seen.ids[0], 'Write')).drawn)).toBe('· maister · wrote analysis/notes.md')
    expect((await row($, 'terminal', seen.ids[1], 'Write')).drawn).toMatchObject({ type: 'engine' })
  })

  const call = (id: string, tool = 'Bash', fields: Record<string, unknown> = {}) =>
    ({ tool_use_id: id, tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: {}, ...fields })

  /** Mount a folded run of calls and read what it draws. */
  async function group($: any, calls: unknown[], isExpanded = false) {
    const ui = await $.ui.mount({ plugin: 'maister', surface: 'terminal', component: 'ToolGroup', props: { calls, isActive: false, isExpanded } })
    const drawn: any = await ui.drawn()
    const texts = (await ui.findAll({ type: 'Text' })).map((each: any) => each.text)
    await ui.unmount()
    return { drawn, texts }
  }

  test('a folded run of the engine\'s own calls draws as their lines alone', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Write', file_path: PATCH, content: json({ nodes: { intake: { status: 'completed' } } }) })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn = await group($, [call(seen.ids[0], 'Write'), call(seen.ids[1])])
    expect(drawn.texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
    expect(JSON.stringify(drawn.drawn)).not.toContain('"engine"')
  })

  test('a folded run of engine calls, one of which says nothing, draws only the quiet line in its place', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved({ saved: [] }), saved({ updated: '2026-10-07T16:41:00Z' })] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn = await group($, [call(seen.ids[0]), call(seen.ids[1])])
    expect(drawn.texts).toEqual(['· maister · saved · intake → done, codebase analysis → running', 'maister'])
    expect(JSON.stringify(drawn.drawn)).not.toContain('"engine"')
    const quiet = await group($, [call(seen.ids[0])])
    expect(quiet.texts).toEqual([])
    expect(JSON.stringify(quiet.drawn)).not.toContain('"engine"')
  })

  test('a folded run mixed with other calls draws as Claude Code draws it, nothing added', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [{}, saved()] })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    const drawn = await group($, [call(seen.ids[0]), call(seen.ids[1])])
    expect(drawn.drawn).toMatchObject({ type: 'engine' })
    expect(drawn.texts).toEqual([])
  })

  test('a folded run holding the freeze draws the start card', async ($: any, on: any) => {
    const seen = beneath(on, {}, { shells: [{
      stdout: 'Show the person...\n',
      files: { [POINTER]: pointer, [STATUS]: statusDoc({ updated: FROZEN }), [BANNER]: bannerDoc },
    }] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await group($, [call(seen.ids[0])])).texts).toContain('Development run started')
  })

  test('a folded run whose engine call errored, or one that is unfolded, draws as Claude Code draws it', async ($: any, on: any) => {
    const seen = beneath(on, files(), { shells: [saved()] })
    await $.tool.call({ tool: 'Bash', command: WRITE })
    expect((await group($, [call(seen.ids[0], 'Bash', { isErrored: true })])).drawn).toMatchObject({ type: 'engine' })
    expect((await group($, [call(seen.ids[0])], true)).drawn).toMatchObject({ type: 'engine' })
  })
})
