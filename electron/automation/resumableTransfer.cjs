'use strict';
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');

function responseFor(url, { allowed, signal, offset }, redirects = 0) {
  if (!allowed(url) || redirects > 8) return Promise.reject(Error('Download redirect rejected.'));
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const client = parsed.protocol === 'http:' ? http : https;
    const headers = { 'User-Agent': 'Companio-Desktop/1.1', 'Accept-Encoding': 'identity' };
    if (offset) headers.Range = 'bytes=' + offset + '-';
    const req = client.get(parsed, { headers, signal }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        responseFor(new URL(res.headers.location, parsed).toString(), { allowed, signal, offset }, redirects + 1).then(resolve, reject);
      } else resolve(res);
    });
    req.setTimeout(35000, () => req.destroy(Object.assign(Error('Download connection timed out.'), { code: 'ETIMEDOUT' })));
    req.once('error', reject);
  });
}

function responseRange(res, offset, expected) {
  const length = Number(res.headers['content-length']);
  const knownLength = Number.isSafeInteger(length) && length > 0 ? length : null;
  if (res.statusCode === 200) return { start: 0, total: knownLength, length: knownLength };
  if (res.statusCode === 206) {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(res.headers['content-range'] || ''));
    if (!match) throw Error('Server returned an invalid Content-Range.');
    const [start, end, total] = match.slice(1).map(Number);
    if (![start, end, total].every(Number.isSafeInteger) || start !== offset || end < start || end !== total - 1 ||
        (knownLength !== null && knownLength !== end - start + 1)) throw Error('Server returned an inconsistent resume range.');
    return { start, total, length: end - start + 1 };
  }
  if (res.statusCode === 416 && offset > 0 && String(res.headers['content-range']) === 'bytes */' + offset) {
    return { start: offset, total: offset, length: 0 };
  }
  const err = Error('Download failed with HTTP ' + res.statusCode + '.');
  err.retryable = [408, 429, 500, 502, 503, 504].includes(res.statusCode);
  throw err;
}

async function downloadToPart({ url, partPath, expectedBytes, allowed, signal, onProgress, retries = 2, retryDelayMs = 750 }) {
  // Catalog sizes are estimates for some archives. SHA-256 remains the
  // definitive identity check; this cap prevents an unbounded server body.
  const maxBytes = expectedBytes > 0 ? expectedBytes + Math.max(2 * 1048576, Math.ceil(expectedBytes * .05)) : 8 * 1024 ** 3;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let offset = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    if (offset > maxBytes) { fs.unlinkSync(partPath); offset = 0; }
    let response;
    try {
      response = await responseFor(url, { allowed, signal, offset });
      const range = responseRange(response, offset, expectedBytes);
      if (range.total !== null && range.total > maxBytes) throw Error('Download exceeds the expected component size.');
      if (range.length === 0) { response.resume(); return offset; }
      let received = range.start;
      const started = Date.now();
      let last = 0;
      const report = () => {
        const speed = Math.round((received - range.start) / Math.max(.1, (Date.now() - started) / 1000));
        const total = range.total || expectedBytes || 0;
        onProgress?.({ received, total, speed, eta: speed && total ? Math.ceil(Math.max(0, total - received) / speed) : null });
      };
      report();
      const meter = new Transform({
        transform(chunk, _, done) {
          received += chunk.length;
          if (received > maxBytes || (range.total !== null && received > range.total)) return done(Error('Server sent more bytes than declared.'));
          if (Date.now() - last >= 180) { last = Date.now(); report(); }
          done(null, chunk);
        }
      });
      await pipeline(response, meter, fs.createWriteStream(partPath, { flags: range.start ? 'a' : 'w' }), { signal });
      if (range.total !== null && received !== range.total) throw Object.assign(Error('Connection interrupted before download completed.'), { retryable: true });
      report();
      return received;
    } catch (error) {
      response?.destroy();
      signal.throwIfAborted();
      const retryable = error.retryable || ['ECONNRESET','ETIMEDOUT','ECONNREFUSED','EPIPE','EAI_AGAIN','ERR_STREAM_PREMATURE_CLOSE'].includes(error.code);
      if (!retryable || attempt >= retries) throw error;
      // pipeline has closed the file before a retry opens it again.
      await delay(retryDelayMs * (attempt + 1), undefined, { signal });
    }
  }
}
module.exports = { downloadToPart, responseRange };
