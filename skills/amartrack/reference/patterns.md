# Amartrack script patterns

Each pattern is an ES module for `amartrack run ./file.mjs -- ARGS`. The default export receives a connected SDK (`studio`) and the script arguments; its return value is printed as JSON, and `console` output goes to stderr. Adapt them: change the musical logic, keep the structure (inspect → transaction with `expectedRevision` → check).

Inside `studio.transaction(..., async (edit) => {...})`, call edits on `edit` and await them one at a time. Its return value comes back as `change.result`, and `change.transaction.id` is the review card.

## 1. The cue loop

Runs until stopped. Fill in `respond()` with the musical work for each cue, or handle cues one at a time from the shell with `amartrack cue-next --wait 300 --ack --listen ./listen`.

```js
export default async function (studio) {
  for (;;) {
    const { cue } = await studio.cues.next(300); // blocks up to 5 minutes
    if (!cue) continue;
    await studio.cues.update(cue.id, { status: 'seen' });
    const brief = await studio.cueBrief(cue, './listen'); // context + passage renders with stats
    try {
      const { note, transactionId } = await respond(studio, cue, brief);
      await studio.cues.update(cue.id, { status: 'done', agentNote: note, transactionId });
    } catch (error) {
      console.error(`Cue ${cue.id}: ${error.message}`);
      await studio.cues.update(cue.id, { status: 'open', agentNote: `Couldn't finish: ${error.message}` });
    }
  }
}

async function respond(studio, cue, brief) {
  const change = await studio.transaction(
    { title: `Cue: ${cue.text.slice(0, 48)}`, prompt: cue.text, expectedRevision: brief.revision },
    async (edit) => {
      // musical work for brief.range on brief.track / brief.clips
      return {};
    },
  );
  return { note: 'What changed, in one sentence', transactionId: change.transaction.id };
}
```

## 2. Patch notes in a range (thin out a part)

Edits existing notes instead of replacing the clip: drops every other off-beat 16th in a range and softens what's left.

```js
export default async function (studio, [clipId, start, end]) {
  const startBeat = Number(start), endBeat = Number(end);
  const { revision } = await studio.status();
  const { notes } = await studio.inspectNotes({ clipId, startBeat, endBeat });

  const isOffSixteenth = (n) => Math.abs((n.timelineStartBeat * 4) % 2 - 1) < 0.01;
  const remove = notes.filter(isOffSixteenth).filter((_, i) => i % 2 === 0);
  const keep = notes.filter((n) => !remove.includes(n));

  const change = await studio.transaction(
    { title: 'Thinner hats', prompt: `Thin the part in beats ${startBeat}–${endBeat}`, expectedRevision: revision },
    async (edit) => {
      if (remove.length) await edit.deleteNotes(clipId, remove.map((n) => n.id));
      for (const n of keep) await edit.updateNote(clipId, n.id, { velocity: Math.max(1, Math.round(n.velocity * 0.85)) });
      return { removed: remove.length, softened: keep.length };
    },
  );
  return { transaction: change.transaction.id, ...change.result };
}
```

## 3. Add a part that fits (counter-melody in key)

Reads the session's key and the existing chords under the range, then writes notes from the scale.

```js
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10] };

export default async function (studio, [trackId, start, bars = '4']) {
  const { session } = await studio.getSession();
  const startBeat = Number(start), bpb = session.timeSigNumerator, lengthBeats = Number(bars) * bpb;
  const scale = (SCALES[session.keyScale] ?? SCALES.minor).map((s) => (s + session.keyRoot) % 12);
  const inKey = (p) => scale.includes(((p % 12) + 12) % 12);

  // Pitches already sounding in the range, to stay clear of them.
  const { notes: under } = await studio.inspectNotes({ startBeat, endBeat: startBeat + lengthBeats });
  const occupied = new Set(under.map((n) => n.pitch));

  const pool = []; for (let p = 72; p <= 88; p++) if (inKey(p) && !occupied.has(p)) pool.push(p);
  const notes = [];
  for (let beat = 0; beat < lengthBeats; beat += 1.5) {
    const pitch = pool[(beat * 2) % pool.length | 0];
    notes.push({ pitch, startBeat: beat, lengthBeats: 1, velocity: 70 + ((beat * 7) % 20) });
  }

  const change = await studio.transaction(
    { title: 'Counter-melody', prompt: `In ${session.keyScale}, above the chords`, expectedRevision: session.revision },
    (edit) => edit.addMidiClip(trackId, { name: 'Counter-melody', startBeat, lengthBeats, notes }),
  );
  return { transaction: change.transaction.id, notes: notes.length };
}
```

## 4. Fit a recorded sample

A `sample` cue's `sampleClip` is the take. Trim to the useful part, snap to a bar, fit level and fades. Then render to check.

```js
export default async function (studio, [cueId]) {
  const { cue } = await studio.cues.get(cueId);
  const brief = await studio.cueBrief(cue, './listen');
  const clip = brief.sampleClip;
  if (!clip) throw new Error('Cue has no sample clip');

  // Skip leading silence measured from the take alone.
  const take = await studio.renderWav('./listen/take.wav', { startBeat: clip.startBeat, endBeat: clip.endBeat, trackIds: [clip.trackId] });
  const lead = take.stats?.leadingSilenceSeconds ?? 0;
  const bpb = (await studio.getSession()).session.timeSigNumerator;
  const barStart = Math.round(clip.startBeat / bpb) * bpb;

  const change = await studio.transaction(
    { title: 'Fit the new recording', prompt: cue.text, expectedRevision: brief.revision },
    (edit) => edit.updateClip(clip.id, {
      startBeat: barStart,
      offsetSeconds: (clip.offsetSeconds ?? 0) + lead,
      gainDb: take.stats && take.stats.peakDbfs > -6 ? -6 - take.stats.peakDbfs : 0,
      fadeInBeats: 0.05,
      fadeOutBeats: 0.5,
    }),
  );
  await studio.cues.update(cue.id, { status: 'done', agentNote: `Trimmed ${lead.toFixed(2)} s of silence, placed on bar ${barStart / bpb + 1}`, transactionId: change.transaction.id });
  return { transaction: change.transaction.id };
}
```

## 5. Automate a build

Volume rises and a low-pass filter opens over the bars before a drop. Find the plugin and parameter IDs with `amartrack automation TRACK`.

```js
export default async function (studio, [trackId, pluginId, paramId, start, end]) {
  const s = Number(start), e = Number(end);
  const { lanes } = await studio.getAutomation(trackId); // every target, with unit, min, max and points
  const filter = lanes.find((l) => l.target === `plugin/${pluginId}/${paramId}`);
  if (!filter) throw new Error('No such automation target');
  const status = await studio.status();

  const change = await studio.transaction(
    { title: 'Build into the drop', prompt: `Rise from beat ${s} to ${e}`, expectedRevision: status.revision },
    async (edit) => {
      await edit.setAutomation(trackId, { target: 'volume', points: [{ beat: s, value: -14 }, { beat: e, value: -4, curve: 0.5 }] });
      await edit.setAutomation(trackId, { target: filter.target, points: [{ beat: s, value: filter.min }, { beat: e, value: filter.max, curve: 0.6 }] });
    },
  );
  const check = await studio.renderWav('./build.wav', { startBeat: s, endBeat: e, windowSeconds: 0.5 });
  return { transaction: change.transaction.id, levelOverTime: check.stats.windowRmsDbfs };
}
```

## 6. Print, then resample (bounce → chop → reverse)

Bounce a passage to a new file, then chop the print into pieces on another track, with a reversed pickup at the end.

```js
export default async function (studio, [sourceTrackId, targetTrackId, start, end]) {
  const s = Number(start), e = Number(end);
  const status = await studio.status();
  const change = await studio.transaction(
    { title: 'Resampled chops', prompt: `From beats ${s}–${e}`, expectedRevision: status.revision },
    async (edit) => {
      const { file } = await edit.bounce({ startBeat: s, endBeat: e, trackIds: [sourceTrackId], name: 'Print' });
      const secondsPerBeat = 60 / (await edit.getSession()).session.tempo;
      const pieces = 4, len = ((e - s) / pieces) * secondsPerBeat;
      for (let i = 0; i < pieces; i++) {
        await edit.addAudioClip(targetTrackId, {
          name: `Chop ${i + 1}`, sourceFile: file, startBeat: e + i * 2,
          sourceStartSeconds: i * len, sourceEndSeconds: (i + 1) * len, fadeOutBeats: 0.1,
        });
      }
      const { clip } = await edit.addAudioClip(targetTrackId, {
        name: 'Reverse pickup', sourceFile: file, startBeat: e + pieces * 2,
        sourceStartSeconds: 0, sourceEndSeconds: len,
      });
      await edit.updateClip(clip.id, { reverse: true });
    },
  );
  return { transaction: change.transaction.id };
}
```

## 7. Compare before and after a change

```js
export default async function (studio, [transactionId]) {
  const { history } = await studio.getHistory();
  const tx = history.find((t) => t.id === transactionId);
  const scope = tx.audition?.passageAvailable ? 'passage' : 'song';
  const a = await studio.renderTransactionWav('./a.wav', transactionId, 'before', scope);
  const b = await studio.renderTransactionWav('./b.wav', transactionId, 'after', scope);
  return { scope, before: a.stats, after: b.stats };
}
```
