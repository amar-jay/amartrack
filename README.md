# Amartrack

**Amartrack** is an AI-collaborative music production studio powered by **[Tracktion Engine](https://github.com/Tracktion/tracktion_engine)** where musicians and AI agents create, arrange, edit MIDI & audio, audition, inspect diffs, and iterate together inside a real DAW session.

---

## Agent interface

The development priority is the agent working environment: detailed session inspection,
precise edits to existing material, scriptable operations, and reviewable results.
Use the [CLI and JavaScript SDK](docs/agent-cli.md) for direct access to the running
engine. JavaScript provides loops, conditions, and reusable editing functions without
introducing a separate music language. MCP remains available as an integration.

Snapshot revert now refuses transactions with subsequent edits. Scripts currently
require exclusive session access; transaction grouping does not provide isolation
from simultaneous UI or other agent writes.

## Install for agents

Agents (Claude Code, Codex, your own scripts) drive Amartrack through one command, `amartrack`.

```bash
# 1. Install the CLI (from a checkout)
npm --prefix server install
npm run install:cli            # builds the server and installs `amartrack` globally

# 2. Start the studio (Docker; reuses an existing container)
amartrack up                   # web studio http://127.0.0.1:48090, engine http://127.0.0.1:48080
amartrack doctor               # checks Node, Docker, studio, engine and the cue inbox

# 3. Give your agent the skill (Claude Code skill + AGENTS.md for Codex)
cd my-music-project && amartrack init

# 4. Work
amartrack inspect
amartrack cues
amartrack run ./idea.mjs
```

`amartrack up` uses the image `amartrack-studio:latest` (build it with `docker build -t amartrack-studio:latest .`,
or set `AMARTRACK_IMAGE`, e.g. to a published `ghcr.io/<owner>/amartrack-studio` image). Sessions live in the
workspace: `./.amartrack` when it exists, otherwise `~/.amartrack`. `amartrack down` stops the studio; `amartrack logs -f`
follows its logs. Every other command is a session command; see [docs/agent-cli.md](docs/agent-cli.md).

## Highlights

- **Genuine Tracktion Engine v3.2.0 Core (`engine/`)**
  - Real `tracktion::Edit`, `AudioTrack`, `MidiClip`, `WaveAudioClip`, `TempoSequence`, and `.tracktionedit` persistence.
  - Built-in **4OSC Poly/Mono Synthesizer** (`FourOscPlugin`) with curated musical presets (*Warm Rhodes, Studio Keys, Analog Pad, Sub Bass, Synth Bass, Pluck Lead, Acid Lead, Glass FM Bell*).
  - Built-in **Multi-Sample Drum Sampler** (`SamplerPlugin`) backed by procedurally synthesized studio WAV kits (*Dusty Lo-Fi, House Club, 808 Trap*).
  - Built-in **Tracktion DSP Effects Rack** (`EqualiserPlugin`, `CompressorPlugin`, `ReverbPlugin`, `DelayPlugin`, `ChorusPlugin`, `LowPassPlugin`, `PhaserPlugin`).
  - Real offline stereo WAV rendering (`tracktion::Renderer`) + peak extraction + per-note instrument preview synthesis.
- **Human-in-the-Loop Change Review & A/B Audition**
  - Every AI agent turn runs inside an atomic **Session Transaction** (`beginTransaction` → tools → `commitTransaction`).
  - Computes **semantic session diffs** down to individual MIDI notes (added, removed, modified), tracks, clips, audio parameters, and plugins.
  - Caches **Before** and **After** rendered WAV mixes so you can switch **A: Before / B: After** mid-playback, visually inspect AI edits overlaid in the Timeline and Piano Roll, and click **Keep** or **Revert** (or use full studio **Undo / Redo**).
- **Zero-Config Co-Producer + Multi-Provider LLM + MCP Server (`server/`)**
  - Works immediately with zero API keys via the built-in **Music-Theory Composer Agent** (chord voicings, basslines, melodies, drum grooves, arrangement expansion, MIDI transforms, FX, auto-mixing).
  - Plug in **Anthropic Claude**, **OpenAI**, **Google Gemini**, or **Ollama / OpenAI-Compatible** endpoints from the **AI / MCP** tab or via environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`).
  - Includes a standalone **Model Context Protocol (MCP)** stdio server (`npm run mcp`) so external agents (Claude Code, Cursor, Codex, etc.) can edit your live Tracktion session while changes stream live into the DAW UI over SSE.
- **Modern Studio DAW UI (`web/`)**
  - **Transport Bar**: Play/Stop/Loop, Bar:Beat:Tick LCD, BPM, Key/Scale, live stereo VU meters, A/B toggle, templates, `.tracktionedit` Save, WAV Import & Master WAV Export.
  - **Arrangement Timeline**: Multi-track clip lanes with miniature MIDI & audio waveform previews, drag-to-move, edge resize, Split at Playhead, Duplicate, Loop bracket, Section Markers, and AI diff badges.
  - **Interactive Piano Roll & Drum Grid**: Clickable keys with Tracktion note preview, scale highlights, velocity lane, Quantize/Humanize/Transpose, and visual AI note diff overlay.
  - **Audio Clip Editor**: Waveform display with fade envelopes, Gain (dB), Fade In/Out, Pitch Shift, Speed ratio, WAV upload, and procedural stem generators.
  - **Mixer Console & Tracktion FX Rack**: Per-track faders, pan, mute/solo, instrument preset switcher, master bus, and live Tracktion DSP parameter sliders.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│  React + TypeScript + WebAudio Studio UI (web/)                         │
│  Transport · Arrangement · Piano Roll + Diff Overlay · Audio · Mixer    │
│  AI Co-Producer Chat · Change Review & A/B Audition · MCP Settings      │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ REST + SSE + WAV Audio
┌───────────────────────────────▼─────────────────────────────────────────┐
│  TypeScript Orchestration, AI Agent & MCP Runtime (server/)             │
│  Engine Lifecycle · Local Music Composer · Claude/OpenAI/Gemini Loop    │
│  Standalone MCP stdio Server (server/dist/mcp/mcpServer.js)             │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Local HTTP REST + SSE
┌───────────────────────────────▼─────────────────────────────────────────┐
│  C++20 Tracktion Engine Audio Server (engine/amartrack-engine)          │
│  Tracktion Engine v3.2.0 + JUCE · 4OSC · Sampler · FX · Renderer        │
│  Semantic Diff Ledger · Atomic Transactions · Undo/Redo · .tracktionedit│
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Quick Start

### 1. Prerequisites
- **C++20 compiler** (`g++` or `clang++`), **CMake ≥ 3.20**, **Ninja**
- **Node.js ≥ 20** and `npm`
- On Linux: standard X11/FreeType/Fontconfig/OpenGL dev headers (ALSA dev headers optional — automatically detected by CMake)

### 2. Fetch Tracktion Engine & Build Everything
```bash
bash scripts/fetch_deps.sh
npm --prefix server install
npm --prefix web install
npm run build
```

### 3. Run Tests
```bash
npm test
```

### 4. Launch Amartrack Studio
Development mode (hot-reloading UI + server + Tracktion Engine):
```bash
npm run dev
# Open http://127.0.0.1:5173
```

Production mode (single server serving built UI + Tracktion Engine):
```bash
npm start
# Open http://127.0.0.1:48090
```

### 5. Connect External AI Agents via MCP
While Amartrack Studio is running, point any MCP client to:
```json
{
  "mcpServers": {
    "amartrack": {
      "command": "node",
      "args": ["/absolute/path/to/amartrack/server/dist/mcp/mcpServer.js"],
      "env": {
        "AMARTRACK_ENGINE_URL": "http://127.0.0.1:48080"
      }
    }
  }
}
```
(You can also copy the exact pre-filled JSON snippet directly from the **AI / MCP** tab inside the Studio UI.)

---

## Keyboard Shortcuts
- `Space` — Play / Stop
- `Ctrl/Cmd + Z` — Undo
- `Ctrl/Cmd + Shift + Z` — Redo
- Double-click timeline lane — Create new MIDI/Audio clip
- Double-click Piano Roll grid — Draw MIDI note
- Right-click Piano Roll note — Delete note
