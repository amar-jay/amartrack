# Workflow notes

- The CLI needs network permission even when the engine is on localhost in a sandboxed session.
- Imported audio needs a second mutation for the source offset, gain and fades. The example applies these fields immediately after creating each chop. The audio duplication route does not carry those settings forward.
- The reverse pickups and tape-band filtering use FFmpeg and the original locally rendered source. Reversal is unavailable as a clip operation. The engine render is 44.1 kHz, 16-bit stereo PCM. Encoding MP3 is an external step.
- Transactions render review audio as the song grows. The engine cache grows with each section committed.
- There is no collect-and-save operation to bundle the media dependencies of a session.
