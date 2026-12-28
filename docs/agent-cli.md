# Amartrack CLI and JavaScript SDK

Build the server with `npm run build:server` and start Amartrack as usual. The CLI connects directly to the running Tracktion engine. It defaults to `http://127.0.0.1:48080`. Set `AMARTRACK_ENGINE_URL` or pass `--engine-url URL` for another instance. The browser and the CLI share that engine’s session.

```sh
npm run --silent cli -- --help
npm run --silent cli -- health
npm run --silent cli -- inspect
npm run --silent cli -- operations
```

Use `--silent` to suppress npm’s command banner, or invoke `node server/dist/cli/main.js` directly. The CLI writes one JSON value to stdout for each successful command. Errors produce a JSON error object on stderr and exit with status 1. Help prints plain text.

## Inspect and edit

`inspect` and `session` return the full engine session and transaction history, including MIDI note IDs, pitches, starts, lengths, and velocities. `tracks`, `clips`, and `notes` return the session revision alongside the requested data. IDs are stable identifiers from the outputs of those commands.

```sh
npm run --silent cli -- tracks
npm run --silent cli -- clips --track TRACK_ID --start 8 --end 16
npm run --silent cli -- notes --clip CLIP_ID --start 8 --end 16
npm run --silent cli -- call updateNote '["CLIP_ID","NOTE_ID",{"velocity":82}]'
npm run --silent cli -- call quantizeClip '["CLIP_ID",0.25,0.6]'
```

The `operations` command lists supported method names and their ordered arguments. A `?` marks an optional argument. Omit trailing optional arguments or use `null` in their slots to accept defaults while providing later arguments. Use `call OP -` to read the JSON array from stdin. The mutation catalog includes session settings, tracks, MIDI and audio clips, individual MIDI notes, plugins, markers, and undo and redo. JSON object arguments use the engine field names. MIDI notes use `pitch`, `startBeat`, `lengthBeats`, and `velocity`, with `id` on existing notes.

### Beat coordinates

- Arrangement coordinates use zero-based absolute quarter-note beats. `--start`, `--end`, clip `startBeat`, `splitBeat`, and `targetStartBeat` use this coordinate system. Fractional beats are valid. At 4/4, bar 1 starts at beat 0 and bar 2 at beat 4.
- MIDI `startBeat` is the position in the clip’s source sequence and is the coordinate used by note mutations. For `notes`, `clipStartBeat` is the note’s position relative to the displayed clip’s left edge. It equals the sequence `startBeat` minus the MIDI clip’s `contentOffsetBeats` and can be negative after a trim. `timelineStartBeat` adds the arrangement position of the clip. `timelineEndBeat` adds the note’s duration. Positions are based on the engine’s serialized beat precision. Older engines without `contentOffsetBeats` are treated as having zero offset.
- Inspection ranges are half-open, `[start, end)`. Begin defaults to 0 and an omitted end is unbounded. `tracks` with a beat range shows matching clips and drops tracks without matches unless their ID is explicitly requested. `clips` keeps complete clip objects. `notes` selects source notes whose note intervals overlap both the visible clip and the requested range. Their returned coordinates retain the original note boundaries. With no range, all source notes are returned, including source notes hidden by the clip boundaries. The CLI reports source notes once, without expanding playback loop repetitions.
- `render` uses absolute arrangement beats. With `--end` omitted, the engine uses the session end. The engine can extend very short requests to its minimum render duration.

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

`transaction({ title, actor, prompt }, callback)` defaults to actor `agent`. It begins an engine transaction, commits after the callback resolves, and returns the commit response plus `result`. A rejected callback or failed commit triggers an abort attempt. Allow operation failures to reach the wrapper and await edits sequentially before returning. Session replacement, saving, undo, redo, review actions, and manual transaction lifecycle calls belong outside the callback. Scripts run as ordinary local Node.js code with that process’s access. Run modules you trust.

Transactions use the engine’s shared session. Arrange exclusive editing while a script runs. Rollback restores the engine snapshot and provides no isolation from another client’s edits or from filesystem side effects. If a connection fails during commit, check `inspect` and `history` before retrying to determine the state the engine reached.

## Audition, review, and save

```sh
npm run --silent cli -- render ./section.wav --start 8 --end 16
npm run --silent cli -- render ./track.wav --track TRACK_ID --start 8 --end 16
npm run --silent cli -- history
npm run --silent cli -- render ./before.wav --transaction TRANSACTION_ID --version before
npm run --silent cli -- render ./after.wav --transaction TRANSACTION_ID --version after
npm run --silent cli -- accept TRANSACTION_ID
npm run --silent cli -- revert TRANSACTION_ID
npm run --silent cli -- saved
npm run --silent cli -- save /absolute/engine/path/session.tracktionedit
npm run --silent cli -- load /absolute/engine/path/session.tracktionedit
```

Use `hasBeforeAudio` and `hasAfterAudio` from `history` to check which transaction WAVs are cached. Choose `accept` to keep a change or `revert` to restore its before state. Revert requires the transaction’s after revision to still be current. The browser can review the same history. Render destinations are local to the CLI. Save and load paths are absolute paths on the engine host. `save` with no path uses the engine’s sessions directory. Loading replaces the open session and clears its in-memory review and undo history.

## Cues from the musician

The musician never chats with you. They mark spots in the web studio (a bar range on a track or the whole song), write what they want there, and record or drop in samples. These arrive as cues, which the CLI reads from the studio server (`AMARTRACK_SERVER_URL`, default `http://127.0.0.1:48090`).

```sh
npm run --silent cli -- cues                 # open and in-progress cues
npm run --silent cli -- cues --all           # include resolved cues
npm run --silent cli -- cue-ack CUE_ID       # tell the musician you're on it
npm run --silent cli -- cue-done CUE_ID "Added a counter-melody in bars 5–7"
```

Each cue has `text`, `kind` (`note` or `sample`), optional `trackId`/`clipId`, and a `startBeat`/`endBeat` range in absolute beats. A `sample` cue points at a freshly recorded or imported audio clip to fit into the song. Workflow: poll `cues`, `cue-ack`, make the change in one titled transaction, `render` to listen, then `cue-done` with a short note. The musician sees status and your note on the cue, plus a review card with A/B audio for the change.
