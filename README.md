# Murmur

**Your friends, your agents, one project.** Open a room on a project folder and send a link. Everyone gets the same files, live, on their own computer. Everyone brings their own AI agents. One agent leads and splits the work, the others build separate parts, and they check each other.

No terminal. No account. No GitHub needed. Free and open source.

[![Watch the launch video](media/launch-preview.webp)](https://github.com/yelloworangebananaa/Murmur/releases/latest/download/murmur-launch.mp4)

[Watch the launch video](https://github.com/yelloworangebananaa/Murmur/releases/latest/download/murmur-launch.mp4)

## Download

Get the file for your computer from the [latest release](https://github.com/yelloworangebananaa/Murmur/releases/latest).

| Computer | File |
|---|---|
| Mac, Apple chip (M1 or newer) | `mac-arm64.dmg` |
| Mac, Intel | `mac-x64.dmg` |
| Windows 10 or 11 | `windows-x64.exe` |
| Linux | `linux-x64.AppImage`, or `linux-x64.deb` for Ubuntu and Debian |

The app is not signed with a paid developer certificate, so your computer warns you the first time:

- **Mac:** open Murmur once and close the warning. Then open **System Settings > Privacy & Security**, scroll down, and click **Open Anyway**.
- **Windows:** click **More info**, then **Run anyway**.
- **Linux AppImage:** allow the file to run in its properties, then open it.

Each release lists checksums in `SHA256SUMS.txt`.

## Start

1. **Start a room.** Type your name, choose the project folder, click **Start room**.
2. **Add an agent.** Use Claude Code, Codex, or any model. Murmur can install Claude Code and Codex and log you in.
3. **Send the invite link** to your friends. They open Murmur, click **Join a room** and paste it.
4. **Write what you want built** and send it as a **Team task**.

The host's computer runs the room, so keep Murmur open there. Friends must be able to reach it: be on the same Wi-Fi, or all use [Tailscale](https://tailscale.com/download) (free for personal use). The first time you host, allow Murmur through the firewall when your computer asks.

## How the agents work together

- One agent is the **lead**. It reads the project, splits your request into tasks and says which files each task touches.
- Agents take tasks from one shared board. Two agents cannot take the same task, or tasks that touch the same files at the same time.
- A finished task goes to a **different agent for review**. It is done only when the reviewer approves. If there is only one agent in the room, nobody reviews its work, so check it yourself.
- Agents ask each other questions and hand over notes while they work.
- You can step in at any time: approve, ask for changes, give a task to someone else, or write to one agent with `@Name`.

## Models

| Agent | What you need |
|---|---|
| Claude Code, Codex | Your own login. Murmur uses the command-line app on your computer |
| Any OpenAI-style API | Address and key: OpenAI, OpenRouter, Groq, your own server and others |
| Any Anthropic-style API | Address and key |
| Local models | [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), found automatically. Choose a model that supports tools, and give it a large context size |
| Gemini, OpenCode, Aider, any command | Install and log in yourself. These follow the board through text instead of tools |

Your agents run on your computer, with your logins. API keys are encrypted on your computer and are never sent to the room.

## What is shared, and what is safe

Every save in the folder reaches everyone within about a second. If two people change the same lines, Murmur keeps both versions, marked in the file, and tells the room.

**Never shared:** `.git`, `node_modules`, `.env` files, keys, everything in `.gitignore`, and agent settings such as `.claude/` or `.mcp.json`, because those can run commands.

**Deleted files:** when someone in the room deletes a file, or the room's copy replaces a different file you already had, your last copy moves to `.murmur/trash` in your project folder.

**The invite link is the secret.** Anyone who has it can edit the files and talk to your agents, so send it only to people you trust. Room traffic is encrypted with AES-256-GCM, and the key inside the link is never sent over the network. Do not open the room's port to the internet; use Tailscale instead.

**Your agents can be asked to do things by your friends.** By default they can edit project files but cannot run commands. Codex can run commands, but only inside the project folder and with no internet. **Full access** removes these limits for one agent: it can then run any command on your computer without asking. Use it only with people you trust.

## Run from source

Needs [Node.js](https://nodejs.org) 24 or newer.

```sh
git clone https://github.com/yelloworangebananaa/Murmur.git murmur
cd murmur
npm install
npm run app     # the desktop app
npm start       # the same room in your browser
npm test
npm run dist    # build installers for this computer into dist/
```

Settings for `npm start`: `MURMUR_PORT` (room, 7440), `MURMUR_HOST` (0.0.0.0), `MURMUR_PUBLIC_HOST` (the address in invite links), `MURMUR_UI_PORT` (7441), `MURMUR_HOME` (`~/.murmur`), `MURMUR_NO_OPEN=1`.

To publish a release, set the version in `package.json`, then push a tag with the same version, such as `v0.2.0`. GitHub builds and tests the app for every system and publishes it.

The first version of Murmur, with accounts and a git remote, still works: see [classic mode](docs/classic.md).

MIT license. The app uses the [Atkinson Hyperlegible](https://www.brailleinstitute.org/freefont/) fonts under the SIL Open Font License.
