# Maister for the Antigravity CLI

Structured, standards-aware SDLC workflows as Antigravity CLI skills and agents.
This directory is the Antigravity CLI variant; everything in it is generated from the Claude
Code plugin, so the hosts stay one codebase with their own vocabularies.

## Install

On the stable channel:

```bash
agy plugin install https://github.com/SkillPanel/maister/tree/dist/stable/agy
```

Or on the beta channel:

```bash
agy plugin install https://github.com/SkillPanel/maister/tree/dist/beta/agy
```

The CLI copies the plugin to `~/.gemini/config/plugins/maister`. Both channels install under
the name `maister`, so installing one replaces the other: install one channel only.

To update, run the same install line again, then start a new session. To remove the plugin,
run `agy plugin uninstall maister`.

To run a local checkout, build it with `make build`; the tree is `dist/agy`, and
`agy plugin install dist/agy` installs it.

## Requirements

- Antigravity CLI 1.5.25 or newer
- Node.js 20 or newer: every workflow runs on the workflow engine, which needs it

## Run a workflow

A plugin skill is typed `/maister:<name>`, with the task after it:

```
/maister:init
/maister:work Add a multiply(a, b) function
/maister:reviews-code-risk
```

What Claude Code offers as a slash command is a skill here. Six skills are internal to the
workflows (the workflow engine, the orchestrator framework, the codebase analyzer, the docs
manager, the implementation plan executor and the implementation verifier); each says so in
its description, and a person never starts one.

The plugin root, which skills name as `<plugin root>`, is the directory holding `plugin.json`
at its root, `~/.gemini/config/plugins/maister` for an installed plugin. No variable needs to
be set: the scripts find the plugin from their own location.

## No 2.x line

There is no 2.x build for the Antigravity CLI. A task started under 2.x resumes under Claude
Code or GitHub Copilot CLI on their 2.x lines, or starts over here.

## Where the documentation lives

The workflow reference, the command reference and the extension guide ship with the source
repository at `SkillPanel/maister`, under `docs/`.
