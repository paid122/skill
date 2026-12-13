# Greenlight Launcher

A simple, friendly front end for a console emulator build: first-time setup, one big Play button,
live status, a small in-game overlay, screenshots, pause, quick restart, and plain-language help
when something goes wrong. Windows 10/11 first; Linux works too.

**What this is not:** it is not an emulator and it contains no game. It starts an emulator *you*
install and a game copy *you* own. Whether a particular game runs is entirely down to that emulator.

## Run it

```bash
npm install
npm start
```

Build a Windows installer + zip (run on Windows; the zip target also builds from Linux):

```bash
npm run dist:win
```

## What it does

| Feature | How it works |
| --- | --- |
| First-time setup | Wizard: choose emulator, choose game, PC check (graphics / sound / controller). |
| Vulkan check | Runs `vulkaninfo --summary` (ships with GPU drivers on Windows) and ignores software renderers. Warns before launch if no working driver is found; "Play anyway" overrides. |
| Performance mode | Passed to the emulator as `{perf}`; "Performance" also raises the emulator's process priority. |
| Fullscreen, audio latency, controller | Passed to the emulator via launch arguments and `LAUNCHER_*` environment variables. |
| Shader cache | A persistent folder handed to the emulator. On a cold cache the launcher shows a "first launch" state while the folder is growing, and marks it ready once it has been quiet for 20 s. Clear/open from Settings. |
| Overlay (F8) | Small always-on-top, click-through status corner: state, session time, hotkeys. Shows over windowed/borderless games; exclusive fullscreen hides any overlay window. |
| Pause (F9) | Suspends the emulator process (`NtSuspendProcess` on Windows, `SIGSTOP` on Linux). |
| Screenshot (F12) | Captures the game window (or the screen if the window can't be found) to `Pictures/Greenlight Launcher`. |
| Quick restart (Ctrl+F5) | Stops and relaunches with current settings. |
| Error help | Exit codes and log lines are mapped to plain explanations with fix steps: missing drivers, black screen, no sound, controller not detected, missing Windows runtime, unsupported CPU, GPU reset, out of memory. |

## Connecting it to your emulator

Emulators differ in how they take options, so that part is one editable line in
**Settings → Advanced → Launch arguments**. The default matches shadPS4-style command lines:

```
-g "{game}" --fullscreen {fullscreen}
```

Tokens: `{game}` `{fullscreen}` (`true`/`false`) `{perf}` (`quality`/`balanced`/`performance`)
`{audioMs}` (20/50/100) `{controller}` `{shaderCache}` (folder path, empty when disabled).
The same values are always exported as `LAUNCHER_GAME`, `LAUNCHER_FULLSCREEN`, `LAUNCHER_PERF_MODE`,
`LAUNCHER_AUDIO_LATENCY_MS`, `LAUNCHER_CONTROLLER`, `LAUNCHER_SHADER_CACHE`, `LAUNCHER_SHADER_CACHE_ENABLED`.

Check your emulator's `--help` for its real flag names. A setting only takes effect if your
emulator build reads the argument or variable it is mapped to. If the emulator keeps its shader
cache in its own folder, point the launcher at that folder so size, "first launch" detection and
Clear act on the real cache.

## Tests

```bash
npm test                      # unit tests
xvfb-run -a node test/e2e.js  # full app run against a stand-in emulator (Linux)
```

Settings live in the app's user-data folder (`%APPDATA%/Greenlight Launcher` on Windows) along
with `logs/last-run.log`, the emulator's output from the most recent session.
