# Visual companion

The companion is the studio's local server: a small read-only server over one mockups folder. A turn
starts it for its look or its pictures; a person starts it with `$maister:mockup-studio --view`, to open the folder's shell at an address that
updates as turns publish. It renders nothing and takes no input: every page, picture, manifest and
the shell itself was already written by `finish`, `capture` or the `shell` verb. A person reviews a
version in the shell, which the gallery page of a published version hands over to. Nothing waits on
the server.

---

## When a turn needs it

In step 5 or step 7 of the turn, and only when all of these hold:

- the format is `html`;
- the session has a browser tool (`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/orchestrator-framework/references/browser-tools.md § Which tool'` says how to tell);
- that tool cannot open the pages by `file://` path.

Otherwise the turn opens the pages by path, or, with no browser tool, skips the look pass with its
note. A server that cannot start never fails the turn: skip the look pass and say why in the notes.

---

## Starting and stopping

Both verbs take the folder that holds `versions/` — `<task_path>/<output_subdir>` — as `--root`:

- `node <plugin root>/skills/mockup-studio/server/index.mjs start --root=<folder>` prints
  `{ok, port, url, root, reused}` once the server listens, `reused` being `true` when a server
  already running for that folder was used and nothing started;
- `node <plugin root>/skills/mockup-studio/server/index.mjs stop --root=<folder>` ends it and prints
  whether it stopped one. With nothing running, it stops nothing, which is not an error.

A turn stops the server only when its own `start` answered `reused: false`: a server that answered
`reused: true` belongs to a person (`--view`) or to another turn, and the turn leaves it running.

The server binds `127.0.0.1` only, on the first free port of 3847–3850, records itself in
`<folder>/.companion.pid`, and exits by itself after fifteen minutes without a request. Every request
counts as activity, the interval request included, so an open shell keeps the server running until
its tab is closed or `--view --stop` is run. A turn that ends early — a refusal, a failed step —
still runs `stop` before it returns when it started the server: the server is the studio's case of
the rule every started process follows
(`<plugin root>/skills/orchestrator-framework/references/started-processes.md`).

**Open a version by its path** during a turn: `<url>/versions/vNNN/index.html` and
`<url>/versions/vNNN/<slug>.html`, and a picture at `<url>/versions/vNNN/` followed by the plan
line's `served`. Never the server's own address for a preview: it serves the shell with the previous
latest, while this version is only a preview.

**Its own address.** When the folder holds an `index.html`, the local server answers its own address
with that file, the shell, so the shell's relative addresses resolve from there. Only a folder with no
shell is redirected by the latest version's format, read from the index entry and else from that
version's manifest, an unknown or unreadable one counting as html: to `versions/<latest>/ascii-mockups.md`
for an ascii latest, to `versions/<latest>/scope.md` when it has no `index.html` (a written latest
made without Node), and otherwise to `versions/<latest>/index.html`; with no version published it
answers 404.

**The interval answer.** A shell opened over HTTP asks `live/<version>` under the server's address,
or `live` alone when no version is in view, and is answered `{folder, latest, version, captures}`: a
token that stands for the folder served (never its path), the index's `latest`, the version named
and the names of the picture files in its `captures` folder, names only, never contents. A shell
keeps the first answer's `folder` and stops asking when a later answer names another, so a server
for another folder that takes the same port changes nothing on an open page. A name that is not a version id, a directory the root does not hold, a
link leading outside it or a further path part gets 404. A shell opened from a plain file asks
nothing.

What it serves: `GET` and `HEAD` only; `/status` reports `{status, root, port, pid}`; any other
path is a file under the folder, and `live` is the interval answer. A path that leaves the folder, holds a dot segment or names a
dot-file gets 404, another method 405, and a request whose `Host` is not its own loopback address
403 — so `.turn.json` and the scripts' other dot-files are never served, and a page on another site
cannot read the folder through the browser.

---

## The browser calls of the studio

A turn that uses a `shell_browser` makes each call as its own plain command: one command per call,
with no `&&`, no pipe and no environment variable in it, so the session's permissions read it as
what it is. The studio departs from `browser-tools.md` here, and only here.

- Inside a run, make the folder for the tool's output with
  `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs scratch-dir --for=browser --state=<state file>`;
  outside one, leave `--state` out.
- Write `browser-config.json` in that folder with the file tool, holding `{"outputDir": "<that folder>"}`,
  with the folder's path written in forward slashes, as JSON needs, and give every `open` the flag
  `--config=<that file>`, so the tool's own output lands there and not in the project.
- Before deciding there is no browser, make one real call: the first `open`. Only a call the session
  refused outright (its permissions declined it) is a refusal, and the check is then run with
  `--browser-refused`. A call that ran and failed (a page that did not load, a tool that exited
  with an error) is not a refusal: take the picture again or leave it `missing`.

---

## A viewer left behind

`start` reads the pid file first. When it names a live server that reports the **same root**, that
server is reused, its port printed and `reused` answered `true`; nothing new starts. Any other pid
file — a dead process, a server of another folder, an unreadable file — is replaced. Two turns on
two folders never share a server, and a different `output_subdir` is a different folder.

Refusals — `root-missing`, `ports-busy` and `folder-unwritable` — and what to do about each are in
`turn-contract.md` § *Refusals*. All three mean the same for the turn: open the pages by path if the tool can,
else skip the look pass with a note.
