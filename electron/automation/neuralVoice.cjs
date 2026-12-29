'use strict';
// Spoken replies with an offline neural voice (Piper "Joe" run by sherpa-onnx).
// Returns a WAV; the renderer plays it and falls back to the Windows voice when
// this cannot speak a reply.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const EXE = 'sherpa-onnx-offline-tts.exe';
const MODEL = path.join('voice', 'en_US-joe-medium.onnx');
const MAX_CHARS = 3000;

// The voice reads English only, and Windows hands the program its arguments in
// the local code page, so send plain ASCII. Returns '' for text it cannot read.
function speakable(text) {
  const spoken = String(text || '')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/(\d)\s*[*×]\s*(?=\d)/g, '$1 times ')
    .replace(/(\d)\s*÷\s*(?=\d)/g, '$1 divided by ')
    .replace(/°\s*C\b/g, ' degrees Celsius')
    .replace(/₹\s*(\d[\d,.]*)/g, '$1 rupees')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/…/g, '...')
    .replace(/\p{Extended_Pictographic}|[*_`#~|]/gu, ' ')
    .normalize('NFKD').replace(/\p{M}/gu, '');
  const letters = spoken.match(/\p{L}/gu) || [];
  if (letters.filter(letter => letter > '\x7f').length > letters.length * 0.2) return '';
  return spoken.replace(/[^\x20-\x7e\n]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^-+\s*/, '');
}

class NeuralVoice {
  constructor({ root, run = execFile, temp = os.tmpdir() }) {
    Object.assign(this, { root, run, temp });
  }

  available() {
    return [EXE, MODEL].every(file => fs.existsSync(path.join(this.root, file)));
  }

  async synthesize(text, rate = 1) {
    const spoken = speakable(text);
    if (!spoken || spoken.length > MAX_CHARS) return { success: false, error: 'This reply needs the Windows voice.' };
    if (!this.available()) return { success: false, error: 'The natural voice is not installed.' };
    const speed = Math.min(1.6, Math.max(0.6, Number(rate) || 1));
    const output = path.join(this.temp, `companio-speech-${crypto.randomUUID()}.wav`);
    const voice = path.join(this.root, 'voice');
    const args = [
      `--vits-model=${path.join(this.root, MODEL)}`,
      `--vits-tokens=${path.join(voice, 'tokens.txt')}`,
      `--vits-data-dir=${path.join(voice, 'espeak-ng-data')}`,
      `--vits-length-scale=${(1 / speed).toFixed(2)}`,
      '--num-threads=4',
      `--output-filename=${output}`,
      spoken
    ];
    try {
      await new Promise((resolve, reject) => {
        this.run(path.join(this.root, EXE), args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 },
          error => (error ? reject(error) : resolve()));
      });
      return { success: true, audio: await fs.promises.readFile(output) };
    } catch {
      return { success: false, error: 'The natural voice could not speak this reply.' };
    } finally {
      await fs.promises.rm(output, { force: true }).catch(() => {});
    }
  }
}

module.exports = { NeuralVoice, speakable };
