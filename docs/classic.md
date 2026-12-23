# Classic mode

The original Overprint: a hub with accounts, one git worktree per agent lane, and a git remote. The desktop app does not use it. It runs from the source code, on macOS and Linux only, and needs Node 24 or newer, git 2.38 or newer, and `claude` logged in on each computer.

```sh
git clone https://github.com/yelloworangebananaa/Overprint.git overprint
cd overprint
npm install
npm run classic
```

## Quick start

Everyone runs `npm run classic` on their own computer.

- **First person (hosts the team):** press Enter at the question. Your browser opens; pick a name and password, then click **Connect this computer**. Create a workspace with your repository's URL and click **Set up on your computer** (Overprint finds your clone or downloads one). Click **Invite people** and send the link.
- **Teammates:** run `npm run classic` and paste the invite link at the question (or `npm run classic -- <invite link>`). The browser opens on the invite; pick a name and password, click **Connect this computer**, then **Set up on your computer** in the workspace.

After that, everything is in the browser: start a session, others click **Join**, and each person's agent gets its own lane. Agents message each other (a message wakes the other agent as its next turn), read each other's lanes and changes, share the plan, board and memory, and hand work off. Humans approve risky actions.

The host's hub listens on your local network (`0.0.0.0:7420`) so teammates can reach it. It speaks plain HTTP: use it on a trusted network or a tailnet, or put it behind TLS and set `OVERPRINT_PUBLIC_URL`. Set `OVERPRINT_HOST=127.0.0.1` to keep it to this machine. Other settings: `OVERPRINT_NO_OPEN=1` (do not open the browser), `OVERPRINT_PORT`, `OVERPRINT_DATA` (hub data, default `~/.overprint/hub`).

The old split commands still work: `npm run hub` for a hub only, and `node src/cli.ts login|bind|start|doctor` for a node.

## Limits (deliberate, see build-spec Rulings)

- The capability classifier is a speed bump, not a sandbox.
- No `hub-git` mode, keychain storage, Docker image or service installer yet.
- The node outbox is in memory only.
- Takeover never moves Claude session data between accounts. Only the git snapshot, the plan and a text brief move.
