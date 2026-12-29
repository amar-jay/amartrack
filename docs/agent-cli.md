# Amartrack CLI and JavaScript SDK

Build the server with `npm run build:server` and start Amartrack as usual. The CLI connects directly to the running Tracktion engine. It defaults to `http://127.0.0.1:48080`. Set `AMARTRACK_ENGINE_URL` or pass `--engine-url URL` for another instance. The browser and the CLI share that engine’s session.

```sh
npm run --silent cli -- --help
npm run --silent cli -- health
npm run --silent cli -- inspect
npm run --silent cli -- operations
```

Use `--silent` to suppress npm’s command banner, or invoke `node server/dist/cli/main.js` directly. The CLI writes one JSON value to stdout for each successful command. Errors produce a JSON error object on stderr and exit with status 1. Help prints plain text. Errors the engine can classify carry a `code`, and conflicts also include the session `status`:

| `code` | Meaning | What to do |
| --- | --- | --- |
| `unsaved_changes` | Replacing the session would discard unsaved work | `save` first, or ask the musician; `--force` only if they agreed |
| `transaction_active` | A transaction is open; the session cannot be replaced | Wait for it to finish |
| `transaction_locked` | Another client's transaction owns the session | Wait, re-check `status`, then retry |
| `revision_conflict` | The session changed since the revision you passed | Re-inspect, rebuild your edit, retry |
| `render_failed` | The engine could not render the requested audio | Check the range and track IDs in the message |
| `invalid_argument` | Unknown field, wrong type, bad JSON, or an impossible value (e.g. an offset past the source end) | Fix the request; nothing was changed |

## The session belongs to the musician

The open session is the musician's work. The engine protects it:

- **Autosave.** Every change is mirrored to `.amartrack/autosave/current.tracktionedit`. When the engine (or its container) restarts, it restores that session instead of loading a template.
- **Replacement guard.** `load`, `newSession` and `loadTemplate` are refused with `unsaved_changes` when the open session has edits that were not saved. `--force` (or `{"force": true}`) replaces it anyway, after writing a recovery copy to `sessions/.recovery/`; the path comes back as `backupPath`. Never force a replacement unless the musician asked for it. To build something new, use a separate engine instance (`--engine-url`).
- **Status.** `status` (also included in `health`) reports `revision`, `dirty` (unsaved changes), `filePath` and `lock`, the active transaction if any.

```sh
npm run --silent cli -- status
```

## Inspect and edit

`inspect` and `session` return the full engine session and transaction history, including MIDI note IDs, pitches, starts, lengths, and velocities. `tracks`, `clips`, and `notes` return the session revision alongside the requested data. IDs are stable identifiers from the outputs of those commands.

```sh
npm run --silent cli -- tracks
npm run --silent cli -- clips --track TRACK_ID --start 8 --end 16
npm run --silent cli -- notes --clip CLIP_ID --start 8 --end 16
npm run --silent cli -- call updateNote '["CLIP_ID","NOTE_ID",{"velocity":82}]'
npm run --silent cli -- call quantizeClip '["CLIP_ID",0.25,0.6]'
```

`operations --schema` adds the fields of every object argument as JSON Schema, fetched from the engine (`note` describes a MIDI note). The engine rejects unknown fields and wrong types with `invalid_argument` instead of ignoring them. Add `--dry-run` to `call` to validate and simulate a write: the engine runs it, returns the result with `"dryRun": true`, and restores the session exactly. The SDK equivalent is `studio.dryRun = true`.

```sh
npm run --silent cli -- operations --schema
npm run --silent cli -- call updateClip '["CLIP_ID",{"offsetSeconds":3.2,"gainDb":-4}]' --dry-run
```

The `operations` command lists supported method names and their ordered arguments. A `?` marks an optional argument. Omit trailing optional arguments or use `null` in their slots to accept defaults while providing later arguments. Use `call OP -` to read the JSON array from stdin. The mutation catalog includes session settings, tracks, MIDI and audio clips, individual MIDI notes, plugins, markers, and undo and redo. JSON object arguments use the engine field names. MIDI notes use `pitch`, `startBeat`, `lengthBeats`, and `velocity`, with `id` on existing notes.

### Effects

`addPlugin TRACK_ID TYPE` inserts an effect before the track's fader. Types: `eq`, `compressor`, `reverb`, `delay`, `chorus`, `phaser`, `lowpass`, `highpass`, `pitchshift`, `impulse_response`, `deesser`, and the preset `vocal_chain`. Each plugin's `parameters` (with `id`, `min`, `max`, current `value` and `label`) appear on the track; set them with `updatePlugin` and automate them with `setAutomation` (`plugin/<pluginId>/<paramId>`). Unknown parameter IDs are rejected with the list of valid ones.

```sh
npm run --silent cli -- call addPlugin '["VOX_ID","vocal_chain"]'
npm run --silent cli -- call updatePlugin '["VOX_ID","PLUGIN_ID",{"parameters":{"threshold":0.2,"ratio":0.75}}]'
npm run --silent cli -- call addPlugin '["VOX_DOUBLE_ID","pitchshift"]'
npm run --silent cli -- call updatePlugin '["VOX_DOUBLE_ID","PLUGIN_ID",{"parameters":{"semitones up":12}}]'
npm run --silent cli -- call updatePlugin '["VOX_ID","REVERB_ID",{"impulseResponse":"hall"}]'
```

- `vocal_chain` adds, in order: a high-pass at 90 Hz, a compressor (3:1 at -18 dB, 8 ms attack, 120 ms release, +4 dB makeup), an EQ (−2.5 dB low shelf at 250 Hz, +2.5 dB at 3.2 kHz, +2 dB high shelf at 11 kHz), a de-esser (6.5 kHz, -28 dB, up to 8 dB) and a plate convolution reverb at 18% mix. The response lists the five plugins so you can tune them. For pitch correction see `tune` below.
- `highpass` is the filter plugin in high-pass mode (100 Hz by default). Filter plugins report `mode`; switch with `{"mode":"lowpass"|"highpass"}`.
- `pitchshift` transposes the track's audio (`semitones up`, -12..12-ish range from its parameters) using SoundTouch. Duplicate a vocal to another track and shift it for octave or harmony doubles; for one clip, `pitchSemitones` on the clip also works.
- `impulse_response` is a convolution reverb. It starts with the generated `room` impulse; `{"impulseResponse": "room" | "plate" | "hall"}` swaps in another generated impulse, or pass an absolute engine path to a WAV impulse. The impulse is stored inside the session. Parameters: `mix` (0 dry … 1 wet), `gain`, low/high cut and filter Q.
- Compressor parameters use Tracktion's units: `threshold` is linear gain (0.01..1; -18 dB ≈ 0.126) and `ratio` is `1 - 1/ratio` (3:1 = 0.667); read `label` for the human-readable value.

### Buses and sends

A bus is a return track that several tracks feed through sends. Use one for a shared vocal reverb or delay, so a lead and its doubles sit in the same space.

```sh
npm run --silent cli -- call addTrack '[{"name":"Vocal Reverb","type":"bus"}]'                   # -> track.id, track.bus
npm run --silent cli -- call addPlugin '["BUS_ID","impulse_response"]'
npm run --silent cli -- call updatePlugin '["BUS_ID","REVERB_ID",{"impulseResponse":"plate","parameters":{"mix":1}}]'
npm run --silent cli -- call addSend '["LEAD_ID","BUS_ID",{"levelDb":-8}]'
npm run --silent cli -- call addSend '["DOUBLE_ID","BUS_ID",{"levelDb":-12,"preFader":true}]'
npm run --silent cli -- call updatePlugin '["LEAD_ID","SEND_ID",{"levelDb":-4}]'
npm run --silent cli -- call setAutomation '["LEAD_ID",{"target":"plugin/SEND_ID/send level","points":[{"beat":60,"value":-30},{"beat":64,"value":0}]}]'
```

- `addTrack` with `type: "bus"` creates the return (up to 32 buses); tracks report `bus` (the bus number, or null). Put effects on the bus at 100% wet (`mix: 1` on `impulse_response`, `wet level` 1 / `dry level` 0 on `reverb`).
- `addSend(trackId, busTrackId, {levelDb = -12, preFader = false})` adds a send, listed in the track's `plugins` as `type: "send"` with `busTrackId`, `levelDb` and `preFader`. Post-fader sends follow the track's volume; pre-fader sends don't. A track sends to a bus once; sends from bus tracks are not supported (no feedback loops).
- Change a send with `updatePlugin` (`levelDb`, `preFader`), automate `plugin/<sendId>/send level` in dB (a "throw": push the send up on one word), remove it with `removePlugin`. Deleting a bus removes the sends that fed it.
- The full mix includes buses. A `--track` render includes only the listed tracks, so to hear a track with its reverb, list both: `render out.wav --track LEAD_ID,BUS_ID`. A bus rendered alone is silent.

### Audio regions

An audio clip plays a region of its source file: `offsetSeconds` (alias `sourceStartSeconds`) is the source position at the clip's left edge, and `sourceEndSeconds` is where the region ends. `addAudioClip` accepts the region with the clip, so a chop is created in one step with no intermediate wrong region:

```sh
npm run --silent cli -- call addAudioClip '["TRACK_ID",{"name":"Chop 3","sourceFile":"/abs/reel.wav","startBeat":16,"sourceStartSeconds":12.4,"sourceEndSeconds":13.9,"gainDb":-3,"fadeOutBeats":0.25}]'
```

With `lengthBeats` omitted, the clip length follows the region (and `speedRatio`). An offset or end past the source length is an error. `duplicateClip` copies the complete clip (region, gain, fades, pitch, speed, mute, MIDI content offset and notes) with fresh IDs. `updateClip` with `{"reverse": true}` plays the region backwards. It writes a reversed copy of the source to `assets/audio/reversed/` (the original is never modified), records it as `reversedFrom`, and remaps the offset so the same passage is heard backwards; `{"reverse": false}` restores the original. Each audio clip reports `sourceDurationSeconds`, `sourceEndSeconds` and `peaks` for the region it actually plays.

### Automation

Volume, pan and every plugin parameter can follow a curve over the arrangement. `automation TRACK_ID` lists the targets on a track with their units, ranges, current value and points:

```sh
npm run --silent cli -- automation TRACK_ID
npm run --silent cli -- call setAutomation '["TRACK_ID",{"target":"volume","points":[{"beat":0,"value":-24},{"beat":16,"value":-6,"curve":0.4}]}]'
npm run --silent cli -- call setAutomation '["TRACK_ID",{"target":"plugin/PLUGIN_ID/PARAM_ID","points":[{"beat":32,"value":0.2},{"beat":48,"value":0.9}]}]'
npm run --silent cli -- call setAutomation '["TRACK_ID",{"target":"pan","points":[]}]'     # clear the lane
```

| `target` | `value` unit |
| --- | --- |
| `volume` | dB, -60 to +6 |
| `pan` | -1 (left) to 1 (right) |
| `plugin/<pluginId>/<paramId>` | the parameter's own `min`..`max` (from `automation`, or the plugin's `parameters`) |

`points` are `{beat, value, curve}` in absolute beats; `curve` (-1..1, default 0 = linear) shapes the segment toward the next point. `setAutomation` replaces the whole lane, sorts the points by beat, and rejects values outside the range. While a lane has points, it overrides the static setting (`updateTrack` `volumeDb`/`pan`, or `updatePlugin` `parameters`). Tracks list their non-empty lanes in `automation`, renders include them, and review cards report them. SDK: `studio.getAutomation(trackId)`, `studio.setAutomation(trackId, { target, points })`.

### Bounce and collect

`bounce` renders a range (the mix, or `trackIds`) to a new WAV in `assets/audio/bounces/`, with a provenance sidecar (`.json`: session, revision, range, tracks, tempo). With `targetTrackId` it also places the bounce as a clip at `placeAtBeat` (default `startBeat`); that part is an edit and goes into the review history. The sources are never changed. Use it to print a passage before resampling (chop, reverse, pitch) the result.

```sh
npm run --silent cli -- call bounce '[{"startBeat":32,"endBeat":40,"trackIds":["KEYS_ID"],"name":"Keys print","targetTrackId":"SAMPLER_TRACK_ID","placeAtBeat":64}]'
npm run --silent cli -- collect --zip
npm run --silent cli -- collect /app/.amartrack/exports/my-song-bundle
```

`collect` copies the edit and every referenced media file into a bundle (default `exports/<name>-<time>/` in the workspace): `media/<hash>-<file>` with relative paths in the edit, plus `manifest.json` (asset paths, original paths, SHA-256, sizes). It then checks that every reference resolves inside the bundle. `ok` means the bundle was written; `complete` is false if a referenced file was `missing` (it is listed). `--zip` also writes `<directory>.zip`. Paths are engine-side. `save` to a different directory now rewrites relative media references so the saved edit still finds its audio.

### Beat coordinates

- Arrangement coordinates use zero-based absolute quarter-note beats. `--start`, `--end`, clip `startBeat`, `splitBeat`, and `targetStartBeat` use this coordinate system. Fractional beats are valid. At 4/4, bar 1 starts at beat 0 and bar 2 at beat 4.
- MIDI `startBeat` is the position in the clip’s source sequence and is the coordinate used by note mutations. For `notes`, `clipStartBeat` is the note’s position relative to the displayed clip’s left edge. It equals the sequence `startBeat` minus the MIDI clip’s `contentOffsetBeats` and can be negative after a trim. `timelineStartBeat` adds the arrangement position of the clip. `timelineEndBeat` adds the note’s duration. Positions are based on the engine’s serialized beat precision. Older engines without `contentOffsetBeats` are treated as having zero offset.
- Inspection ranges are half-open, `[start, end)`. Begin defaults to 0 and an omitted end is unbounded. `tracks` with a beat range shows matching clips and drops tracks without matches unless their ID is explicitly requested. `clips` keeps complete clip objects. `notes` selects source notes whose note intervals overlap both the visible clip and the requested range. Their returned coordinates retain the original note boundaries. With no range, all source notes are returned, including source notes hidden by the clip boundaries. The CLI reports source notes once, without expanding playback loop repetitions.
- `render` uses absolute arrangement beats. With `--end` omitted, the engine uses the session end. An empty range or an unknown track ID is an error.

### Compact responses

Writes return the full session by default. Add `--compact` to `call` (SDK: `studio.compact = true`, HTTP: `?compact=1` or `X-Amartrack-Compact: 1`) to get `{ok, revision, …}` plus the operation's own result (`clip`, `track`, `lane`, `transaction`…) without `session` and `history`. Long scripts building many clips should use it, and read state explicitly with `tracks`, `clips` or `notes` when needed.

## Run a JavaScript edit

Save the following as `adjust-velocity.mjs`. The module’s default export receives a connected `Amartrack` SDK and an array of script arguments. Its return value becomes the CLI’s JSON result. Use `console` for diagnostic output, which the CLI redirects to stderr.

```js
export default async function (studio, [clipId]) {
  if (!clipId) throw new Error('Provide a MIDI clip ID');
  const change = await studio.transaction({ title: 'Soften loud MIDI notes' }, async (edit) => {
    const { notes } = await edit.inspectNotes({ clipId });
    const loudNotes = notes.filter((note) => note.velocity > 110);
    for (const note of loudNotes) {
      await edit.updateNote(clipId, note.id, { velocity: 110 });
    }
    return { updated: loudNotes.length };
  });
  return { transaction: change.transaction, ...change.result };
}
```

```sh
npm run --silent cli -- run ./adjust-velocity.mjs -- CLIP_ID
```

You can use the same SDK directly from another Node.js module with `import { Amartrack } from './server/dist/cli/sdk.js'` and `new Amartrack()`. Resolve the import path relative to that module. The SDK exposes the mutation names in `operations`, plus `getSession()`, `inspectTracks()`, `inspectClips()`, `inspectNotes()`, `getHistory()`, `acceptTransaction(id)`, `revertTransaction(id)`, `listSavedSessions()`, `saveSession(path)`, `loadSession(path)`, `renderWav(path, options)`, and `renderTransactionWav(path, id, version)`.

`transaction({ title, actor, prompt, expectedRevision }, callback)` defaults to actor `agent`. With `expectedRevision`, the transaction only begins if the session is still at the revision you inspected (`revision_conflict` otherwise). It begins an engine transaction, commits after the callback resolves, and returns the commit response plus `result`. A rejected callback or failed commit triggers an abort attempt. Allow operation failures to reach the wrapper and await edits sequentially before returning. Session replacement, saving, undo, redo, review actions, and manual transaction lifecycle calls belong outside the callback. Scripts run as ordinary local Node.js code with that process’s access. Run modules you trust.

A transaction owns the session while it is open. Begin returns a `transactionToken`, which the SDK sends with every request inside the callback. Writes, commit and abort from any other client, including the musician's browser, are rejected with `transaction_locked` until it finishes, so keep transactions short. Playhead and loop changes are not locked. Rollback restores the engine snapshot; it cannot undo filesystem side effects. If a connection fails during commit, check `status` and `history` before retrying. A transaction abandoned by a crashed script can be cleared with `call abortTransaction '[{"force":true}]'`.

For single calls outside a transaction, `call OP ARGS --expect-revision N` rejects the write unless the session is still at revision `N`. Revisions increase across session replacement, so a stale number never matches a different session.

## Listen

Every render writes a WAV and returns `stats` measured from it, so you have numbers alongside what you hear:

```sh
npm run --silent cli -- render ./section.wav --start 8 --end 16
npm run --silent cli -- render ./drums-bass.wav --track DRUMS_ID,BASS_ID --start 8 --end 16 --window 0.5
npm run --silent cli -- stems ./stems --start 8 --end 16
```

`stats` contains `durationSeconds`, `peakDbfs`, `rmsDbfs`, `clippedSamples` (samples at full scale), `silent` (whole file below -60 dBFS), `leadingSilenceSeconds`, `trailingSilenceSeconds`, and `windowRmsDbfs`, the RMS of each `--window` seconds (default 1) to show the level over time. `-144` stands for digital silence. `--track` renders only those tracks, including muted ones. Without it, the mix honours mute and solo. `stems` writes one WAV per track to the directory. A render that fails returns `render_failed`; it never returns a silent file in place of audio. In scripts, use `studio.renderWav(path, { startBeat, endBeat, trackIds, windowSeconds })` and `studio.renderStems(dir, options)`.

### Pitch and sibilance

`pitch` reads the pitch of a monophonic part (a vocal, a lead line) and finds sibilance, so you can check intonation and the de-esser with numbers as well as by ear:

```sh
npm run --silent cli -- pitch --clip VOCAL_CLIP_ID                  # the clip's source audio, before effects
npm run --silent cli -- pitch --track VOX_ID --start 32 --end 48    # the rendered track, after its effects
```

- `pitch.notes`: sung notes (at least 60 ms) with `startBeat`/`endBeat` (absolute beats), `note` (e.g. `A3`), `cents` (median offset from that semitone; + is sharp), `centsSpread` (interquartile spread: wobble or vibrato), `inKey`, and `keyNote`/`centsFromKeyNote` relative to the session key.
- `pitch.summary`: `medianAbsCents`, `framesWithin20CentsPct`, `medianAbsCentsFromKey`, `notesOutOfKey`, `voicedSeconds`, `key`.
- `pitch.contour`: `[beat, midi]` every 50 ms, with `null` where unvoiced. Fractional MIDI: 57.25 is A3 25 cents sharp.
- `sibilance.events`: `{startBeat, endBeat, peakHighBandDb}` where energy above 5 kHz dominates a loud signal; `count` and `loudestHighBandDb` summarise. Compare before and after a de-esser on the track render.

Tracking is YIN, for one voice at a time from 70 Hz to 1 kHz; chords and dense mixes give unreliable notes. The clip form is the most accurate for intonation. At most 10 minutes per call.

### Pitch correction

`updateClip` with `tune` corrects the intonation of an audio clip offline. It analyses the original take, builds a correction curve toward the target notes, and pitch-shifts the clip's region (SoundTouch, latency-compensated, so timing is unchanged). The result is a new asset in `assets/audio/tuned/` with a `.json` report beside it; the original take is never modified, re-tuning always starts from it, and `{"tune": false}` restores it.

```sh
npm run --silent cli -- pitch --clip CLIP_ID                                              # listen and read first
npm run --silent cli -- call updateClip '["CLIP_ID",{"tune":{}}]'                          # snap to the session key, keep vibrato
npm run --silent cli -- call updateClip '["CLIP_ID",{"tune":{"strength":0.6,"retuneMs":80}}]'   # gentler
npm run --silent cli -- call updateClip '["CLIP_ID",{"tune":{"notes":[{"startBeat":33.5,"note":"E4"}],"onlyListedNotes":true}}]'
npm run --silent cli -- call updateClip '["CLIP_ID",{"tune":false}]'                       # back to the original
npm run --silent cli -- pitch --clip CLIP_ID                                              # verify
```

| Option | Default | Meaning |
| --- | --- | --- |
| `scale` | `key` | Targets: the nearest note in the session key (`keyRoot`/`keyScale`), or `chromatic` (nearest semitone) |
| `strength` | 1 | 0..1 fraction of the distance to the target (0.5 halves each error) |
| `preserveVibrato` | true | Shift each note by one amount (its median to the target), keeping vibrato and slides. `false` flattens pitch toward the target frame by frame (the hard-tune sound) |
| `retuneMs` | 40 | How quickly the correction reaches its target at note changes; 0 is instant |
| `notes` | [] | Per-note targets `[{startBeat, endBeat?, note: "E4" \| midi}]`; a sung note overlapping `startBeat..endBeat` goes to that pitch (any interval up to an octave). Use beats from `pitch` |
| `onlyListedNotes` | false | Correct only the notes in `notes`, leave the rest as sung |

Automatic targets move a note at most one semitone; listed notes can move further. The clip reports `tuned`, `tunedFrom` and `tune` (`settings`, plus `corrections`: `{startBeat, endBeat, from, fromCents, to, shiftCents, listed}` per note). Tuning works on one voice; un-reverse a clip before tuning it, and remove tuning before reversing. `addAudioClip` also accepts `tune` to import a take already corrected.

### De-esser

`addPlugin TRACK_ID deesser` adds a split-band de-esser: a 4th-order crossover at `frequency` (3–12 kHz, default 6.5 kHz) and gain reduction on the band above it only, driven by that band's level over `threshold` (dB, default -28) at 4:1, limited to `range` (dB, default 8). With `range` 0 it is transparent. `vocal_chain` includes one after the EQ. Find the sibilant frequency and threshold from `pitch` sibilance events on the track render; aim to lower `peakHighBandDb` by 4–8 dB without dulling the voice.

## Review and save

```sh
npm run --silent cli -- history
npm run --silent cli -- render ./before.wav --transaction TRANSACTION_ID --version before
npm run --silent cli -- render ./after.wav --transaction TRANSACTION_ID --version after
npm run --silent cli -- accept TRANSACTION_ID
npm run --silent cli -- revert TRANSACTION_ID
npm run --silent cli -- saved
npm run --silent cli -- save /absolute/engine/path/session.tracktionedit
npm run --silent cli -- load /absolute/engine/path/session.tracktionedit
```

Each grouped transaction has an `audition` describing its A/B:

```json
"audition": {
  "scope": "passage",
  "startBeat": 4, "endBeat": 20,
  "changedStartBeat": 9, "changedEndBeat": 10,
  "songEndBeat": 32,
  "before": { "startSeconds": 2.727, "endSeconds": 13.636 },
  "after":  { "startSeconds": 2.727, "endSeconds": 13.636 },
  "passageAvailable": true
}
```

On commit the engine renders only the bars that changed, with one bar of lead-in and two after (for tails), aligned to bar lines, so committing a small edit costs a few seconds of audio rather than two full songs. The passage covers changed notes when only notes changed, or the changed clips otherwise. `scope` is `song` when the change is track-wide (level, pan, mute, plugins, automation), changes tempo or meter, or spans most of the song (`reason` says which); it is `none` when nothing audible changed (markers, names). Fetch the audio with `--scope`:

```sh
npm run --silent cli -- render ./b-passage.wav --transaction TX --version after --scope passage   # starts at audition.startBeat
npm run --silent cli -- render ./b-song.wav --transaction TX --version after                      # full song from beat 0 (default)
```

Passage WAVs start at `startBeat` (`before.startSeconds`/`after.startSeconds` in each version's own time). Full-song WAVs start at beat 0 and run to `songEndBeat` in both versions, so they align; they're rendered on first request and then cached. `hasBeforeAudio`/`hasAfterAudio` mean the version can be fetched. Choose `accept` to keep a change or `revert` to undo it.

### Selective revert

`revert TX` undoes only that transaction's changes and keeps everything done since, so it works on any transaction in `history`, not just the latest. For each track, clip, note, plugin, marker and session setting the transaction touched, the engine compares three states: before the transaction, after it, and now. If the entity is still exactly as the transaction left it, it is restored, deleted (if the transaction added it) or recreated with its original ID (if the transaction removed it). The result commits as a new transaction titled `Revert: <title>`, with its own diff and passage A/B; the original is marked `reverted`.

The revert is refused (`revert_conflict`, HTTP 409) and nothing changes when any of these hold:

- something the transaction changed was edited, deleted or recreated afterwards (a different note in the same clip doesn't count);
- something was added later inside an item the transaction created (e.g. notes in its clip);
- a recreated or restored clip or note would overlap a clip, or a same-pitch note, added later on the same track/clip;
- the transaction changed tempo or meter and later edits exist.

Each conflict lists `id`, `kind`, `reason`, the `before`/`after`/`current` values, and `changedBy` (the later transactions that touched it). Preview first with `--dry-run`, which returns the same verdict, the `plan` (`delete`/`recreate`/`restore` per entity) and, when applicable, the would-be `transaction` with its `audition`, without changing the session:

```sh
npm run --silent cli -- revert TRANSACTION_ID --dry-run
npm run --silent cli -- revert TRANSACTION_ID
```

To resolve a conflict, revert the later transaction first, or make a fresh edit that restores what you want. The browser can review the same history. Render destinations are local to the CLI. Save and load paths are absolute paths on the engine host. `save` with no path uses the engine’s sessions directory. Loading replaces the open session and clears its in-memory review and undo history; it is refused when the open session is unsaved (see above).

## Cues from the musician

The musician never chats with you. They mark spots in the web studio (a bar range on a track or the whole song), write what they want there, and record or drop in samples. These arrive as cues, which the CLI reads from the studio server (`AMARTRACK_SERVER_URL`, default `http://127.0.0.1:48090`, or `--server-url`).

```sh
npm run --silent cli -- cue-next --wait 300 --ack --listen ./listen   # block until a cue arrives, claim it, render its passage
npm run --silent cli -- cue CUE_ID --listen ./listen                  # context for a specific cue
npm run --silent cli -- cues --all                                    # every cue, including resolved ones
npm run --silent cli -- cue-done CUE_ID "Added a counter-melody in bars 5–7" --transaction TRANSACTION_ID
```

Each cue has `text`, `kind` (`note` or `sample`), optional `trackId`/`clipId`, and a `startBeat`/`endBeat` range in absolute beats. A `sample` cue points at a freshly recorded or imported audio clip to fit into the song. A `note` cue marked over a single recorded clip also carries that `clipId`, so requests like “Tune this take, keep it natural” or “Tame the harsh S’s” (one-tap presets in the studio) come with the take to work on: use `pitch --clip`, `tune`, the `deesser`, or a bus send as fits. `cue` and `cue-next` return the cue with its context:

- `revision`: pass it as `expectedRevision` to your transaction so a musician edit in the meantime is caught.
- `range`: `startBeat`/`endBeat`, the 1-based `bars`, `seconds`, and `wholeSong`. Without a range, a clip cue uses the clip's span.
- `track`: the marked track's name, instrument, level and plugin types.
- `sampleClip`: the referenced clip with its source region.
- `clips`: every clip overlapping the range, with note counts and pitch ranges for MIDI, and source regions for audio.
- `listen` (with `--listen DIR`): renders of the passage, the full mix plus each cue track, with audio stats.

`cue-next --wait SECONDS` (up to 300) blocks until an open cue exists and returns `{"cue": null}` on timeout, so a loop never needs to poll quickly. `--ack` marks it seen so the musician knows you're on it. `cue-done --transaction` links the cue to the change that answers it (repeat for several), so the musician can audition that review card from the cue.

The loop:

```js
export default async function (studio) {
  for (;;) {
    const { cue } = await studio.cues.next(300);
    if (!cue) continue;
    await studio.cues.update(cue.id, { status: 'seen' });
    const brief = await studio.cueBrief(cue, './listen');
    const change = await studio.transaction(
      { title: `Cue: ${cue.text.slice(0, 40)}`, prompt: cue.text, expectedRevision: brief.revision },
      async (edit) => { /* listen to brief.listen, then edit */ },
    );
    await studio.cues.update(cue.id, { status: 'done', agentNote: '…', transactionId: change.transaction.id });
  }
}
```
