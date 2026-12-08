# Security

Agent Tycoon runs AI agents that read and change files in a git repository on your machine, so
its boundaries matter. This page says what those boundaries are and how to report a hole in them.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private form:
[Report a vulnerability](https://github.com/Makkov-design/agent-tycoon/security/advisories/new)
(the repository's Security tab). Say what you did, what happened and what you expected; a scenario
is enough, exploit code is not needed. Keep the details there until a fix is released.

Reports are read by the maintainer. This is a small independent project: there is no bounty and
no guaranteed response time, but boundary problems are fixed before anything else.

## Supported versions

Only the latest release gets fixes. The installed app updates itself (Help → Check for updates…).

## What the game does on your machine

- **A local server.** The office is served by a server that listens on `127.0.0.1` by default,
  answers only clients that hold its access token, and rejects foreign `Origin` and non-loopback
  `Host` headers. The desktop app makes a new token on every start.
- **Agents in a worktree.** Each task runs in its own git worktree. A `PreToolUse` hook blocks
  pushing, `reset --hard`, removing worktrees and escalating privileges, and file tools cannot
  write outside the worktree. Git settings that run programs and the files in `.git/hooks` are
  watched and put back after each run.
- **Your Claude sign-in.** By default agents use the Claude Code login on your machine. In
  subscription mode `ANTHROPIC_API_KEY` and the Bedrock, Vertex and Foundry switches are not passed
  to the agents. A pasted API key is kept in `secrets.json` in the data folder, never in saves and
  never sent to the browser.
- **The network.** The game itself contacts GitHub to check for updates. Agents contact
  Anthropic through Claude Code, and the web only when you allow research.
- **Windows.** The installer is not code-signed, and Claude Code's command sandbox is not
  available on Windows; see [SPEC.md](SPEC.md) for the decisions behind both.

The details are in [README.md](README.md#real-agents) and [SPEC.md](SPEC.md).

## Out of scope

What an agent does inside its own worktree with the permissions you gave it (for example, a bad
commit on its task branch) is the agent's work, not a vulnerability. Getting out of the worktree,
pushing without the setting, reading the token or the API key from the page, or reaching the
server from another origin are.
