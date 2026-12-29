# Bundled offline speech — third-party notices

Companio preview installers include an architecture-matched **whisper.cpp** CPU
executable and a quantized English Whisper model. These assets are provided
for push-to-talk transcription; Companio does not start recording at login.

- Engine: [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp),
  official release `b5454`. See [LICENSE-whisper.cpp.txt](LICENSE-whisper.cpp.txt).
- Model: [ggerganov/whisper.cpp GGML weights](https://huggingface.co/ggerganov/whisper.cpp),
  English base `ggml-base.en-q5_1.bin`, pinned model revision
  `c521a4b02f422512d734391fdf08bb08c0862f68`.
  Original Whisper licensing notice: [LICENSE-whisper-model.txt](LICENSE-whisper-model.txt).

The build downloads only the pinned upstream archives and verifies their
SHA-256 hashes before shipping them. The executables and model are not stored
in the Git repository. Upstream notices are retained in each installer.
These third-party components are not security-certified by Companio.

## Spoken replies

Installers also include an offline voice. Companio starts it as a separate
program for each spoken reply.

- Engine: [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), official
  release `v1.13.8`, Apache-2.0. See [LICENSE-sherpa-onnx.txt](LICENSE-sherpa-onnx.txt).
- The engine program is built with [espeak-ng](https://github.com/espeak-ng/espeak-ng),
  which is GPL-3.0, so that program is distributed under GPL-3.0. See
  [LICENSE-espeak-ng-GPL-3.0.txt](LICENSE-espeak-ng-GPL-3.0.txt). Its source is the
  sherpa-onnx release above and the espeak-ng revision that release builds.
- Runtime: [ONNX Runtime](https://github.com/microsoft/onnxruntime), MIT. See
  [LICENSE-onnxruntime.txt](LICENSE-onnxruntime.txt).
- Voice: Piper `en_US-joe-medium`, CC0, from
  [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices).
