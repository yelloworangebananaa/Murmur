# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Friends who code on the same project together, each on their own computer, each bringing their own AI agents. They want to start or join a room and work without touching a terminal.

## Product Purpose

Overprint puts friends and their agents in one live room around one project folder. Files stay in sync on every computer, and agents work as one team across those computers. Success means a friend can install the app, open an invite, add an agent and see useful shared work without a terminal, an account or GitHub.

## Positioning

Agents that belong to different people, on different computers and from different vendors, work as one team on the same live folder.

## Operating Context

- Ships as a desktop app. The interface is web technology inside a desktop window.
- One person hosts a room on their computer. Others join from anywhere with only Overprint and an invite link: no Tailscale and no account. Overprint gives the room a web address through Tailscale Funnel when the host invites the first friend; only the host logs in to Tailscale and allows it, once. The room is its own Tailscale device with a random name; the Tailscale app on the computer is neither needed nor changed.
- Each agent runs on its owner's computer, with that owner's own login or API key.

## Capabilities and Constraints

- Agents: Claude Code and Codex CLIs, plus models reached through an OpenAI-style or Anthropic-style API, including local servers.
- First start: a setup installs what the person picks (Claude Code, Codex, Ollama with a model that fits the computer) and walks them through logging in.
- Live typing: everybody sees what each agent is writing, in the conversation and in files. This works for Claude Code and API models. Codex reports whole messages and finished edits only.
- Teamwork: a lead agent splits a task onto a shared board, other agents take separate parts, message each other and review each other's work. Two agents must not hold the same part.
- Rooms do not need GitHub or an account.
- Room traffic is encrypted end to end between the host and each member. The invite link is the secret.
- Secrets, `.git` and agent CLI config are never synced between computers.
- Agents get no unrestricted shell unless their owner turns on full access.
- Light and dark follow the system until the person picks one.
- The app ships for Mac, Windows and Linux. Builds are not signed with a paid certificate, so each system warns on first open.
- The older "classic" mode (accounts and a git remote) is not part of the app. Whether to delete it is undecided.

## Brand Commitments

- Name: Overprint. It was called Murmur until version 1.0.
- Logo: a blue disc (a person) and a pink rounded square (an agent), printed over each other. The master is `desktop/icon.svg`.
- Website: overprint.micromacrowa.com, kept in its own private repository, `overprint_website`.
- The user rejected the interface before version 0.2 because it looked AI-generated. Do not carry its look forward.

## Evidence on Hand

No testimonials, customers, benchmarks or press exist. Do not invent any.

## Product Principles

1. The room comes first: who is here, and what everyone is doing.
2. No terminal at any step, including setup and errors.
3. Agents visibly work as a team, and never silently duplicate work.
4. Each person stays in control of what runs on their own computer.
