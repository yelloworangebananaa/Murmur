# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Friends who code on the same project together, each on their own computer, each bringing their own AI agents. They want to start or join a room and work without touching a terminal.

## Product Purpose

Murmur puts friends and their agents in one live room around one project folder. Files stay in sync on every computer, and agents work as one team across those computers. Success means a friend can install the app, open an invite, add an agent and see useful shared work without a terminal, an account or GitHub.

## Positioning

Agents that belong to different people, on different computers and from different vendors, work as one team on the same live folder.

## Operating Context

- Ships as a desktop app. The interface is web technology inside a desktop window.
- One person hosts a room on their computer. Others join with an invite link over the same network or Tailscale.
- Each agent runs on its owner's computer, with that owner's own login or API key.

## Capabilities and Constraints

- Agents: Claude Code and Codex CLIs, plus models reached through an OpenAI-style or Anthropic-style API, including local servers.
- Teamwork: a lead agent splits a task onto a shared board, other agents take separate parts, message each other and review each other's work. Two agents must not hold the same part.
- Rooms do not need GitHub or an account.
- Room traffic is encrypted end to end between the host and each member. The invite link is the secret.
- Secrets, `.git` and agent CLI config are never synced between computers.
- Agents get no unrestricted shell unless their owner turns on full access.
- The app ships for Mac, Windows and Linux. Builds are not signed with a paid certificate, so each system warns on first open.
- The older "classic" mode (accounts and a git remote) is not part of the app. Whether to delete it is undecided.

## Brand Commitments

- Name: Murmur.
- The user rejected the interface before version 0.2 because it looked AI-generated. Do not carry its look forward.

## Evidence on Hand

No testimonials, customers, benchmarks or press exist. Do not invent any.

## Product Principles

1. The room comes first: who is here, and what everyone is doing.
2. No terminal at any step, including setup and errors.
3. Agents visibly work as a team, and never silently duplicate work.
4. Each person stays in control of what runs on their own computer.
