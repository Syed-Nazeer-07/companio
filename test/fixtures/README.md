# Synthetic offline speech fixture
`offline-speech.wav.gz.b64` is an original synthetic recording of “Please open the calculator.” It was generated using FFmpeg 5+ with its Flite text-to-speech filter (voice `slt`), converted to mono 16 kHz PCM signed 16-bit, padded with 200 ms leading and 300 ms trailing silence, and wrapped in a standard 44-byte PCM WAV header. The base64 gzip encoding keeps it reproducible through text-only Git tooling; it contains no real person's microphone recording. SHA-256 of the decoded WAV: `e6e65e92fe224ff234e3fabe5cfd9263ec06aa28ed5ff1ed2312000fe59a6b36`.

The fixture tests recognition of synthetic English only, not real microphone quality, noise tolerance, accents, Hindi, or Tamil. Actual inference runs in the native Windows CI job.
