# Capybara Pet

A pixel capybara that lives on your desktop (macOS and Windows). He watches your cursor, reacts when you type and scroll, holds a phone and sweats while your AI agent works, gets dizzy when you shake him, and dozes off when you leave him alone.

Built with Electron. The art is a 30×36 pixel grid stored as text in `src/sprite.js`, so there are no image assets to maintain.

<p align="center">
  <img src="docs/screenshots/idle.png" width="160" alt="Idle">
  <img src="docs/screenshots/typing-hop.png" width="160" alt="Typing on the two-button pad">
  <img src="docs/screenshots/busy-agent.png" width="160" alt="Busy on his phone while an agent works">
  <img src="docs/screenshots/dizzy.png" width="160" alt="Dizzy with spiral eyes">
  <img src="docs/screenshots/sleep.png" width="160" alt="Asleep">
</p>

<p align="center"><img src="docs/screenshots/on-desktop-busy.png" width="220" alt="On a real desktop, busy while an agent works"><br><sub>On a real desktop while an agent is working</sub></p>

**Free and open source.** Website and downloads: https://capybarapet.app/

Version 2 adds the **island** (at the MacBook notch, or a thin line on Windows) with your agents and their permission requests, what's playing, a chat with your own AI key, and **friends**: capybaras that wave, bring snacks and visit each other, with end-to-end encrypted messages.

## Run it

```bash
npm install
npm start
```

Needs Node 18+. A tray icon appears (menu bar on macOS, system tray on Windows). Left-click it for settings, right-click the capybara for the menu.

## Build an installer

```bash
npm run dist     # .dmg on macOS, .exe installer on Windows
```

Build each platform on its own OS. Unsigned builds trigger Gatekeeper / SmartScreen warnings. Signing needs your own developer certificates.

## What it does

### Cursor

| | Reaction | How to trigger it |
|---|---|---|
| <img src="docs/screenshots/look-up-left.png" width="96"> | **Eye follow** | Move the mouse. The eye tracks it, with a white glint whenever it's open |
| <img src="docs/screenshots/facing-left.png" width="96"> | **Faces the cursor** | Move the cursor to either side of him and he turns to face it |
| <img src="docs/screenshots/hunt.png" width="96"> | **Mouse hunt** | Flick the mouse fast; he crouches and wiggles |
| <img src="docs/screenshots/purr.png" width="96"> | **Purring pets** | Stroke the mouse back and forth over his head: ω smile, blush, hearts |
| <img src="docs/screenshots/happy-hop.png" width="96"> | **Poke** | Click him for a squeak and a hop. Click while a reminder is showing to dismiss it |

### Dragging

| | Reaction | How to trigger it |
|---|---|---|
| <img src="docs/screenshots/big-stretch.png" width="96"> | **Mochi drag** | Click and drag. He stretches from where you grabbed him, leans behind the drag direction like jelly, and wobbles when you let go |
| <img src="docs/screenshots/dizzy.png" width="96"> | **Dizzy** | Shake him side to side for 1 second while dragging. Spiral eyes, swaying, stars circling his head for 3 seconds |

### Keyboard and scrolling

These need the input permission (see [Permissions](#permissions)).

| | Reaction | How to trigger it |
|---|---|---|
| <img src="docs/screenshots/typing-hop.png" width="96"> | **Typing** | A little red/blue two-button pad slides into his lap; his paws press the keys in turn with each keypress. It goes away 2 seconds after you stop |
| <img src="docs/screenshots/overheat.png" width="96"> | **Overheat** | Type very fast; he turns red, sweats and steams |
| <img src="docs/screenshots/scroll.png" width="96"> | **Toilet roll** | Scroll; a toilet roll unspools its sheet along the floor (direction follows the scroll) |

### Music and videos

| | Reaction | Trigger |
|---|---|---|
| <img src="docs/screenshots/headphones.png" width="96"> | **Headset on** | Any app plays sound (music, YouTube, Reels, TikTok…) for ~4 seconds: he puts on a gaming headset with a boom mic, closes his eyes, bobs to the beat and music notes float up. It comes off ~6 seconds after the sound stops |

How it knows: macOS reports which apps are sending audio to the speakers (`pmset -g assertions`); on Windows the app reads the Core Audio session list of your output device through a hidden PowerShell helper and only counts sessions that are actually above silence. No permission is needed, nothing is recorded, and his own squeaks don't count. It can't tell music from other sound, so a video call puts the headset on too.

### AI agents

| | Reaction | How to trigger it |
|---|---|---|
| <img src="docs/screenshots/busy-agent.png" width="96"> | **Busy** | An agent starts working → he stares nervously at his phone (loading dots on screen), brow furrowed, sweating, with a thinking cloud |
| <img src="docs/screenshots/happy-hop.png" width="96"> | **Done** | The agent finishes → happy hop, blush, sparkles and a squeak |

See [AI agent reactions](#ai-agent-reactions-claude-code-and-others) for wiring it up.

### Idle

| | Reaction | How to trigger it |
|---|---|---|
| <img src="docs/screenshots/drowsy.png" width="96"> | **Drowsy** | 1 minute of no activity: heavy eyelids, nodding off |
| <img src="docs/screenshots/yawn.png" width="96"> | **Yawning** | While drowsy he yawns every 7–12 seconds, and now and then once asleep |
| <img src="docs/screenshots/sleep.png" width="96"> | **Asleep** | 2 minutes of no activity: eyes closed, slow breathing, Zzz floating up |

### Reminders and timers

| | Feature | How to use it |
|---|---|---|
| <img src="docs/screenshots/stretch.png" width="96"> | **Stretch & water reminders** | Settings → Reminders. He grows and yawns, or squeaks with a speech bubble |
| | **Pomodoro** | Settings or tray menu; a pixel timer floats beside him |
| | **Timed messages, pinned note, your name** | Settings → Reminders |
| | **Peek mode** | Tray menu or Settings; he tucks below the screen edge and pops up for reminders |

### Looks

Fur colour, cheek colour, markings (classic patches, plain, freckles) and size are in Settings.

<p>
  <img src="docs/screenshots/idle.png" width="120" alt="Classic">
  <img src="docs/screenshots/plain-markings.png" width="120" alt="Plain">
  <img src="docs/screenshots/freckles.png" width="120" alt="Freckles">
  <img src="docs/screenshots/dark-fur.png" width="120" alt="Dark fur">
</p>

Every pose at once:

![All poses](docs/screenshots/all-poses.png)

## Permissions

- **macOS**: typing and scroll reactions need *Accessibility* under System Settings → Privacy & Security. Switch on the app (or `Electron` when running with `npm start`); it starts reacting within a couple of seconds, no restart needed. The menu shows **Enable typing reactions…** until it's granted. After installing a new unsigned build, macOS may keep a stale entry: remove it with **–** and add the app again.
- **Windows**: no prompts. Some antivirus tools flag global input hooks; allow-list the app if needed.
- Without these permissions the capybara still works, just without typing and scroll reactions.
- **Headset (sound playing)**: needs no permission on either system.

**Privacy**: the app only learns *that* a key was pressed, never *which* key. There is no telemetry. Settings are stored in your user data folder as `settings.json`. It goes online only to look for updates, for friends (off until you turn it on: the server knows your name, your capybara's look and who your friends are, never what you write), for what's playing (covers and video titles), and for Ask and plan limits if you set them up.

## AI agent reactions (Claude Code and others)

The app listens on `127.0.0.1:47831` (this machine only). Call:

- `/event/thinking`: busy on the phone until the next event
- `/event/done`: happy hop
- `/event/idle`: back to normal

Try it by hand:

```bash
curl http://127.0.0.1:47831/event/thinking
```

```bash
curl http://127.0.0.1:47831/event/done
```

For Claude Code, right-click the capybara (or open the tray menu) and choose **Connect Claude Code**. It merges these hooks into `~/.claude/settings.json` (backup saved as `settings.json.capybara-backup`), leaving your other settings alone. To do it by hand, add:

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "curl -s -m 1 http://127.0.0.1:47831/event/thinking >/dev/null 2>&1 || true" }] }],
    "PreToolUse": [{ "hooks": [{ "type": "command", "command": "curl -s -m 1 http://127.0.0.1:47831/event/thinking >/dev/null 2>&1 || true" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "curl -s -m 1 http://127.0.0.1:47831/event/done >/dev/null 2>&1 || true" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "curl -s -m 1 http://127.0.0.1:47831/event/done >/dev/null 2>&1 || true" }] }]
  }
}
```

Any tool that can run a shell command or HTTP request on start/finish can do the same. `PreToolUse` keeps him busy through long runs, `Notification` makes him hop when Claude needs your input, and busy mode clears itself after 3 minutes without any agent activity (for example if you interrupt Claude). Typing always takes priority: he swaps the phone for his key pad while you type.

## Project layout

```
main.js            windows, tray, global input, reminders, agent server
pages.js           serves the app's own pages (capy://app/)
preload.js         safe bridge to the pages
src/sprite.js      the capybara: pixel art grid, eyes, mouths, accessories, props
src/renderer.js    how he behaves on the desktop
island.js, src/island.*    the island's window, and everything in it
agents.js          Claude Code sessions, permission requests, questions
friends.js, ratchet.js     friends: identity, chats, encryption
relay/             the friends server (a Cloudflare Worker)
nowplaying.js, media.js    what's playing, and whether there's sound
ask.js, usage.js   the Ask tab, and Claude Code usage
updater.js         finds, checks and installs new versions
test/              run them all with: npm test
tools/             previews, recordings, release scripts, the two small Mac helpers' source
```

## Customising

- **Change the art**: edit the `ART` grid at the top of `src/sprite.js`. One character per cell: `K` outline, `B` fur, `D` dark fur, `O` orange, `L` leaf, `P` cheek, `.` empty. The art faces right; `flip` mirrors it. The eye is a separate layer (`EYES`, `GLINT`, `spiralCells`), so leave the eye area as `B` and adjust those if you move it. Mouths (`MOUTHS`) sit under the nose at column 23.
- **New pose**: add fields to `defaultPose()`, draw them in `drawCat()`, then set them from the right state in `frame()` in `renderer.js`.
- **New markings**: extend `artFor()` and add an `<option>` in `settings.html`.
- **Tuning**: idle timings (60 s drowsy, 120 s asleep), dizzy (1 s shake → 3 s dizzy) and the drag spring all live in `frame()` in `src/renderer.js`.
- **See all poses without launching**: `npm i --no-save canvas && npm run preview` writes `preview.png` and refreshes `docs/screenshots/`.
- **Headless sanity check** (Linux): `xvfb-run -a npx electron tools/smoke-test.js --no-sandbox` drives the real app with fake events and saves screenshots to `tools/shots/`.

- **Record clips of every reaction**: `npx electron tools/record.js` renders the real pet offscreen with scripted events and writes MP4s to `tools/recordings/` (needs ffmpeg).

## Releasing

Installers are attached to the release here and copied to [capybara-pet-releases](https://github.com/actuallyADITYYA/capybara-pet-releases), where every installed copy looks for updates and the website's download buttons point:

```bash
npm run release            # 1.1.0 → 1.1.1; use `npm run release -- minor` for 1.2.0
```

That bumps the version, pushes the tag, waits for GitHub Actions to build the `.dmg` (Apple Silicon + Intel) and `.exe`, and publishes them.

## Known limits

- The drag stretch is capped by the pet's 96 px window, so he never gets clipped.
- An agent event sent in the first second or two after launch, before the window has loaded, is dropped.
- Peek mode is manual (toggle or shortcut). It does not auto-detect full-screen video.
- Multi-monitor with mixed display scaling is lightly tested.
- Linux isn't a target; global hooks and transparent always-on-top windows vary a lot between desktop environments.

## License

[MIT](LICENSE). The code and the capybara are yours to use, change and share.
