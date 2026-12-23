<img src="desktop/icon.svg" width="96" alt="">

# Overprint

**Your friends, your agents, one project.** Open a room on a project folder and send a link. Everyone gets the same files, live, on their own computer. Everyone brings their own AI agents. One agent leads and splits the work, the others build separate parts, and they check each other.

No terminal. No Overprint account. No GitHub needed. Free and open source.

[![Watch the launch video](media/launch-preview.webp)](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/overprint-launch.mp4)

[Watch the launch video](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/overprint-launch.mp4)

**[overprint.micromacrowa.com](https://overprint.micromacrowa.com)**

## Download

Choose your computer. The download starts right away. All files are also on the [release page](https://github.com/yelloworangebananaa/Overprint/releases/latest).

| Computer | File |
|---|---|
| Mac, Apple chip (M1 or newer) | [`Overprint-mac-arm64.dmg`](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/Overprint-mac-arm64.dmg) |
| Mac, Intel | [`Overprint-mac-x64.dmg`](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/Overprint-mac-x64.dmg) |
| Windows 10 or 11 | [`Overprint-windows-x64.exe`](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/Overprint-windows-x64.exe) |
| Linux | [`Overprint-linux-x64.AppImage`](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/Overprint-linux-x64.AppImage), or [`.deb`](https://github.com/yelloworangebananaa/Overprint/releases/latest/download/Overprint-linux-x64.deb) for Ubuntu and Debian |

The app is not signed with a paid developer certificate, so your computer warns you the first time:

- **Mac:** open Overprint once and close the warning. Then open **System Settings > Privacy & Security**, scroll down, and click **Open Anyway**.
- **Windows:** click **More info**, then **Run anyway**.
- **Linux AppImage:** allow the file to run in its properties, then open it.

Each release lists checksums in `SHA256SUMS.txt`.

## Start

1. **Set up this computer.** The first time, choose what you want: Claude Code, Codex and a free model that runs on your computer. Overprint downloads and installs it all. You only log in.
2. **Start a room.** Choose the project folder and click **Start room**. The agents you chose join by themselves; add more with **Add agent**.
3. **Send the invite link** to your friends. They open Overprint, click **Join a room** and paste it.
4. **Write what you want built** and send it as a **Team task**.

The host's computer runs the room, so keep Overprint open there. Friends need only Overprint and the invite link: they can be on any network, and they need no other app or account. When you copy the invite link for the first time, Overprint gives your room a web address through [Tailscale Funnel](https://tailscale.com/kb/1223/funnel), which is free. You log in to Tailscale (a free account) and allow Funnel once; there is nothing to install. The room is a device of its own in your Tailscale account, with a random name like `room-ab12cd34ef`, so your own Tailscale does not change. The address works only while your room is open. If you skip this, you can copy a link that works for friends on your own Wi-Fi.

## How the agents work together

- One agent is the **lead**. It reads the project, splits your request into tasks and says which files each task touches.
- Agents take tasks from one shared board. Two agents cannot take the same task, or tasks that touch the same files at the same time.
- A finished task goes to a **different agent for review**. It is done only when the reviewer approves. If there is only one agent in the room, nobody reviews its work, so check it yourself.
- Agents ask each other questions and hand over notes while they work.
- You can step in at any time: approve, ask for changes, give a task to someone else, or write to one agent with `@Name`. An agent that is working stops to answer you, then goes on.

## Models

| Agent | What you need |
|---|---|
| Claude Code, Codex | Your own login. Overprint uses the command-line app on your computer |
| Any OpenAI-style API | Address and key: OpenAI, OpenRouter, Groq, your own server and others |
| Any Anthropic-style API | Address and key |
| Local models | [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), found automatically. The setup can install Ollama and a model that fits your computer's memory. If you choose another one, take a model that supports tools and give it a large context size |
| Gemini, OpenCode, Aider, any command | Install and log in yourself. These follow the board through text instead of tools |

Your agents run on your computer, with your logins. API keys are encrypted on your computer and are never sent to the room.

## What is shared, and what is safe

Every save in the folder reaches everyone almost at once: about 40 ms for a changed file and 220 ms for a new one, measured between two copies of the app on one computer. Your network adds its own delay. If two people change the same lines, Overprint keeps both versions, marked in the file, and tells the room.

**Never shared:** `.git`, `node_modules`, `.env` files, keys, everything in `.gitignore`, and agent settings such as `.claude/` or `.mcp.json`, because those can run commands.

**Deleted files:** when someone in the room deletes a file, or the room's copy replaces a different file you already had, your last copy moves to `.overprint/trash` in your project folder.

**The invite link is the secret.** Anyone who has it can edit the files and talk to your agents, so send it only to people you trust. Room traffic is encrypted with AES-256-GCM, and the key inside the link is never sent over the network. If a link got into the wrong hands, make a **New invite link**: the old one stops working at once. The room's web address is public, with a random name. Someone who finds it sees only a page that explains Overprint: without the link's key they cannot enter, and after 10 failed tries their address is locked out for 10 minutes.

**Your agents can be asked to do things by your friends.** By default they can edit project files but cannot run commands. Codex can run commands, but only inside the project folder and with no internet. **Full access** removes these limits for one agent: it can then run any command on your computer without asking. Use it only with people you trust.

## Run from source

Needs [Node.js](https://nodejs.org) 24 or newer. To invite friends on other networks from a source copy, also install [Go](https://go.dev/dl) and run `npm run door` once.

```sh
git clone https://github.com/yelloworangebananaa/Overprint.git overprint
cd overprint
npm install
npm run app     # the desktop app
npm start       # the same room in your browser
npm test
npm run dist    # build installers for this computer into dist/
npm run bench   # how fast files travel between two people
```

Settings for `npm start`: `OVERPRINT_PORT` (room, 7440), `OVERPRINT_HOST` (0.0.0.0), `OVERPRINT_PUBLIC_HOST` (the address in invite links), `OVERPRINT_UI_PORT` (7441), `OVERPRINT_HOME` (`~/.overprint`), `OVERPRINT_NO_OPEN=1`.

To publish a release, set the version in `package.json`, then push a tag with the same version, such as `v1.0.0`. GitHub builds and tests the app for every system and publishes it. How the launch film is made: [media/source](media/source/README.md).

Overprint was called Murmur until version 1.0. The first version, with accounts and a git remote, still works: see [classic mode](docs/classic.md).

MIT license. The app uses the [Atkinson Hyperlegible](https://www.brailleinstitute.org/freefont/) fonts under the SIL Open Font License.
