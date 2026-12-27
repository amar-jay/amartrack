# Amartrack Build Progress

## Status: Studio prototype; agent workflow under development

### Current priority: agent working environment

- Direct CLI and JavaScript scripting SDK: see `docs/agent-cli.md`.
- Detailed note inspection and individual note edits take priority over further UI polish.
- Engine rejects overlapping transaction begins and refuses historical snapshot reverts
  that would overwrite subsequent edits. EngineClient treats `ok: false` as failure.
- Transaction grouping still requires exclusive access. Engine-side revision-checked
  atomic batches, transaction ownership, and concurrent writer isolation remain open.
- The completion checklist below records earlier implementation claims; it is not
  evidence of exhaustive runtime, browser, concurrency, or musical-quality validation.

### Completed & Verified
- [x] **Phase 1 — Dependencies & CMake**: Tracktion Engine v3.2.0 + JUCE submodule, `cpp-httplib` v0.18.3, `nlohmann/json` v3.11.3, GCC 15 compatibility (`-Wno-template-body`), single-target build with integrated `--test` runner (`engine/CMakeLists.txt`).
- [x] **Phase 2 — C++20 Tracktion Engine Backend (`engine/`)**: Procedural WAV drum kits & audio stems (`DrumKitGenerator`), curated `FourOscPlugin` synth presets & Tracktion FX plugins (`SynthPresets`), semantic session diff & transaction ledger (`DiffEngine`), headless direct-audio Tracktion renderer fix (`StudioEngine`), HTTP REST + SSE API (`ApiServer`).
- [x] **Phase 3 — Native C++ Test Suite**: `amartrack-engine --test` passes all 8 checks natively on host (template load, real stereo 3.85 MB WAV render with non-silent peak, agent transaction + semantic diff + A/B WAV cache, MIDI transpose/split, revert, undo/redo, `.tracktionedit` save/reload, note preview synthesis).
- [x] **Phase 4 — TypeScript Orchestration, AI Agent & MCP Server (`server/`)**: Auto-spawns `amartrack-engine`, WAV upload (`multer`), unbuffered SSE proxy, zero-config Music-Theory Composer Agent, multi-provider LLM tool-calling loop, standalone MCP stdio server (`server/dist/mcp/mcpServer.js`). All 4/4 TypeScript unit tests pass.
- [x] **Phase 5 — Production React + WebAudio DAW Studio UI (`web/`)**:
  - `AudioPlayer`: click-free buffer hot-swapping during live playback, silent background A/B WAV prefetching, live loop updates, peak-hold stereo VU metering, Tracktion note preview caching.
  - `TransportBar`: Sessions menu (Starter Templates, New Custom Session modal, Saved `.tracktionedit` project browser), BPM/Time-Sig/Key controls, peak-hold VU meter, A/B Keep/Revert pill, Shortcuts modal, collapsible AI panel.
  - `ArrangementView`: Interactive draggable loop brace (left/right/slide), snap-aware clip drag/resize with live beat badge, clip mute & inline rename, track inline rename, clickable/deletable section markers, zero-spam `StudioSlider`, WAV drag-and-drop import.
  - `PianoRoll`: Live 60fps note drag & resize preview with pitch audition, auto-scroll to active pitch range, top seekable bar ruler, synced velocity strip with drag-sculpting, horizontal zoom, keyboard `Del`, AI Diff overlay + legend.
  - `AudioClipEditor`: Interactive waveform playhead seek, fade envelope guide curves, zero-spam DSP sliders with double-click reset & Reset DSP button, multi-clip switcher.
  - `MixerView`: Vertical studio console channel strips (`VerticalFader`, dB scale, activity meters, pan reset, FX pills) + Master Bus dual L/R peak-hold VU meters.
  - `FxRackView`: Track switcher, DSP signal-flow arrows, zero-spam parameter sliders with double-click default reset.
  - `AgentStudioPanel` & `App`: Formatted Markdown chat, Pending Review Banner (surfaces both Chat and external MCP edits via SSE), `Loop Bars` passage isolation, draggable Arrangement/Dock split pane, full DAW keyboard shortcuts (`Space`, `L`, `A`/`B`, `S`, `D`, `1`–`4`, `Ctrl+Z`, `Ctrl+S`, `?`).
- [x] **Phase 6 — End-to-End Live Verification**: Verified full stack (`amartrack-engine` + `server` + built `web/dist`), live WAV mix rendering, AI Co-Producer chat transaction & A/B WAV serving, note preview synthesis, `.tracktionedit` save/list, and transaction revert.

### Next Recommended Enhancements (Roadmap)
- [ ] Selective/revision-guarded revert & note-range read/patch tools for external MCP agents (Codex / Claude Code)
- [ ] Passage-scoped fast A/B rendering for long arrangements
