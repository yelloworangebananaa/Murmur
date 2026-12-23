Start or join a room with your friends, add your agents, and work on one project folder together.

## New in 1.0

- **Murmur is now called Overprint**, with a new logo. Your rooms and agents are taken over the first time you open it. Saved API keys are not: enter them once more.
- **Everyone in a room must update.** Version 1.0 cannot join a room of version 0.2, or the other way round.
- **Setup without a terminal.** The first start installs what you choose: Claude Code, Codex, a free model for your computer, and Tailscale.
- **Watch agents type**, in the conversation and inside files, with a cursor in their owner's color. This works for Claude Code and API models; Codex shows each message when it is finished.
- **Light and dark**, and a redesigned room.
- **Faster:** a changed file reaches the others in about 40 ms instead of 215 ms, measured between two copies of the app on one computer.
- **Fixed:** the app closed itself when port 7440 was already in use. A shared file that you later add to `.gitignore` is no longer deleted for everyone.
- **Fixed, your files:** a file that is too large to share, or that could not be written on one computer, is no longer deleted or replaced. A renamed folder no longer leaves its old copy behind. When you open a folder inside a Git repository, that repository's `.gitignore` now counts too. If Git cannot say what is private, new files stay on your computer and Overprint tells you.

## Which file?

| Computer | File |
|---|---|
| Mac with Apple silicon (M1 or newer) | `Overprint-mac-arm64.dmg` |
| Mac with an Intel processor | `Overprint-mac-x64.dmg` |
| Windows 10 or 11 | `Overprint-windows-x64.exe` |
| Ubuntu, Debian | `Overprint-linux-x64.deb` |
| Other Linux | `Overprint-linux-x64.AppImage` |

Macs need macOS 13 or newer. The `.zip` files hold the same Mac app without the disk image.

## These builds are not signed

Overprint has no Apple or Microsoft certificate, so your computer cannot tell who made it and warns you the first time you open it. Only continue if you downloaded the file from this page. `SHA256SUMS.txt` has the checksum of every file.

**macOS**

1. Open the `.dmg` and drag Overprint to Applications.
2. Open Overprint. macOS says it could not check the app. Click **Done**, not **Move to Trash**.
3. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
4. Next to the message about Overprint, click **Open Anyway**. The button is there for about an hour after step 2.
5. Click **Open Anyway** again if asked, and enter your login password.

After that, Overprint opens normally. Apple describes these steps in [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac). After an update, macOS can ask for your password again, so that the new version may read the API keys you saved.

**Windows**

1. Run the `.exe`. If your browser holds the download back, choose to keep it.
2. On **Windows protected your PC**, click **More info**, then **Run anyway**.

**Linux**

- `.deb`: `sudo apt install ./Overprint-linux-x64.deb`
- `.AppImage`: allow it to run (`chmod +x`), then open it. **Open in Overprint** links work with the `.deb` only; with the AppImage, paste the invite link in the app. On systems that block user namespaces, such as Ubuntu 24.04, the AppImage runs without Chromium's sandbox, so use the `.deb` there.

## Hosting a room

If your computer asks whether Overprint may use the network, allow it, or friends cannot reach your room. Friends on another network need [Tailscale](https://tailscale.com).
