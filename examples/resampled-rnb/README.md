# Light Through Blinds

An original instrumental in F minor at 80 BPM. A rolled Rhodes and bell performance becomes the main sample. Its tape treatments, short retriggers, reversed pickups, and low-passed bridge carry the arrangement over swung drums and a sine-based bass.

| Section | Bars | Arrangement |
| --- | --- | --- |
| Intro | 1–4 | Filtered sample opens up before a drum pickup |
| Verse I | 5–16 | Sparse hats, syncopated bass, and rolled chord chops |
| Hook I | 17–24 | Brighter chops, layered claps and bells |
| Verse II | 25–32 | Short retriggers and a changed turnaround |
| Bridge | 33–40 | Half-time rim, sustained sub and filtered chops |
| Final hook | 41–52 | Bell motif, open hats and a stop before the outro |
| Outro | 53–56 | Drums recede and the last chord rings into the tail |

## Build

Run the compiled engine with a dedicated workspace. The script replaces the active session twice, first to record the source and then to arrange the mix. It uses FFmpeg with the LAME encoder to prepare the processed audio and encode the MP3.

From the repository root, start the engine in one terminal.

```sh
mkdir -p examples/resampled-rnb/output/engine
build/engine/amartrack-engine_artefacts/Release/amartrack-engine \
  --port 48084 --workspace "$PWD/examples/resampled-rnb/output/engine"
```

In a second terminal, build the CLI if needed and run the example against that engine.

```sh
npm run build:server
node server/dist/cli/main.js --engine-url http://127.0.0.1:48084 \
  run examples/resampled-rnb/build-song.mjs
```

The optional first script argument after `--` changes the output directory. The engine must be able to read and write that directory on the same machine as the CLI.

## Outputs

Create a portable zip after building with:

```sh
python3 examples/resampled-rnb/package-project.py
```

`output/Light Through Blinds - project.zip` includes both editable sessions,
the finished WAV/MP3, and collected audio with relative references. Extract the
whole folder before opening the edit. The packager is an example workaround;
the engine itself still lacks collect-and-save. See `ISSUES.md` at the repo root.

All outputs are under `output/` by default.

- `Light Through Blinds.wav` is the complete stereo Amartrack render, including the release after bar 56.
- `Light Through Blinds.mp3` is the listening copy.
- `Light Through Blinds.tracktionedit` holds the seven-track arrangement. The edit uses absolute media paths. Keep the output and engine workspace in place to reopen it, or rebuild the example at its new location.
- `Sample Source.tracktionedit` contains the original editable MIDI performance.
- `media/Keys - original performance.wav` is the original source render. The other files in `media/` are its processed variants.
- `production.json` reports output paths, track clip counts and the render duration.

```sh
node server/dist/cli/main.js --engine-url http://127.0.0.1:48084 \
  load "$PWD/examples/resampled-rnb/output/Light Through Blinds.tracktionedit"
```
