# Reactive Worlds

An exploration, on the branch `explore/reactive-worlds`, of VibeTour "worlds" that need **no pre-recorded video tour**. A world here is anything that fills the stage above the dashboard and reacts to the live coding session: the car's state, the agents, the tests, the Git timeline. The footage line (`footage/fx-*`, the Journey Video Standard) continues on its own branches; this branch asks what else the same engine can drive.

Started 28 November 2026 from `main` (after PR #20). Research behind it: [the tweakcc thread](research/chatgpt-tweakcc-thread-2026-11.md).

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

## Open questions for the user

1. Is a "world" the view out of the window only, or may it replace the car and road altogether (orbit, harbour, factory, reactor)?
2. Outbound network from the display: acceptable for map tiles, Mapillary and live cameras if the privacy page says so, or must worlds stay offline like the procedural drive?
3. Content budget: zero-cost worlds only, or is BYOK generation (stills now, real-time video later) in scope for this branch?
4. Is the Reactor a world, a cockpit skin, or the Work Mode stage?
5. Which of the three prototypes first?
6. Does the footage line keep going in parallel, with this branch only adding stages, or is it a candidate replacement for the hi-res render step?

## Sources checked on 28 November 2026

- Claude Code hooks reference: https://code.claude.com/docs/en/hooks
- Mapillary API v4 docs and FAQ: https://www.mapillary.com/developer/api-documentation and https://www.mapillary.com/developer/api-documentation/faq
- Windy Webcams API v3 docs and terms: https://api.windy.com/webcams/docs and https://account.windy.com/agreements/webcams-terms-of-use
- Real-time world models (secondary coverage, verify with each provider): https://www.eweek.com/news/interactive-world-model-apis-neuron/ , https://techcrunch.com/2026/06/10/decarts-new-world-model-can-simulate-hours-of-photorealistic-driving-with-some-caveats/ , https://huggingface.co/blog/waypoint-1
- tweakcc: https://github.com/Piebald-AI/tweakcc
