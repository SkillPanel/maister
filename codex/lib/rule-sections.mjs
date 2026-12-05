/**
 * How a standards file's rules are read: its `###` sections, and the form two
 * rule texts are compared in. The standards script compares built-in rules
 * and applies exact edits with these, and the candidate store's script checks
 * a rule's heading with them, so both read a file one way.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

export const isBlank = line => /^[ \t]*$/.test(line);

/** `lines` without their leading and trailing blank lines. */
export function trimBlank(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start])) start += 1;
  while (end > start && isBlank(lines[end - 1])) end -= 1;
  return lines.slice(start, end);
}

/** A heading as sections are known by it: whitespace collapsed, trimmed. */
export const headingOf = text => text.replace(/\s+/g, ' ').trim();

/**
 * The form two texts are compared in: LF line endings, each run of spaces and
 * tabs one space, no trailing space, no leading or trailing blank line. Line
 * breaks stay, so a reflowed rule reads as edited.
 */
export function normalise(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[ \t]+/g, ' ').replace(/ $/, ''));
  return trimBlank(lines).join('\n');
}

/**
 * A Markdown file's lines (LF) and its `###` sections. A section runs from its
 * `### ` line to the line before the next `# `, `## ` or `### ` line, or to the
 * end; a line inside a ``` or ~~~ fence is never a heading, and a `####` line
 * stays inside its section. Each section carries its heading (whitespace
 * collapsed, trimmed), its line range, its text (trimmed of blank lines,
 * otherwise as written) and that text normalised.
 */
export function parseSections(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const sections = [];
  let open = null;
  let fence = null;
  const close = end => {
    if (open) sections.push({ ...open, end });
    open = null;
  };
  lines.forEach((line, index) => {
    if (fence !== null) {
      if (line.startsWith(fence)) fence = null;
      return;
    }
    if (line.startsWith('```') || line.startsWith('~~~')) {
      fence = line.slice(0, 3);
      return;
    }
    if (/^#{1,3} /.test(line)) {
      close(index);
      if (line.startsWith('### ')) open = { heading: headingOf(line.slice(4)), start: index };
    }
  });
  close(lines.length);
  for (const section of sections) {
    section.text = trimBlank(lines.slice(section.start, section.end)).join('\n');
    section.normal = normalise(section.text);
  }
  return { lines, sections };
}

/**
 * Whether `text` is one rule: its first line that is not blank is a `### `
 * line, and no other `# `, `## ` or `### ` line follows outside a fence. The
 * rule's heading when it is, null when it is not.
 */
export function oneRule(text) {
  if (typeof text !== 'string') return null;
  const { lines, sections } = parseSections(text);
  const first = lines.findIndex(line => !isBlank(line));
  if (sections.length !== 1 || sections[0].start !== first || sections[0].end !== lines.length) return null;
  return sections[0].heading || null;
}
