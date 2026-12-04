# Build your own world

A VibeTour **world** is what fills the stage above the dashboard. A tour is one kind of world: a drive. A world pack can be anything that moves, builds or processes while someone codes: a factory line, a garden growing toward harvest, a shipyard, an orbit. The display tells the world what the session is doing; the world draws. It never shows words: the HUD does that.

A world is a folder with a manifest and a web page. The display runs the page in a sandboxed frame (`sandbox="allow-scripts"`, no origin of its own) under the display's own content security policy, and talks to it over `postMessage`. Your page cannot read the editor, the project, the user's keys or the display's own page; it hears a redacted snapshot of the session and nothing else. That is what makes a world safe to install from a stranger.

## The folder

```
my-garden/
├── manifest.json          the Journey Pack manifest, with a "world" block
└── world/
    ├── index.html         your page
    ├── garden.js          your code
    ├── garden.css         your styles
    └── vibetour-world.js  the helper (copy it from sdk/world/dist, or from any built-in world pack)
```

`manifest.json` is a normal Journey Pack manifest (see [journey-packs.md](../journey-packs.md)) with `"type": "world"` and a `world` block:

```json
"world": { "html": "world/index.html", "protocol": 1 }
```

- `html`: your page, relative to the pack folder.
- `protocol`: the world protocol version the page speaks. It is `1` today. The display refuses a page that needs a newer protocol than it speaks.
- `origins` (optional): `https://` origins the page fetches from while it runs, if any. The display adds them to its content security policy and tells the user before the world runs. Leave it out and the page can reach nothing on the network, which is the normal case.

Variants are your themes. The Widget Factory makes nuts and bolts or skateboards; a garden could have seasons. When you publish a new theme, it is a manifest change, and the people who installed the pack get it for free.

## The page

Your `index.html` includes the helper and your code. Relative `<script src>`, `<link rel="stylesheet">` and `<img src>` inside the pack folder are inlined by the display when it loads the page, so they work. Anything else from the folder (sprite sheets, audio) you ask for with `asset()`.

```html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><link rel="stylesheet" href="garden.css"></head>
<body>
<canvas id="stage"></canvas>
<script src="vibetour-world.js"></script>
<script src="garden.js"></script>
</body>
</html>
```

```js
var canvas = document.getElementById('stage');
var vt = VibeTourWorld.connect({
  onInit:     function (init)  { /* init.manifest, init.prefs, init.mode */ },
  onState:    function (state) { /* progress, behavior, targetSpeed, timeOfDay, weather, variantId, worldKey */ },
  onSnapshot: function (snap)  { /* activity, motion, moments, alerts, agents, diagnostics, results */ },
  onPrefs:    function (prefs) { /* reducedMotion, lowGpu, fps, highContrast, ... */ },
  onMode:     function (mode)  { /* 'tour' | 'dashboard' | 'work' */ },
  onStart:    function () { /* begin drawing */ },
  onStop:     function () { /* stop drawing: the tab is hidden or the world is being swapped */ },
  onCapture:  function () { return canvas; },
});
// once a second, from your frame loop:
vt.sendStats({ fps: fps, pixelRatio: window.devicePixelRatio, speed: beltSpeedInMetresPerSecond });
// a file from your pack folder:
vt.asset('sprites.webp').then(function (blob) { /* createImageBitmap(blob) */ });
```

### What you hear

Four times a second the display sends the **render state** and the **snapshot**.

| From the state | Meaning |
| --- | --- |
| `progress` 0..1 | How far the journey has come. A world that "builds towards something" grows with this. |
| `behavior`, `targetSpeed` | How the car would move: `cruise` 1, `review` 0.8, `gentle` 0.65, `slow` 0.35, `checkpoint` 0.85, `approach` 0.6; `scenic-stop`, `pull-over`, `arrived`, `parked` are 0. Slow down and stop with it. |
| `timeOfDay`, `weather`, `variantId` | The variant's light and theme. |
| `worldKey` | Changes when the journey or variant changes: reset what you built. |

| From the snapshot | Meaning |
| --- | --- |
| `activity.state` | `IDLE`, `THINKING`, `ACTIVE`, `AGENT_ACTIVE`, `VERIFYING`, `WAITING_FOR_USER`, `WARNING`, `BLOCKED`, `COMPLETE`. |
| `activity.agentsWorking`, `agentActivity`, `toolCalls` | How many agents work, how hard, how many tools they call: workers, arms, sparks. |
| `activity.warning`, `errorIntensity`, `diagnostics` | Problems open: a reject, a pest, smoke. Counts only, never text. |
| `activity.context`, `compacting` | How full the agent's context window is; a refuel. |
| `motion.stopped`, `stopReason` | The car is stopped and why: `waiting`, `blocked`, `your-turn`, `idle`, `refuel`. |
| `moments` | Every moment that holds, in signal-map order (see [signal-map.md](../signal-map.md)). |
| `alerts` | The kinds of alert that hold now: `question`, `plan`, `approval`, `turn`, `problem`, `build`, `pr`. Kinds only. |
| `results.test/build/lint` | `pass` or `fail`. |
| `journey.productiveMs`, `travelMs` | Time worked and time travelled. |

The snapshot never carries file names, diagnostics text, branch names, pull-request titles, the agent's words or any key. If you think you need them, you are building a dashboard, not a world; the HUD already is one.

### The rules

1. **No words on the stage.** Not a label, not a counter, not a caption. The user reads the HUD; your world is what they feel. The one exception a world may make is a credit line for licensed art, small and at the bottom.
2. **Quiet while things go well.** The user's rule: "the less distractions the better, so users can just sit back and enjoy the scenery, only interrupted when their input is required." Cruising should be calm and regular. Save motion for a change of state.
3. **Slow down and stop with the car.** `targetSpeed` 0 means stopped: hold still, let the attention lamp blink. Nothing else.
4. **Honour `onStop`, hidden tabs and Work Mode.** Stop your frame loop on `onStop` and when `document.hidden`. In `mode === 'work'` draw almost nothing (a few frames a second at most). A world that keeps drawing fast in Work Mode is stopped by the display.
5. **Send stats once a second.** The display reads `speed` for its engine sound and `fps` for Settings, and takes six seconds of silence as a hang: it will give your world up and show the scenic drive instead.
6. **Say ready quickly.** `connect` posts `ready` as soon as it runs. A page that takes more than eight seconds to get there is given up.
7. **Stay in your folder.** Fetch nothing from the network unless you declared the origin in the manifest. Everything in the folder is yours by `asset()`.
8. **Capture is optional** but nice: return your canvas from `onCapture` and the user's "Capture my workplace" shows your world.

## Try it

Build VibeTour once (`npm install && npm run build`), then run the demo with your pack:

```
npm run demo -- --world ./my-garden
```

Open `http://127.0.0.1:5177/?world=dev&fresh` and your world is booked on the demo's simulated coding session: agents start and stop, tests run and fail, a question stops the car. Reload after you edit. `scripts/worlds/demo-shot.mjs` takes screenshots of a world from the demo; `scripts/worlds/vscode-world-check.mjs --pack "Your Title"` runs it inside a real VS Code and reports whether the frame runs.

To use a pack for real, copy the folder to `~/.vibetour/packs/<id>/` (the folder name must equal the manifest's `id`) and restart VS Code or the CLI companion. VibeTour logs any pack it skipped and why.

## Licence

Your pack is yours. Put a `LICENSE` file in the folder and say in the manifest's `provenance` where the art came from. The VibeTour engine is MIT; a pack may carry any licence its author chooses, including a paid one.
