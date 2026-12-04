# Contributing to VibeTour

Thanks for stopping by. VibeTour is a VS Code extension, a browser companion display and a CLI that turn a coding session into a journey: an ambient world above a dashboard that reacts to what your editor and your coding agents do. Everything here is MIT-licensed; the destination and world packs carry their own licence in their manifest.

## What we are looking for

- **Worlds and tours.** The best contribution is a pack. A world is a folder with a manifest and a page that runs in a sandboxed frame; the guide is [docs/worlds/build-your-own.md](docs/worlds/build-your-own.md). You do not need to touch the engine.
- **Signals.** New hooks from Claude Code, Codex or any agent that reports over the HTTP API, mapped into the one snapshot every display reads. See [docs/signal-map.md](docs/signal-map.md) and [docs/agent-integration.md](docs/agent-integration.md).
- **Hosts.** Other editors, other companions, other screens.
- **Bugs**, with the steps and the host (VS Code, companion, CLI, demo).

## The rules every contribution keeps

1. **Nothing leaves the machine.** Hooks forward metadata only; the server listens on loopback with a token; a world sees a redacted snapshot. A change that sends project text anywhere will not merge.
2. **Fewer distractions.** Nothing on the stage while the car just drives. Speak up when input is needed or a phase ends. Dials and tabs are there when someone looks for them.
3. **No words on a world.** The HUD says what is happening; a world shows it.
4. **It must not slow the work it shows.** Pause when hidden, idle in Work Mode, respect the low-GPU setting.

## Working on the code

```
npm install
npm run build          # extension, CLI, browser app, world helper
npm test               # vitest
npx playwright test    # end-to-end, against the demo
npm run demo           # http://127.0.0.1:5177, a simulated coding session
```

Open the folder in VS Code and press F5 for an Extension Development Host. `scripts/worlds/vscode-world-check.mjs` runs a pack world inside a real VS Code and reports what it saw.

Docs follow the code: `test/docs.test.ts` checks the signal map against the mapper, so when you add a signal, add its row.

## Pull requests

- One change per PR, with the why in the description.
- Tests for what changed: a unit test for engine code, an e2e test for anything on screen, a screenshot for a world.
- Keep the commit message in the repo's voice: what changed and why, in sentences.

## Code of conduct

Be kind, be specific, assume good faith. Harassment of any kind is not welcome here.
