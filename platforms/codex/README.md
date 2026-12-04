# Maister for Codex

Structured, standards-aware SDLC workflows as Codex skills and agent definitions.
This directory is the Codex variant; everything in it is generated from the Claude Code
plugin, so the hosts stay one codebase with their own vocabularies.

## Install

On the stable channel:

```bash
codex plugin marketplace add SkillPanel/maister --ref dist/stable
codex plugin add maister@maister-plugins
```

Or on the beta channel:

```bash
codex plugin marketplace add SkillPanel/maister --ref dist/beta
codex plugin add maister@maister-plugins-beta
```

Install one channel only. To update, run `codex plugin marketplace upgrade`, then start a new
session.

To run a local checkout, build it with `make build`; the tree is `dist/codex`.

## Requirements

- Codex CLI 0.173 or newer
- Node.js 20 or newer: every workflow runs on the workflow engine, which needs it

## Run a workflow

A plugin skill is typed `$maister:<name>`, with the task after it:

```
$maister:init
$maister:work Add a multiply(a, b) function
$maister:reviews-code-risk
```

Codex has no plugin slash commands: what Claude Code offers as a slash command is a skill
here. Six skills are internal to the workflows (the workflow engine, the orchestrator
framework, the codebase analyzer, the docs manager, the implementation plan executor and the
implementation verifier); each says so in its description, and a person never starts one.

The plugin root, which skills name as `<plugin root>`, is the directory holding
`.codex-plugin/plugin.json`, two levels above a skill's `SKILL.md`. No variable needs to be
set: the scripts find the plugin from their own location.

## No 2.x line

There is no 2.x build for Codex. A task started under 2.x resumes under Claude Code or
GitHub Copilot CLI on their 2.x lines, or starts over here.

## Where the documentation lives

The workflow reference, the command reference and the extension guide ship with the source
repository at `SkillPanel/maister`, under `docs/`.
