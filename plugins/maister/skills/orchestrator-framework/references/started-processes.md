# Processes a step starts

A step sometimes needs something that keeps running after the command that started it returns:
the project's dev server to probe a route, a scratch HTTP server for a page, a watcher, a
container the tests need. This file is the one place that says how such a process is started and
stopped; every agent that may start one points here. A command that ends by itself — a test run,
a build, a script — is not its subject.

## Start it so it can be stopped

Start one only when a command that ends by itself cannot answer the question, and never a second
copy of something already running: an application your prompt gives an address for is running,
and it is not yours.

**Record it before its first use.** One file for each process, in the scratch folder — where the
`scratch:` line of your prompt says, or else the directory
`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs scratch-dir --for=processes`
makes — named for what the process runs, holding its pid, its port when it listens on one, and
the command that started it. Where no pid can be had — a tool that forks a daemon of its own, a
compose project — the record holds the command that stops it instead.

Bind the loopback address, on a port nothing holds. A busy port is somebody's: take another.

## Stop it before you return

Every process you recorded is stopped before your final message, whatever the outcome: a check
that failed, an error, a refusal, a budget that ran out. The stop comes before the result is
written, so no early return skips it.

- **By its record:** the recorded pid (`kill <pid>`; on Windows `taskkill /PID <pid> /T`), the
  recorded stop command, or the host's own stop for a background command it started for you.
- **Never by name or by port:** `pkill`, `killall` or "whatever listens on that port" ends
  whichever process matches, and that may be the person's own server.
- **Then confirm it:** the pid is gone, the port no longer answers. Say so in the record, which
  stays where it is.

What a command of yours left behind is yours too: a server or a container a test command
started, the children of a command you ended on a timeout. Stop it by that command's own pid or
by the project's own stop command, and name it like any other when you could not.

The destructive-command guard does not judge a stop, so `kill`, `taskkill` and a tool's own `stop`
pass it for every agent. It still refuses `rm -rf`: a stop is a command of its own, never chained
with a removal.

## Never one you did not start

A process you neither recorded nor can trace to a command of yours is not yours: the person's dev
server, another agent's or a sibling's process, the application your prompt gave an address for,
a browser the person's own tool runs. Never stop, restart or reconfigure it, even when it holds
the port you wanted.

An agent that dispatches other agents stops none of their processes. It carries what they name
into its own report.

## What the result says

Name each process you started and could not stop, or could not confirm stopped: what it runs, its
pid, its port and the record's path. It goes in `warnings` where your result has that field, else
in one line of your final message, and in the report you write. With nothing left running, say
nothing.

## The browser and the mockup viewer

Two cases have rules of their own, each a case of this one. The browser a browser step opens is
closed as `browser-tools.md` beside this file says (*Which tool*). The mockup studio's viewer has
its own `start` and `stop`, in
`<plugin root>/skills/mockup-studio/references/visual-companion.md`.
A server a person started is not the turn's: `start` answers `reused: true` for it and the turn
leaves it running, stopping only a server whose own `start` answered `reused: false`. For
the same reason an open shell asks at an interval and each request counts as activity: a server
with a shell open in a tab keeps running until the tab is closed or the person stops it.
