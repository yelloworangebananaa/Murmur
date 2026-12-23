Start or join a room with your friends, add your agents, and work on one project folder together.

## New in 1.1

- **Friends join from anywhere with only the link.** Click **Copy invite link** in your room and send it. Your friends need no Tailscale and no account. The first time, Overprint sets up a free web address for your room through Tailscale: log in and allow it when it asks. There is nothing to install, and if you already use Tailscale, it does not change.
- **New invite link.** Sent a link to the wrong person? Make a new one, and the old one stops working at once.
- **Agents answer you while they work.** When you @mention a busy agent, it stops, answers you, and then goes on with its work. A new team task also gets through to a busy lead. The host needs version 1.1 for this.
- **A lost connection is noticed.** When a computer sleeps or loses its network, everyone sees it within a minute, and it comes back by itself.
- **Setup keeps going** when you close it or the window reloads, and you can retry or skip each step.
- **Fixed, your rooms:** the link to a room you left could still open it while you hosted another one. Now only the room you have open lets people in.
- **Fixed, your files:** a script stays executable after a friend edits it.
- **Fixed:** a very short API key damaged the text that agents wrote.

Version 1.1 and 1.0 can be in the same room. Version 0.2 cannot join either of them.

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

If your computer asks whether Overprint may use the network, allow it, or friends on your Wi-Fi cannot reach your room. Your room's web address is public and has a random name, and only people with your invite link can enter.
