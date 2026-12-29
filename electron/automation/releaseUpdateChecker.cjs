'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// Manual release discovery with optional verified download and explicit launch.
const RELEASE_API = 'https://api.github.com/repos/Syed-Nazeer-07/companio/releases?per_page=20';
const RELEASE_ROOT = 'https://github.com/Syed-Nazeer-07/companio/releases';
const MAX_METADATA_BYTES = 512 * 1024;
const MAX_REDIRECTS = 5;
const CACHE_MS = 60_000;
const OPEN_TTL_MS = 5 * 60_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const ASSET_NAME_RE = /^Companio-Setup-[0-9A-Za-z._-]+-(?:arm64|x64)\.exe$/;
class ReleaseCheckError extends Error {}

function isAllowedDownloadUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f\s]/.test(trimmed)) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (host === 'github.com' || host === 'objects.githubusercontent.com') return true;
  if (host.endsWith('.githubusercontent.com') && host.length > '.githubusercontent.com'.length) {
    const prefix = host.slice(0, -'.githubusercontent.com'.length);
    return !prefix.startsWith('.') && !prefix.endsWith('.') && !prefix.includes('..');
  }
  return false;
}

function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1,4).map(Number);
  const rc = match[4] === undefined ? null : Number(match[4]);
  if (![...parts, ...(rc === null ? [] : [rc])].every(Number.isSafeInteger)) return null;
  return { value, parts, rc };
}

function compareVersions(a,b) {
  for (let i=0;i<3;i++) if (a.parts[i] !== b.parts[i]) return a.parts[i] < b.parts[i] ? -1 : 1;
  if (a.rc === b.rc) return 0;
  if (a.rc === null) return 1;
  if (b.rc === null) return -1;
  return a.rc < b.rc ? -1 : 1;
}

function chooseRelease(releases, installedVersion, architecture) {
  const installed = parseVersion(installedVersion);
  if (!installed || !['arm64','x64'].includes(architecture)) throw new ReleaseCheckError('Unsupported installed version or architecture.');
  if (!Array.isArray(releases) || releases.length > 20) throw new ReleaseCheckError('Unexpected release metadata.');
  const candidates = [];
  for (const release of releases) {
    if (!release || release.draft !== false || typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) continue;
    const version = parseVersion(release.tag_name.slice(1));
    if (!version || release.prerelease !== (version.rc !== null) || (installed.rc === null && version.rc !== null)) continue;
    if (typeof release.published_at !== 'string' || !Number.isFinite(Date.parse(release.published_at))) continue;
    candidates.push({ version, release });
  }
  candidates.sort((a,b) => compareVersions(b.version,a.version));
  if (!candidates.length) throw new ReleaseCheckError('No published release could be checked for this release channel.');
  const { version, release } = candidates[0];
  if (compareVersions(version, installed) <= 0) {
    return { status: 'current', installedVersion, architecture, latestVersion: version.value };
  }
  // A newer release is not actionable unless its exact matching installer
  // has been published with an independently checkable SHA-256 digest.
  const assetName = 'Companio-Setup-' + version.value + '-' + architecture + '.exe';
  const downloadUrl = RELEASE_ROOT + '/download/v' + version.value + '/' + assetName;
  const assets = Array.isArray(release.assets) ? release.assets.filter(asset => asset?.name === assetName) : [];
  const asset = assets.length === 1 ? assets[0] : null;
  if (!asset || asset.state !== 'uploaded' || asset.browser_download_url !== downloadUrl ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
      typeof asset.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) {
    throw new ReleaseCheckError('A newer release was found, but its matching installer metadata could not be verified. Check the official release page later.');
  }
  return {
    status: 'available', installedVersion, architecture, latestVersion: version.value,
    preview: version.rc !== null,
    assetName, sizeBytes: asset.size, sha256: asset.digest.slice(7),
    releaseUrl: RELEASE_ROOT + '/tag/v' + version.value
  };
}

async function readMetadata(response) {
  if (!response || !response.ok) {
    if (response?.status === 403 || response?.status === 429) throw new ReleaseCheckError('GitHub update requests are temporarily limited. Try again later.');
    throw new ReleaseCheckError('Could not reach the official release service.');
  }
  if (!response.body || !/application\/(?:json|vnd\.github\+json)/i.test(response.headers.get('content-type') || '')) throw new ReleaseCheckError('Unexpected release response.');
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_METADATA_BYTES) throw new ReleaseCheckError('Release metadata is too large.');
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > MAX_METADATA_BYTES) throw new ReleaseCheckError('Release metadata is too large.');
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ReleaseCheckError('The release service returned invalid metadata.'); }
}

class ReleaseUpdateChecker {
  constructor({
    installedVersion,
    architecture,
    platform,
    browser,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    timeoutMs = 8000,
    downloadTimeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
    fsImpl = fs,
    tmpDir = os.tmpdir(),
    openPath = null
  }) {
    Object.assign(this, {
      installedVersion,
      architecture,
      platform,
      browser,
      fetchImpl,
      now,
      timeoutMs,
      downloadTimeoutMs,
      fsImpl,
      tmpDir,
      openPath
    });
    this.last = null;
    this.inFlight = null;
    this.downloadInFlight = null;
    this.downloaded = null;
  }

  check() {
    // Shared native lifetime guard, even if more than one renderer calls IPC.
    if (this.inFlight) return this.inFlight;
    if (this.last && this.now() - this.last.checkedAt < CACHE_MS) return Promise.resolve(this.last);
    this.inFlight = this.checkOnce().then(result => {
      // Cache only successful checks. A failed network request must not replace
      // a previous success with a misleading "current" result or open old data.
      this.last = result.status === 'error' ? null : result;
      return result;
    }).finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async checkOnce() {
    const controller = new AbortController();
    let timeout;
    try {
      if (this.platform !== 'win32' || !parseVersion(this.installedVersion) || !['x64','arm64'].includes(this.architecture)) throw new ReleaseCheckError('Release checks require a supported Windows desktop build.');
      const request = async () => {
        const response = await this.fetchImpl(RELEASE_API, {
          signal: controller.signal,
          redirect: 'error',
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Companio-Release-Check' }
        });
        const releases = await readMetadata(response);
        return chooseRelease(releases, this.installedVersion, this.architecture);
      };
      const result = await Promise.race([
        request(),
        new Promise((_, reject) => { timeout = setTimeout(() => {
          reject(new ReleaseCheckError('The update check timed out. Try again when connected.'));
          controller.abort();
        }, this.timeoutMs); })
      ]);
      return { ...result, checkedAt: this.now() };
    } catch (error) {
      // Only our own bounded, user-facing errors should escape. Never expose
      // raw upstream response bodies, request headers, or arbitrary URLs.
      const message = error instanceof ReleaseCheckError
        ? error.message : 'Could not check for updates. Check your connection and try again.';
      return { status: 'error', error: message, installedVersion: this.installedVersion, architecture: this.architecture, checkedAt: this.now() };
    } finally { clearTimeout(timeout); controller.abort(); }
  }

  async openRelease() {
    if (this.inFlight || this.last?.status !== 'available' || this.now() - this.last.checkedAt > OPEN_TTL_MS) {
      return { success: false, error: 'Check for updates again before opening a release.' };
    }
    // No URL, filename, command, or version received from the renderer.
    return this.browser.open(this.last.releaseUrl, 'the official Companio release page');
  }

  async _fetchWithValidatedRedirects(startUrl, signal) {
    let currentUrl = startUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedDownloadUrl(currentUrl)) {
        throw new ReleaseCheckError('Download URL is not an allowed GitHub release host.');
      }
      const response = await this.fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: { 'User-Agent': 'Companio-Release-Update' }
      });
      if (!response) {
        throw new ReleaseCheckError('Could not reach the official release download host.');
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.get?.('location');
        if (!location) {
          throw new ReleaseCheckError('Release download returned an invalid redirect.');
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, currentUrl).href;
        } catch {
          throw new ReleaseCheckError('Release download returned a malformed redirect URL.');
        }
        if (!isAllowedDownloadUrl(nextUrl)) {
          throw new ReleaseCheckError('Release download redirect target is not allowed.');
        }
        if (hop === MAX_REDIRECTS) {
          throw new ReleaseCheckError('Release download exceeded the redirect limit.');
        }
        currentUrl = nextUrl;
        continue;
      }
      return response;
    }
    throw new ReleaseCheckError('Release download exceeded the redirect limit.');
  }

  async downloadRelease(onProgress = () => {}) {
    if (this.downloadInFlight) {
      return this.downloadInFlight;
    }
    if (this.inFlight || this.last?.status !== 'available' || this.now() - this.last.checkedAt > OPEN_TTL_MS) {
      return { success: false, error: 'Check for updates again before downloading a release.' };
    }
    const target = { ...this.last };
    if (
      typeof target.assetName !== 'string' ||
      !ASSET_NAME_RE.test(target.assetName) ||
      path.basename(target.assetName) !== target.assetName ||
      !Number.isSafeInteger(target.sizeBytes) ||
      target.sizeBytes <= 0 ||
      typeof target.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(target.sha256) ||
      !parseVersion(target.latestVersion)
    ) {
      return { success: false, error: 'Release metadata could not be verified for download.' };
    }

    this.downloadInFlight = this._downloadOnce(target, onProgress).finally(() => {
      this.downloadInFlight = null;
    });
    return this.downloadInFlight;
  }

  async _downloadOnce(target, onProgress) {
    const startUrl = RELEASE_ROOT + '/download/v' + target.latestVersion + '/' + target.assetName;
    if (!isAllowedDownloadUrl(startUrl)) {
      return { success: false, error: 'Download URL is not an allowed GitHub release host.' };
    }
    const tempPath = path.join(this.tmpDir, `companio-update-${crypto.randomBytes(6).toString('hex')}-${target.assetName}`);
    const controller = new AbortController();
    let timeout;
    let fd = null;

    const cleanup = () => {
      if (fd !== null) {
        try { this.fsImpl.closeSync(fd); } catch {}
        fd = null;
      }
      try {
        if (this.fsImpl.existsSync(tempPath)) {
          this.fsImpl.unlinkSync(tempPath);
        }
      } catch {}
    };

    try {
      const timeoutMs = Number.isFinite(this.downloadTimeoutMs) && this.downloadTimeoutMs > 0
        ? this.downloadTimeoutMs
        : DEFAULT_DOWNLOAD_TIMEOUT_MS;
      timeout = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      const response = await this._fetchWithValidatedRedirects(startUrl, controller.signal);
      if (!response.ok || !response.body) {
        throw new ReleaseCheckError(`Release download failed (HTTP ${response.status || 'unknown'}).`);
      }

      const declared = Number(response.headers?.get?.('content-length') || 0);
      if (Number.isFinite(declared) && declared > target.sizeBytes) {
        throw new ReleaseCheckError('Downloaded installer exceeded the expected file size.');
      }

      this.fsImpl.mkdirSync(this.tmpDir, { recursive: true });
      fd = this.fsImpl.openSync(tempPath, 'wx');
      const hash = crypto.createHash('sha256');
      let receivedBytes = 0;

      for await (const chunk of response.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        receivedBytes += buf.byteLength;
        if (receivedBytes > target.sizeBytes) {
          throw new ReleaseCheckError('Downloaded installer exceeded the expected file size.');
        }
        hash.update(buf);
        this.fsImpl.writeSync(fd, buf, 0, buf.byteLength);
        const percent = Math.min(100, Math.round((receivedBytes / target.sizeBytes) * 100));
        try {
          onProgress({ receivedBytes, totalBytes: target.sizeBytes, percent });
        } catch {}
      }

      this.fsImpl.closeSync(fd);
      fd = null;

      if (receivedBytes !== target.sizeBytes) {
        throw new ReleaseCheckError('Downloaded installer size did not match the published release metadata.');
      }

      const actualDigest = hash.digest('hex');
      const expectedBuf = Buffer.from(target.sha256, 'hex');
      const actualBuf = Buffer.from(actualDigest, 'hex');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        throw new ReleaseCheckError('Downloaded installer SHA-256 verification failed. The file was deleted.');
      }

      this.downloaded = {
        path: tempPath,
        version: target.latestVersion,
        sha256: target.sha256,
        assetName: target.assetName,
        sizeBytes: target.sizeBytes
      };

      return {
        success: true,
        verified: true,
        path: tempPath,
        version: target.latestVersion,
        sha256: target.sha256,
        sizeBytes: target.sizeBytes
      };
    } catch (error) {
      cleanup();
      this.downloaded = null;
      const message = error instanceof ReleaseCheckError
        ? error.message
        : 'Could not download or verify the update installer.';
      return { success: false, error: message };
    } finally {
      clearTimeout(timeout);
      if (fd !== null) {
        try { this.fsImpl.closeSync(fd); } catch {}
      }
      controller.abort();
    }
  }

  async launchDownloadedInstaller() {
    if (!this.downloaded || typeof this.downloaded.path !== 'string' || !this.downloaded.path) {
      return { success: false, error: 'Download and verify an update before installing.' };
    }
    if (!this.fsImpl.existsSync(this.downloaded.path)) {
      this.downloaded = null;
      return { success: false, error: 'Verified installer file is no longer available. Download it again.' };
    }
    if (typeof this.openPath !== 'function') {
      return { success: false, error: 'Installer launch is unavailable in this environment.' };
    }
    try {
      const outcome = await this.openPath(this.downloaded.path);
      if (typeof outcome === 'string' && outcome.length > 0) {
        return { success: false, error: outcome };
      }
      if (outcome && typeof outcome === 'object' && outcome.success === false) {
        return { success: false, error: outcome.error || 'Could not launch the verified installer.' };
      }
      return { success: true };
    } catch {
      return { success: false, error: 'Could not launch the verified installer.' };
    }
  }
}

module.exports = { RELEASE_API, parseVersion, compareVersions, chooseRelease, readMetadata, isAllowedDownloadUrl, ReleaseUpdateChecker };
