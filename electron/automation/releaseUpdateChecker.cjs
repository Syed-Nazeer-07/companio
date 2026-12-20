'use strict';

// Manual, read-only release discovery. Never download or execute an installer.
const RELEASE_API = 'https://api.github.com/repos/Syed-Nazeer-07/companio/releases?per_page=20';
const RELEASE_ROOT = 'https://github.com/Syed-Nazeer-07/companio/releases';
const MAX_METADATA_BYTES = 512 * 1024;
const CACHE_MS = 60_000;
const OPEN_TTL_MS = 5 * 60_000;
class ReleaseCheckError extends Error {}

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
  constructor({ installedVersion, architecture, platform, browser, fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 8000 }) {
    Object.assign(this, { installedVersion, architecture, platform, browser, fetchImpl, now, timeoutMs });
    this.last = null;
    this.inFlight = null;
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
}

module.exports = { RELEASE_API, parseVersion, compareVersions, chooseRelease, readMetadata, ReleaseUpdateChecker };
