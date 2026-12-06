# Maister for opencode

Structured, standards-aware SDLC workflows as opencode skills, commands and agent definitions.
This directory is the opencode variant; everything in it is generated from the Claude Code
plugin, so the hosts stay one codebase with their own vocabularies.

## Install

On the stable channel:

```bash
opencode plugin add 'github:SkillPanel/maister#dist/stable::path:opencode'
```

Or on the beta channel:

```bash
opencode plugin add 'github:SkillPanel/maister#dist/beta::path:opencode'
```

Install one channel only. A plugin installed from a branch updates itself when opencode checks
for plugin updates; then start a new session.

To run a local checkout, build it with `make build`; the tree is `dist/opencode`.

## Requirements

- opencode 2.4.4 or newer
- Node.js 20 or newer: every workflow runs on the workflow engine, which needs it

## Run a workflow

A plugin command is typed `/maister:<name>`, with the task after it:

```
/maister:init
/maister:work Add a multiply(a, b) function
/maister:reviews-code-risk
```

The plugin root, which skills name as `<plugin root>`, is the directory holding
`package.json`. No variable needs to be set: the scripts find the plugin from their own
location.

## No 2.x line

There is no 2.x build for opencode. A task started under 2.x resumes under Claude Code or
GitHub Copilot CLI on their 2.x lines, or starts over here.

## Where the documentation lives

The workflow reference, the command reference and the extension guide ship with the source
repository at `SkillPanel/maister`, under `docs/`.
