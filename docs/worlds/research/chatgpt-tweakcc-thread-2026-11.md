# Research: the tweakcc thread (ChatGPT, November 2026)

Source: a ChatGPT share the user sent on 28 November 2026 (`https://chatgpt.com/share/6b0b690f-795c-83e8-9a4d-722ff003bff4`). 
Cleaned by Claude Code: tool-call stubs, inline SVG and the interactive demo were removed, and a duplicated partial reply was dropped. The words are the thread's own. 
Treat its claims as leads to verify, not facts about VibeTour.


## User

Im building a VS-Code extension that creates a Video in one Tab and below the video is a special control panel that is getting signals from the IDE, that appear as lights and stuff instead of Text, it does not show the Chat thread or files or anything else. there are links to return to the Active Chat thread tab. I'm wondering what this Repo can help me add to the setup to make it very special - maybe adding to the control panel as another non-text but fun indicator animation thing, I'm not sure what it would indicate, maybe just that the Claude is actively cooking? [**tweakcc**](https://github.com/Piebald-AI/tweakcc):


## Assistant

I’ll look through tweakcc’s actual features and source, then separate what you could reuse from the new visual indicators you could build on top of Claude Code’s signals.


## Assistant

This is a particularly interesting use case for **tweakcc**, although I think its greatest value to your extension may be something other than what its developers originally intended.

You're essentially building an **ambient AI cockpit** inside VS Code. A place where someone can watch a video without constantly monitoring Claude's chat, but still maintain an awareness of what their AI is doing through peripheral vision.

Almost like sitting in the passenger seat of a spaceship while Claude is flying it.

I've looked through the [tweakcc repository](https://github.com/Piebald-AI/tweakcc), and three features immediately stand out:

- **Thinking indicator customization** — configurable animation frames, speeds and sequences.
- **Statusline update customization** — regularly paced updates rather than relying exclusively on conversation changes.
- **Custom patching API** — the potential to expose additional internal Claude Code activity signals that aren't ordinarily available to your extension.

That third one is potentially the most interesting, although I'd explore Claude's officially supported event system before modifying its internals.

## 1. What tweakcc could actually contribute

| tweakcc capability | Application in your control panel | Value |
|---|---|---|
| Thinking spinner | Animated activity indicator | High |
| Shimmer animation | Pulsating energy effect | Medium |
| Statusline update pacing | Regular telemetry updates | High |
| Custom patching API | Potential access to additional activity states | Very high |
| Theme configuration | Matching the cockpit to Claude's theme | Medium |
| Subagent model configuration | Potential inspiration for agent-specific indicators | Medium |

The repository is MIT-licensed, written largely in TypeScript, and now provides an npm API.

However, its existing animations are terminal character animations. You would want to borrow the concepts and potentially the underlying instrumentation, rather than the actual graphics.

## 2. My favorite idea: The Claude Reactor

Rather than another blinking LED, create a centerpiece in the control panel that appears to be **powered by Claude's activity**.

*(diagram omitted)*

Imagine its behavior changing with Claude's actual activity:

| Claude's activity | Reactor animation |
|---|---|
| Idle | Faint, slowly breathing light |
| Processing request | Core powers up and rings rotate |
| Generating output | Energy particles flow outward |
| Editing files | Mechanical, rhythmic pulses |
| Running a command | Turbine-style rotation |
| Working with subagents | Smaller satellite reactors activate |
| Needs your attention | Amber ring pulses |
| Finished responding | Green flash, followed by cooldown |
| Disconnected | Reactor goes dark |

The animation wouldn't pretend to show what Claude is thinking. It would represent observable activity.

## 3. Other instruments that could make this really special

  
  *(diagram omitted)*

  
  *(diagram omitted)*

  
  *(diagram omitted)*

  
  *(diagram omitted)*

  
  *(diagram omitted)*

## 4. Interactive demo — Claude Reactor

Here's a small simulated prototype of how the reactor could behave. Select different Claude activity states below.

*(interactive Reactor demo omitted: six states, idle / cooking / tools running / subagents / needs you / finished, each with its own colour, energy level and satellite count)*

  {#each [["idle","Idle"],["working","Cooking"],["tools","Tools running"],["agents","Subagents"],["approval","Needs you"],["done","Finished"]] as opt}
    
      setMode(opt[0])}>{opt[1]}
    
  {/each}

Simulated states for demonstration, not connected to a live Claude session.

## 5. The technical discovery: You may not even need tweakcc

I checked Anthropic's current documentation as well as the tweakcc source code.

Claude Code already provides a surprisingly rich set of hooks that your extension could consume without modifying Claude itself.

| Claude Code hook | Your visual response |
|---|---|
| `UserPromptSubmit` | Power up reactor |
| `PreToolUse` | Activate corresponding tool light |
| `PostToolUse` | Tool completion pulse |
| `PostToolUseFailure` | Red tool warning |
| `PermissionRequest` | Amber beacon |
| `SubagentStart` | Add radar blip |
| `SubagentStop` | Remove radar blip |
| `PreCompact` | Context gauge compression animation |
| `PostCompact` | Refresh context gauge |
| `Stop` | Turn completed |
| `StopFailure` | Fault indicator |
| `SessionEnd` | Power down |

There is even a documented `MessageDisplay` hook that can indicate batches of assistant output as they're displayed in interactive runs. Your extension could discard the actual text and use only the occurrence of the event to generate energy pulses, subject to testing in the graphical VS Code client. 

Claude also now supports a native `refreshInterval` for its statusline, with a minimum of one second. That reduces the need for tweakcc's high-frequency statusline patch. 

## 6. How I would architect it

*(diagram omitted)*
    
    
      *(diagram omitted)*
    
    
      *(diagram omitted)*
    
  
  
  *(diagram omitted)*
  
  *(diagram omitted)*
  
  *(diagram omitted)*
    
      
      
      
      
      
    
    
    
      
      <text size="sm">Active Claude session</text>
    
  

The key is that your telemetry bridge doesn't need to store or transmit any conversation content, file contents or prompts. Just extract metadata from incoming events locally, discard unnecessary fields, and drive the animations.

The animations themselves can run smoothly at 60 FPS, even if you're only receiving telemetry once a second.

There's also an officially documented URI for focusing an existing Claude Code session:

```text
vscode://anthropic.claude-code/open?session=SESSION_ID
```

That could make your individual indicators clickable and take users back to the corresponding open conversation. 

## 7. Where I would be careful with tweakcc

tweakcc modifies Claude Code's underlying executable. Updates can overwrite patches, and changes to Claude's internal implementation can break them.

Furthermore, the official Claude Code VS Code extension bundles its own CLI executable. Patching the standalone installation wouldn't necessarily affect the graphical chat extension.

I haven't tested tweakcc against that bundled executable or your extension, so I would treat custom instrumentation as an experimental, opt-in feature rather than a required dependency.

Relevant source code:

- [tweakcc npm API](https://github.com/Piebald-AI/tweakcc#api)
- [Statusline throttle patch source](https://github.com/Piebald-AI/tweakcc/blob/main/src/patches/statuslineUpdateThrottle.ts)
- [Thinking animation configuration](https://github.com/Piebald-AI/tweakcc#thinking-indicator-customizations)
- [Official Claude Code hooks](https://code.claude.com/docs/en/hooks)
- [Official statusline documentation](https://code.claude.com/docs/en/statusline)

## 8. Give users interchangeable cockpit skins

This could become a differentiating feature in its own right.

  
    
    **Retro NASA**

    Analog gauges, toggle switches, amber LEDs.
  
  
    
    **Cyberpunk**

    Neon energy cores, holographic radar.
  
  
    
    **Claude Factory**

    Tiny pixel-art workers and conveyor belts that activate when tools run.
  
  
    
    **Steampunk**

    Pressure gauges, spinning gears and bubbling chambers.
  

All four skins would consume exactly the same underlying event data.

**I'd build the Reactor, Context Fuel Gauge and Human Required Beacon first.** Those three alone would provide entertainment, useful information and actionable notifications without distracting from the video.

What I particularly like about your extension is that almost everyone else is trying to find ways to display *more* information about their AI agents.

You're trying to find a way to display *less*, without losing awareness.

That's a genuinely interesting design philosophy: **Ambient Agent Awareness.**
