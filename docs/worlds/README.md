# Reactive Worlds

An exploration, on the branch `explore/reactive-worlds`, of VibeTour "worlds" that need **no pre-recorded video tour**. A world here is anything that fills the stage above the dashboard and reacts to the live coding session: the car's state, the agents, the tests, the Git timeline. The footage line (`footage/fx-*`, the Journey Video Standard) continues on its own branches; this branch asks what else the same engine can drive.

Started 28 November 2026 from `main` (after PR #20). Research behind it: [the tweakcc thread](research/chatgpt-tweakcc-thread-2026-11.md). The user's answers and what has been built since are at the end.

## Where VibeTour already stands

VibeTour is already reactive; only the *stage* was ever a question of realism.

- **One engine, many displays.** Hosts (VS Code, CLI, demo) turn IDE and agent events into a `TourSnapshot` four times a second (`src/core/protocol.ts`). It carries the moment list, the motion (`behavior`, `targetSpeed`, `stopped`, `stopReason`), the instrument readings, the agents and the journey progress. Nothing in it is text the display has to show.
- **Three stages exist today.**
  1. The **procedural Three.js drive** (`src/webview/renderer`): reactive, infinite, free, stylised. The user left it for footage because it did not look real.
  2. The **footage tour** (the fx-24 line): photoreal, pre-recorded plates with a cockpit layer, paced by `pace.py`. Reactive only at clip boundaries and stops. Expensive per route.
  3. The **cockpit itself**: gauges, bells, stop pill, radio. Fully reactive and text-light. This is what the tweakcc thread calls "Ambient Agent Awareness" and wants to push further.
- **The seam is small.** `app.ts` maps a snapshot to a `RenderState` (pack, seed, time of day, weather, progress, scene, env, behavior, target speed) and calls `renderer.setState()`. Any world that accepts that contract, plus the moment list for cues, drops into the same stage, the same demo (`npm run demo` runs the real engine on a scripted session) and the same Companion display.
- **The guiding rule still applies** (16 October): nothing on the windshield while the car just drives; speak up only when input is needed or a phase ends. A reactive world must be *calmer* than the footage, not busier.

## Two kinds of thing, one snapshot

The thread mixes two ideas that are worth separating, because they ship independently:

| | **World** (the stage) | **Skin** (the cockpit) |
| --- | --- | --- |
| What it is | The view out of the window: scenery, a map, a live camera, an instrument centrepiece | The dashboard's look: gauges, lights, materials |
| Reads | `RenderState` + `moments` | `TourSnapshot.activity`, `attention`, `moments` |
| Today | procedural drive, footage | the grand tourer |
| Examples below | 1 to 10 | Retro NASA, cyberpunk, steampunk, pixel factory, the Reactor as a centrepiece |

A `World` interface (mount, `setState`, `setMoments`, `capture`, `dispose`, `capabilities: { stops, weather, timeOfDay, network }`) is the one code change that makes everything below pluggable. The skin is CSS variables and SVG over the existing cockpit DOM.

## The catalogue

Scores are 1 (poor) to 5 (strong). *Reactivity* is how many of the sixteen moments the world can express without text. *Content cost* is what a new destination costs to make. *Network* is whether the display must call out, which matters for the privacy promise.

| # | World | Realism | Reactivity | Build | Content cost | Network | Fits the quiet rule |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Instrument world (the Reactor) | n/a | 5 | small | none | no | 5 |
| 2 | Map drive (real roads on a 3D map) | 3 | 5 | medium | none | tiles | 4 |
| 3 | Street-level photo drive (Mapillary) | 4 | 4 | medium | none | yes | 4 |
| 4 | Live-camera world | 5 | 2 | small | none | yes | 5 |
| 5 | Orbit and flight | 4 | 3 | medium | none | tiles | 5 |
| 6 | Generated-stills drive (BYOK) | 4 | 3 | medium | per image | once | 4 |
| 7 | Real-time world model | 5 | 5 | large | per minute | yes | 3 |
| 8 | Living worlds off the road (garden, harbour, factory) | n/a | 5 | medium | none | no | 4 |
| 9 | Abstract shader world | n/a | 5 | small | none | no | 5 |
| 10 | Procedural drive 2.0 | 2 to 3 | 5 | large | none | no | 4 |

### 1. Instrument world: the Reactor

The thread's centrepiece. No scenery at all: the stage *is* an instrument powered by the agent's activity. Idle breathes faintly, a prompt powers it up, tool calls pulse it, subagents light satellites, a permission prompt turns the ring amber and stops it, `Stop` flashes green and cools down, `SessionEnd` goes dark. Companions from the thread: a heartbeat oscilloscope (one blip per event), the Context gauge as fuel, a subagent radar, a tool bank, a human-required beacon.

- **Already in the snapshot:** `agentActivity`, `toolCalls`, `agentsWorking`, `context`, `cache`, `waitingAsk`, `moments`. The Agents, Tools and Context dials are the radar, bank and fuel gauge in another shape.
- **Why it matters here:** it is the cheapest world, it needs no destination content, and it is the only one that works on a phone-sized companion display.
- **Risk:** it leaves the travel promise behind. It may belong as a skin or a "Work Mode" stage rather than a destination.

### 2. Map drive: real roads on a 3D map

A MapLibre GL scene with terrain and satellite or vector tiles. The car is a marker on a real route (Monterey to Big Sur, from the pack's waypoints), the camera chases it at low altitude, and the journey's progress is literally distance along the road. Stops are real places: the camera settles and the pin drops. Time of day is the real local time at the destination, or the pack's variant.

- **Why it matters:** any route on Earth becomes a journey for free, from a route line and a few stop names. That is the destination economy without footage.
- **Reactive:** every moment maps to speed, altitude, pitch and stopping. Verifying can climb to a bird's-eye view; blocked pulls the car over on the shoulder of the real road.
- **Costs:** tile hosting and attribution (OpenStreetMap, MapTiler, Mapbox or Protomaps; self-hosted PMTiles keep it offline-capable). Satellite imagery at low altitude is blurry, so the look is "premium nav screen", not footage.

### 3. Street-level photo drive: Mapillary

Mapillary's API v4 serves crowd-sourced street-level image sequences along real roads under OAuth and a developer token. A world that walks a sequence at the session's pace, cross-fading frame to frame with a slight Ken Burns push, gives a photoreal drive on real roads with no footage spend. Stops hold on a frame. Rain and night come from picking sequences shot in those conditions.

- **Why it matters:** the closest thing to the footage look with zero generation. Coverage on Highway 1 and most scenic roads is dense.
- **Risks:** licence (CC BY-SA on imagery; check the Developer Usage Policy for commercial display), rate limits and uptime (forum posts complain about v4), gaps and quality jumps between contributors, and the cockpit must sit over wildly varying horizons. A 1 to 2 fps slideshow is honest about being photos; pretending it is video will look wrong.

### 4. Live-camera world

Windy's Webcams API v3 lists tens of thousands of scenic cameras with live-stream availability and daily and monthly timelapses, under an API key and attribution. The world becomes a window from a fixed place: a harbour, a mountain pass, a city square, the ISS Earth view. The metaphor shifts from driving to *being somewhere*: a lighthouse keeper, a control tower.

- **Why it matters:** real weather, real light, real time, and the strongest "see the world" feeling of anything here. No content to make.
- **Reactivity is low:** the view cannot stop or speed up. The session shows in the cockpit and in *which* camera you watch: a verifying run could cut to the camera one stop further along the route. Honest as a "scenic stop" world and a strong fit for the quiet rule.
- **Risks:** Windy forbids the embed path in apps and wants the API route; terms are being revised; streams drop. The webview may need a proxy through the companion server for mixed content.

### 5. Orbit and flight

A slow orbit over Earth with NASA GIBS daily imagery (Cesium or MapLibre globe), or a flight-level cruise over terrain. Progress is longitude; arrival is the destination coming over the horizon. Agents as satellites in formation, subagents breaking off and returning. The Mars pack already licenses this fantasy direction.

- Shares the map stack with world 2; the difference is camera height and the vehicle metaphor (a cockpit of a different craft, so also a skin).

### 6. Generated-stills drive (BYOK)

The PRD's §42 to §45: generate once, travel forever. Instead of video, a pack is a set of destination stills generated on demand with the user's own key, one per scene node and stop, and the stage plays them with slow push and parallax. This repo already has the anchor stills and prompt kit from the footage work, so a California Coast version costs nothing new.

- **Why it matters:** photoreal, cheap per destination, no video model in the loop, and the Static Scenery comfort setting already exists as the playback shape.
- **Limits:** the car never visibly moves. It is a "window seat" world, best for long thinking stretches.

### 7. Real-time world model

Interactive video models now stream from APIs: Odyssey-2 Pro (720p, around 22 fps), Decart's Oasis 3 (driving environments, API, June 2026), Google's Genie 4 in the Gemini API (sessions capped at 120 seconds), and the Reactor platform hosting third-party models. A world that prompts "coastal highway, golden hour, cruising" and steers the stream from the motion state would be the truly reactive photoreal drive.

- **Why it matters:** this is where "footage, but reactive" eventually lives.
- **Why not yet:** per-minute cost for an all-day ambient display, session caps, drift over long runs, GPU and bandwidth, and the quiet rule (a model that keeps inventing things is busy by nature). Worth a two-hour spike to measure cost per hour and visual drift, not a build. Verify every spec against the provider's docs first; the secondary sources disagree on names.

### 8. Living worlds off the road

Pixel or isometric scenes that grow with productive time: a harbour where ships (agents) leave and return, a garden where tests are weather, the thread's "Claude Factory" with conveyor belts that run while tools run. The journey becomes a season, arrival a harvest.

- **Why it matters:** cheap, streamer-friendly, loved in the ambient-app genre, and every moment has an obvious creature or weather. It also sidesteps the realism race entirely.
- **Risk:** off the travel brand. It could live as a separate "Worlds" tier of pack type, next to Fantasy Journeys.

### 9. Abstract shader world

A single full-screen GLSL scene driven by the snapshot: flow speed from activity, hue from the moment, turbulence from errors, a slow pulse from the cache timer. The Reactor is one such shader with a bezel. Costs an afternoon, runs on any GPU, never distracts.

### 10. Procedural drive 2.0

The existing renderer, upgraded where it fell short: image-based lighting, a photographic sky, instanced detail near the road, a film grade, lens effects. This is the only option that keeps the current car and road code. The footage bake-off set the bar, and the gap is large; worth a costed estimate rather than an assumption either way.

## Signals the stage does not hear yet

VibeTour's forwarder handles nine Claude Code hooks. The hooks reference lists five more that a reactive world could use directly:

| Hook | What it would add | Note |
| --- | --- | --- |
| `PermissionRequest` | the approval ask the instant it is raised | today it arrives as `Notification` (`permission_prompt`); the dedicated hook is earlier and carries the tool name |
| `SubagentStart` | a crew agent at the moment it spawns | today inferred from `PreToolUse` with `Task`/`Agent`; the hook also fires for resumed agents and team teammates |
| `PreCompact` / `PostCompact` | a "refuel" animation on the Context gauge as the window compacts | nothing shows compaction today |
| `MessageDisplay` | a pulse per batch of assistant text, the thread's "cooking" indicator | display-only; drop the text, keep the event; interactive sessions only |

tweakcc (MIT, patches the Claude Code binary for spinners, status-line pacing and themes) adds nothing the hooks do not already give, patches a different binary than the one the VS Code extension bundles, and breaks on updates. Verdict: borrow its *ideas* (thinking-spinner states, paced status updates), not its patches.

## Suggested first prototypes

All three run in `npm run demo` against the scripted session, behind a `World` switch in Settings, before any IDE test.

1. **Reactor instrument world** (1 to 2 days). Proves the `World` seam and gives the Work Mode and phone companion a stage. Zero content, zero network.
2. **Map drive** (3 to 5 days). Proves "any route on Earth for free". Reuses the California Coast waypoints and stops. Decides the tile vendor and the privacy wording.
3. **Mapillary slideshow spike** (1 day). Fetch one Highway 1 sequence, play it at session pace under the existing cockpit, judge the look honestly. Go or no-go on photoreal-without-footage.

Parallel spike, two hours: one real-time world model session, costed per hour and screenshotted for drift.

## The user's answers (28 November 2026)

1. **A world replaces everything**, car and road included, with whatever the world designs: "you would not drive a car through a candy factory or a commercial kitchen."
2. **Outbound calls: yes.**
3. **Bring your own key where needed.**
4. The Reactor is "just an animation that changes over time based on code session progress" (a world like any other).
5. **Map Drive and the Mapillary spike first.**
6. The footage line continues on its own branches. The five extra Claude Code signals go into the shared signal chain so every world and the footage dashboard get them (branch `feat/more-claude-signals`). Footage stays the customisable line ("we can go places Google cannot"); the real-world worlds may win on cost and realism.
7. The longer goal: other developers build their own worlds from what is here, and a small marketplace sells tour and world packs (a percentage of each sale, or a listing fee). tweakcc was a different idea (offline waiting-spinner apps for websites), at most a side note for an offline game inside the extension.

## Vibe-worlds, not only tours (the user, 1 December 2026)

Worlds are not limited to roads or to Earth: the Moon, Mars and other planets, spaceships, and "not tours" at all: complex machines and factories that work while you watch, a thing being built or processed from one end of the building (a semi-truck unloading parts and raw materials) to the other (delivery trucks shipping the finished goods), a garden growing. "The sky is the limit." Though it is called VibeTour, it is vibe-worlds in reality. The `World` seam below is what makes that possible: a world reads the same snapshot and moments and can draw anything.

## Built on this branch

Run it: `npm run demo`, then open `http://127.0.0.1:5177/?world=map` (or `?world=street`), or pick the stage in **Settings › World**. The e2e checks are `npx playwright test e2e/worlds.spec.ts`.

### The World seam

- `src/webview/worlds/World.ts`: the `World` interface (`setState`, `setSnapshot`, `setPrefs`, `setMode`, `start`, `stop`, `capture`, `stats`, `dispose`) and the list of worlds with their needs (road geometry, network).
- `src/webview/worlds/procedural.ts` wraps the three.js drive unchanged. `src/webview/worlds/index.ts` builds the chosen world; `app.ts` mounts it on the stage, swaps it when the preference changes, and falls back to the scenic drive with a toast when a pack has no road geometry.
- Preferences: `world`, `mapImagery`, `worldKeys` (per display, like every other display setting). The demo and companion accept `?world=`.
- Packs: `geo.route` is the real road as `[lon, lat]` points, and waypoints may carry `lon`/`lat`. `scripts/route-geo.mjs <pack> [--geocode]` looks up waypoints without coordinates (Nominatim, once, stored in the manifest), fetches the road once from the public OSRM router and simplifies it to about six metres. `validatePack` checks it. All six real-world packs have geometry (California Coast 62 km, Tokyo 16, Swiss Alps 22, Tuscany 70, Iceland 137, Highlands 134); Mars is a fantasy journey and runs the scenic drive. A pack without geometry falls back to the scenic drive while it is the journey, and the chosen world comes back on the next pack that has it.
- CSP: the webview and the companion allow the map, terrain and Mapillary hosts for `img-src` and `connect-src`, and `worker-src blob:` for MapLibre's tile worker (`src/host/html.ts`, `WORLD_ORIGINS`).

### Map Drive (`src/webview/worlds/map/MapWorld.ts`)

MapLibre GL JS 6 with OpenFreeMap's free vector style (no key), terrain and hillshade from the AWS Terrain Tiles (Terrarium, no key), satellite from Esri World Imagery or MapTiler with a key. The car is a marker on the road; journey progress is distance along it; the camera chases from low behind, looks ahead, climbs to a bird's-eye view while tests run, settles when the car stops. Time of day sets the sky, a tint and the frame's brightness; weather tints the frame. Every symbol layer is hidden on load, so nothing is written on the stage; credits are the small line at the bottom left. Capture draws the map canvas.

- MapLibre 6 ships as ES modules and loads its tile worker by URL, which fails inside the one-file bundle and in a webview: the build bundles the worker to `dist/webview/maplibre-worker.js`, and the world fetches it and starts it from a blob URL. Without that fix the map stays blank.
- After a long time hidden, the car catches up at speed instead of crawling.
- Verified in the demo (headless Chromium, software GL): tiles load, the car drives out of Monterey and through Tokyo with the driven road in the accent colour, a breather stops it, and switching back to the scenic drive restores the three.js renderer. Screenshots were reviewed by eye.
- **Verified inside VS Code** (1 December 2026, VS Code 1.148, Extension Development Host): `scripts/worlds/vscode-map-check.mjs` opens the tour, books a journey, switches to the Map Drive and reports tiles loaded from OpenFreeMap and the terrain tiles inside the webview, with the cockpit over the map. So yes: it all loads in a VS Code tab, and the same page runs in the companion browser and the demo. `scripts/worlds/demo-shot.mjs` takes reviewed screenshots of any world and pack from the demo.

### Street photo drive (`src/webview/worlds/street/StreetWorld.ts`)

Mapillary's `images` search over the next 2.5 km of road (boxes split under the 0.01 deg² limit), planned by `src/core/street.ts`: photos within 35 m of the road, facing within 55° of the direction of travel, no panoramas, one dominant capture sequence with gap fill from others, at least 6 m apart. Frames hold, push in slowly and dissolve as the car passes where they were taken; at most one swap every 0.7 s; stops hold the frame. Needs the viewer's own Mapillary client token (Settings › World); without one the stage says so and nothing else. Credits link the photo shown.

- **Not yet verified against the live API**: no token was available in this session. The planning is unit-tested on synthetic data (`test/street.test.ts`); the request shape follows the API docs read on 28 November. First thing to do with a token: drive Highway 1 and judge the look honestly.
- Photo licence: Mapillary imagery is CC BY-SA 4.0; the Developer Usage Policy was not read. Check before this leaves the branch.

### Widget Factory (`src/webview/worlds/factory/FactoryWorld.ts`, pack `widget-factory`)

The first world that is not a tour, as a clip-art mock to be dressed up later with the user's modelling skills. A pack declares `world: 'factory'` and brings the stage with it, whatever the display's stage setting. Drawn on a 2D canvas: raw stock comes off a truck at the receiving dock, rides a belt through a stamping press, three assembly arms, a paint booth, an inspection scanner and a packer, and ships out of a truck at the other end.

| Session | On the line |
| --- | --- |
| Journey speed and stops | Belt speed; the belt halts when the car would stop |
| Agents at work | Arms animate, one per agent at work (plus one for the co-pilot's activity) |
| Tool calls | Sparks at the arms |
| Verifying | The scanner's laser sweeps |
| Problems open | A part turns bad at inspection and drops into the reject chute |
| Journey progress | The outgoing truck fills, one part per unit of a 24-part batch |
| Arrival | The truck pulls out |
| Waiting for you / blocked | The wall lamp blinks amber / red; nothing else and no text |
| Time of day (the variant) | Window light; lamps at night |
| Theme (the variant) | Nuts and bolts, or skateboards |

The user's intent for these worlds: visually fascinating and satisfying, "watching things be processed in orderly fashion, everything just fits, over and over", Rube Goldberg-worthy; and once bought, a world can be updated with new themes for free by its developer (the widget factory changes from nuts and bolts to skateboards). Themes are variants in the pack, so that update is a manifest change.

### HTML worlds: a pack brings its own page (3 to 4 December 2026)

A world pack is a folder with a manifest and a page (`world/index.html`); the display runs the page in `<iframe sandbox="allow-scripts">` and drives it over postMessage with a redacted snapshot (`src/core/worldProtocol.ts`). The display fetches the page itself and sets it as `srcdoc`, inlining the page's own scripts (with the page nonce), styles and images, so the world runs under the display's content security policy and has no URL of its own; a frame by URL is blocked (`child-src blob:`, no `frame-src`). Verified inside VS Code 1.148 on 3 December (`scripts/worlds/vscode-frame-check.mjs`): the handshake runs both ways, an ImageBitmap crosses for capture, the no-nonce variant is blocked, and a 300 ms busy loop in the frame left the page at 60 fps, so the sandboxed frame cannot jank the HUD.

- `src/webview/worlds/html/frameLink.ts` is the DOM-free protocol state machine (queue until ready, protocol check, stats, capture, hidden -> stop, the silence watch, the Work Mode budget); `FrameWorld.ts` owns the iframe, the loading and the asset fetches.
- The world-side helper is `sdk/world` (`VibeTourWorld.connect`), built as a global and vendored into every built-in world pack by the build.
- Pack files are served at `/packs/<id>/` by the companion server and the demo, and through `asWebviewUri` in the panel (`HostInfo.packBase`); user packs live in `~/.vibetour/packs/<id>/` (`src/host/userPacks.ts`).
- The Widget Factory is the first HTML world (`packs/widget-factory/world/`); the TypeScript version is gone.
- Creators: `npm run demo -- --world ./my-pack`, then `?world=dev&fresh`. The guide is [build-your-own.md](build-your-own.md).
- Before any third-party page ran, `VsCodeTransport` learned to ignore messages from child frames and null origins; the snapshot and prefs a world sees are the redacted `WorldSnapshot` and `WorldPrefs`.

### Destination board

The card of the tour you are on is lit and marked ("ON THIS TOUR" or "PARKED HERE") and its button is *End tour here* (two clicks) instead of *Get Ticket*. Every other card says *Get Ticket* with no price; every ticket is Free for now.

### Still open

- Terms for the free tiles at VibeTour's scale: OpenFreeMap is free to use with attribution; Esri World Imagery and the AWS Terrain Tiles need a read of their terms before a public release.
- The Map Drive has no stop pins or landmark cues of its own yet: the cockpit's stop pill does that work, as it does on the footage.
- A destination globe: the user asked whether the tour selection could sit on the map of Earth as hotspots as well as cards. MapLibre's globe projection with one pin per pack would do it; not built yet.
- The splash page and marketplace the user described on 1 December (a full-screen no-text splash with a 30-second animation, scroll-snap to a mock marketplace, then a searchable marketplace of smaller cards with preview, platform icons, name and price under the picture, and a short developer-written description) are a separate piece of work, not started on this branch.

## Decisions, 3 December 2026

Prompted by a second ChatGPT thread, ["Design WaitRacer Game"](research/chatgpt-waitracer-thread-2026-12.md), which proposed a playable offline driving game for loading screens, a "Waitware" marketplace, task-reactive worlds (factory, kitchen, lab, railway, mission control), a universal event bridge, a declarative world-pack format, Ambient/Reactive/Playable modes and "local-first" as the offline story. Most of it VibeTour already has: the event bridge is `src/core/hooks.ts` and the signal map; the worlds are this branch; the simulated session is `npm run demo`; the performance rule is in the renderer; local-first is the privacy promise. What it surfaced that was missing: a safe way for strangers to ship worlds, open-source launch hygiene, and a look at the neighbours (VibeSense, GameLoader.js, ftaip/waiting-game, Support Idle, FeelsFast). Offline needs no local model: nothing here calls a model at runtime, and Claude Code itself needs the internet.

The user decided:

1. **No playing inside VS Code.** A world is an immersive, task-reactive metaphor that builds towards something over a session or project. It shows motion and processing only, never specifics. Every signal lives in a collapsible HUD or Console with alert badges that stay visible when collapsed; the world slows or stops when the agent needs you; a badge click takes you back to the thread. Waitware (playable loading screens for websites) is a separate repo.
2. **Third-party worlds are sandboxed HTML worlds.** A world is a pack folder (manifest, `world/index.html`, assets) loaded in `<iframe sandbox="allow-scripts">` and driven over postMessage with a redacted snapshot: what the `World` interface carries, minus file names, diagnostics text, PR titles and keys. Procedural, Map Drive and Street stay compiled in. The Widget Factory becomes the first HTML world and the reference implementation. A declarative "sprite scene" format may come later as one HTML world, not as the architecture.
3. **The launch leads with the free worlds**: Map Drive and the Widget Factory. The footage tour is the premium showcase when its hi-res render exists. Launch bar: a Marketplace listing, a README with a GIF and a 60-second quickstart, a creator guide, and a **second reference world, a garden that grows toward harvest** (plants grow with productive time, agents are gardeners, tests are weather, problems are pests, arrival is the harvest).
4. **MIT for the engine**; a pack carries its own licence in its manifest.
5. **The HUD is today's cockpit, collapsible** to a badge row. A badge click runs the Claude Code extension's `claude-vscode.focus`, then `claude-vscode.editor.openLast`, then focuses the agent terminal, else opens the HUD.
6. **Merge order:** `feat/more-claude-signals` first, then this branch (PR #22) with Street gated behind its token until the Mapillary licence is read and the live look judged; the HTML-worlds work branches from `main` after that.

Before any third-party HTML runs, three holes close: `VsCodeTransport` accepts `message` events from any window (a child frame could post host messages); `setSnapshot` hands worlds the whole `TourSnapshot`; `setPrefs` hands them `worldKeys`.

## Sources checked on 28 November 2026

- Claude Code hooks reference: https://code.claude.com/docs/en/hooks
- Mapillary API v4 docs and FAQ: https://www.mapillary.com/developer/api-documentation and https://www.mapillary.com/developer/api-documentation/faq
- Windy Webcams API v3 docs and terms: https://api.windy.com/webcams/docs and https://account.windy.com/agreements/webcams-terms-of-use
- Real-time world models (secondary coverage, verify with each provider): https://www.eweek.com/news/interactive-world-model-apis-neuron/ , https://techcrunch.com/2026/06/10/decarts-new-world-model-can-simulate-hours-of-photorealistic-driving-with-some-caveats/ , https://huggingface.co/blog/waypoint-1
- tweakcc: https://github.com/Piebald-AI/tweakcc
