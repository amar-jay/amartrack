# Issues found while producing a complete instrumental

This is a production log for `examples/resampled-rnb`, not a claim that every
Tracktion capability is missing. Items below concern Amartrack's exposed engine,
CLI, and scripting interface. Workarounds keep the example moving; they do not
close an issue. Reproduction and final measurements are added as the build runs.

## P0 — Preserve a sampled region when duplicating it

**Status:** open, confirmed in `StudioEngine::duplicateClip`.

Audio duplication calls `addAudioClip` with only source file, destination, and
length. It loses the source offset, gain, fades, pitch, speed, and mute state.
Duplicating a chop can therefore play a different part of the source recording.
The MIDI branch likewise does not copy the clip's content offset or mute state.

**Needed:** duplicate the actual clip state, assign fresh IDs, and preserve all
source-region/playback properties. Verify by duplicating a nonzero-offset chop
and comparing its serialized properties and audio.

**Workaround:** create each audio region and explicitly patch its properties.

## P1 — Import a source region in one operation

**Status:** open, confirmed in audio import and SDK signatures.

`addAudioClip` cannot take `offsetSeconds`, fades, gain, or a source end. A sample
chop requires creation followed by a separate patch, exposing an intermediate
wrong region and doubling calls for repetitive arrangement work.

**Needed:** atomic region creation with validated source boundaries, fades, and
explicit source/timeline units. Return the region actually used.

**Workaround:** sequential `addAudioClip` and `updateClip` inside a grouped edit.

## P1 — Atomic batches with session and revision checks

**Status:** open. Existing guards reject a second begin and stale snapshot revert;
they do not isolate a script from other writers.

Building a song takes many separate requests. Another writer can edit during a
transaction and have its work included in the commit or erased by an abort.

**Needed:** engine-side batch execution with expected session/revision,
transaction ownership, all-step validation, and rollback on failure. A conflict
must leave the session unchanged.

**Workaround:** use a dedicated engine instance for this production.

## P1 — Defer full-song rendering while assembling the arrangement

**Status:** open, confirmed in `beginTransaction` / `commitTransaction`.

Every successful explicit begin/commit transaction renders the full arrangement
before and after. That is costly
while constructing a complete song, especially when a small edit changes only a
short passage. A render request also occupies the engine message thread.

**Needed:** lazy or passage-scoped audition, selectable snapshot/render policy,
and render jobs with progress and cancellation.

**Workaround:** use a small number of deliberate construction transactions and
explicit ranged renders for checks.

## P1 — Collect assets into a portable project

**Status:** open in the exposed save interface.

Saving a `.tracktionedit` does not expose a collect/copy/relink operation for
imported sample reels and generated drum-kit files. A project that plays on this
machine is not automatically a portable deliverable.

**Needed:** an export bundle containing the edit, all referenced audio, a
relative-path manifest, and a missing-asset check after relocation.

**Workaround:** the example's `package-project.py` manually copies referenced
audio, rewrites XML references to relative paths, and produces a zip. This is
outside the engine/SDK and does not close the missing collect/export operation.

## P1 — Audio-quality validation and explicit render failures

**Status:** open, confirmed in `renderEditRangeToFile` and WAV export.

The engine substitutes a silent WAV when Tracktion rendering fails; a successful
download and valid WAV header can hide a failed render. Export is fixed at
44.1 kHz / 16-bit, with no exposed peak, clipping, loudness, or silence report.

**Needed:** return render errors, distinguish intentional silence, report audio
statistics, and expose export bit depth/sample rate plus optional normalization.

**Workaround:** independently measure the final file and selected passages with
FFmpeg, retaining the raw Tracktion render.

## P2 — Automation curves for a complete arrangement

**Status:** open in the CLI/engine API.

Track volume, pan, clip gain, and effect parameters have static setters, but no
automation-point interface. Builds, filter openings, wet/dry transitions, and
continuous master/track fades cannot be authored as editable curves by an agent.

**Needed:** read/write automation lanes with beat positions, interpolation, and
parameter IDs; inspect the resulting curves alongside notes and clips.

**Workaround:** vary MIDI velocities and per-clip gains/fades between sections;
use rendered audio for effects that cannot remain editable.

## P2 — Reverse and destructive resampling operations

**Status:** open in the exposed audio operations.

The interface offers offset, speed, and pitch, but no reverse, dedicated region
bounce, transient slicing, or explicit resample-to-new-asset command. An isolated
chop can be exported through a ranged track render and reimported; a reversed
pickup requires external processing.

**Needed:** region render/bounce and reverse operations with a source-provenance
record, predictable duration, and fresh assets that do not alter the source.

**Workaround:** process only our original rendered sample material externally
and reimport it through the SDK.

## P2 — Compact mutation responses and lightweight inspection

**Status:** open, confirmed in mutation response/serialization paths.

Most writes return the entire session; audio clip serialization extracts source
waveform peaks repeatedly. A song containing many slices of the same reel pays
that work repeatedly even when the script only needs a new clip ID.

**Needed:** compact write responses, targeted reads, and waveform caching keyed
by source asset/version. Offer full state explicitly when required.

**Workaround:** keep loops and IDs in the script; avoid redundant client reads.

## P2 — Discoverable schemas and preflight validation

**Status:** open; `operations` lists positional argument types but object fields
still require reading source code or documentation.

**Needed:** machine-readable schemas for patches, notes, plugins and ranges,
parameter discovery, plus a nonmutating plan validator. Reject unsupported fields
rather than silently ignoring them.

**Workaround:** inspect plugin metadata and engine implementation before applying
patches; await operations sequentially and propagate errors.

## P2 — Playback and audition control from the CLI

**Status:** open in the CLI. Current audition exports WAV files.

**Needed:** an explicit playback/stop/seek/audition interface, or a documented
local player integration, so an agent and musician can hear a passage without
manually moving between tools. A playback acknowledgement must not be described
as a musical-quality review.

**Workaround:** export passage WAVs and final listening copies.

## P2 — Show the selected source region in waveform inspection

**Status:** open, confirmed in `serializeClip`.

The `peaks` array is extracted from the entire original source file, regardless
of the audio clip's offset and length. All slices of one reel therefore return
the same waveform overview, even when they contain different audio.

**Needed:** return peaks for the selected region and identify the source/time
range represented. Account for playback rate when aligning the timeline view.

**Workaround:** inspect explicit source offsets and render the selected passage.

## P2 — A complete new song should not audition as a four-bar loop

**Status:** observed during this build. A new session enables a 0–16 beat loop
by default, even when a script subsequently builds a full-length song.

**Needed:** session creation options for loop state/range, and an explicit
arrangement audition mode. Preserve the musician's choice when editing existing
sessions rather than globally changing it.

**Workaround:** the production script explicitly disables looping after creating
the final song session, then saves the setting with the project.

## P1 — Save As must rebase relative media references

**Status:** reproduced during portable-project verification. Loading an edit with
relative media references works, but saving it into a different directory keeps
those references unchanged. The saved edit then points at missing files.

**Needed:** resolve sources against the old edit location and rebase them when
saving elsewhere; validate every media reference before reporting success.

**Workaround:** the final loose edit uses verified absolute references; the
packager writes fresh relative references beside its collected media.
