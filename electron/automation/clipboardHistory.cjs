'use strict';

const crypto = require('node:crypto');
const { isSensitiveWindow, sanitizeScreenText } = require('./screenContextController.cjs');

const DEFAULT_MAX_ITEMS = 30;
const DEFAULT_MAX_CHARS = 8000;
const DEFAULT_POLL_MS = 1500;
const PREVIEW_MAX_CHARS = 120;

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function makePreview(text) {
  const singleLine = String(text || '').replace(/\s+/g, ' ').trim();
  if (singleLine.length <= PREVIEW_MAX_CHARS) return singleLine;
  return `${singleLine.slice(0, PREVIEW_MAX_CHARS)}…`;
}

function cloneItem(item) {
  return { ...item };
}

class ClipboardHistoryStore {
  constructor({
    clipboard,
    getForegroundWindow = null,
    maxItems = DEFAULT_MAX_ITEMS,
    maxChars = DEFAULT_MAX_CHARS,
    pollMs = DEFAULT_POLL_MS,
    now = Date.now
  } = {}) {
    this.clipboard = clipboard;
    this.getForegroundWindow = typeof getForegroundWindow === 'function' ? getForegroundWindow : null;
    this.maxItems = clampInt(maxItems, 1, 200, DEFAULT_MAX_ITEMS);
    this.maxChars = clampInt(maxChars, 16, 100000, DEFAULT_MAX_CHARS);
    this.pollMs = clampInt(pollMs, 50, 60000, DEFAULT_POLL_MS);
    this.now = typeof now === 'function' ? now : Date.now;

    this.enabled = false;
    this.disposed = false;
    this.timer = null;
    this.items = [];
  }

  getStatus() {
    const pinnedCount = this.items.reduce((acc, item) => acc + (item.pinned ? 1 : 0), 0);
    return {
      enabled: this.enabled,
      polling: Boolean(this.timer),
      count: this.items.length,
      pinnedCount,
      maxItems: this.maxItems,
      maxChars: this.maxChars,
      pollMs: this.pollMs
    };
  }

  setEnabled(enabled) {
    if (this.disposed) {
      return { ...this.getStatus(), success: false, error: 'Clipboard history store has been disposed.' };
    }
    const next = Boolean(enabled);
    this.enabled = next;
    if (next) {
      if (!this.timer) {
        this.timer = setInterval(() => {
          try {
            const result = this.captureOnce();
            if (result && typeof result.then === 'function') {
              result.catch(() => {});
            }
          } catch {
            // Keep polling resilient across transient clipboard locks.
          }
        }, this.pollMs);
        if (typeof this.timer.unref === 'function') {
          this.timer.unref();
        }
      }
    } else {
      this._stopTimer();
    }
    return { ...this.getStatus(), success: true };
  }

  _stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  captureOnce() {
    if (this.disposed) {
      return { captured: false, skipped: true, reason: 'disposed' };
    }
    if (!this.enabled) {
      return { captured: false, skipped: true, reason: 'disabled' };
    }
    if (!this.clipboard || typeof this.clipboard.readText !== 'function') {
      return { captured: false, skipped: true, reason: 'unavailable' };
    }

    let raw;
    try {
      raw = this.clipboard.readText();
    } catch {
      return { captured: false, skipped: true, reason: 'read-failed' };
    }

    if (typeof raw !== 'string') {
      return { captured: false, skipped: true, reason: 'non-string' };
    }
    if (!raw.trim()) {
      return { captured: false, skipped: true, reason: 'empty' };
    }
    if (raw.length > this.maxChars) {
      return { captured: false, skipped: true, reason: 'overlong' };
    }

    if (this.getForegroundWindow) {
      let winInfo;
      try {
        winInfo = this.getForegroundWindow();
      } catch {
        // Fail closed for privacy when foreground window inspection throws.
        return { captured: false, skipped: true, reason: 'window-check-failed' };
      }
      if (winInfo && typeof winInfo.then === 'function') {
        return winInfo.then(
          (resolved) => {
            if (this.disposed || !this.enabled) {
              return { captured: false, skipped: true, reason: this.disposed ? 'disposed' : 'disabled' };
            }
            if (resolved && typeof resolved === 'object' && isSensitiveWindow(resolved).sensitive) {
              return { captured: false, skipped: true, reason: 'sensitive-window' };
            }
            return this._storeText(raw);
          },
          () => ({ captured: false, skipped: true, reason: 'window-check-failed' })
        );
      }
      if (winInfo && typeof winInfo === 'object') {
        const sensitivity = isSensitiveWindow(winInfo);
        if (sensitivity.sensitive) {
          return { captured: false, skipped: true, reason: 'sensitive-window' };
        }
      }
    }

    return this._storeText(raw);
  }

  _storeText(raw) {
    const { text, redactionCount } = sanitizeScreenText(raw, this.maxChars);
    if (!text) {
      return { captured: false, skipped: true, reason: 'empty' };
    }

    const timestamp = this.now();
    const existingIndex = this.items.findIndex((item) => item.text === text);
    if (existingIndex !== -1) {
      const [existing] = this.items.splice(existingIndex, 1);
      existing.updatedAt = timestamp;
      existing.redacted = existing.redacted || redactionCount > 0;
      existing.redactionCount = Math.max(existing.redactionCount || 0, redactionCount);
      this.items.unshift(existing);
      return { captured: true, deduplicated: true, item: cloneItem(existing) };
    }

    const entry = {
      id: `clip-${crypto.randomUUID()}`,
      text,
      preview: makePreview(text),
      length: text.length,
      redacted: redactionCount > 0,
      redactionCount,
      pinned: false,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    this.items.unshift(entry);
    this._evictOverflow();
    return { captured: true, deduplicated: false, item: cloneItem(entry) };
  }

  _evictOverflow() {
    while (this.items.length > this.maxItems) {
      let evictIndex = -1;
      // Scan oldest-first and protect pinned entries and the newest item (index 0).
      for (let i = this.items.length - 1; i >= 1; i--) {
        if (!this.items[i].pinned) {
          evictIndex = i;
          break;
        }
      }
      if (evictIndex === -1) {
        break;
      }
      this.items.splice(evictIndex, 1);
    }
  }

  list() {
    return this.items.map(cloneItem);
  }

  pin(id, pinned = true) {
    const entry = this.items.find((item) => item.id === id);
    if (!entry) {
      return { success: false, error: 'Clipboard entry not found.' };
    }
    entry.pinned = Boolean(pinned);
    if (!entry.pinned) {
      this._evictOverflow();
    }
    return { success: true, item: cloneItem(entry) };
  }

  remove(id) {
    const index = this.items.findIndex((item) => item.id === id);
    if (index === -1) {
      return { success: false, error: 'Clipboard entry not found.' };
    }
    this.items.splice(index, 1);
    return { success: true, removedId: id };
  }

  clear({ keepPinned = false } = {}) {
    const before = this.items.length;
    if (keepPinned) {
      this.items = this.items.filter((item) => item.pinned);
    } else {
      this.items = [];
    }
    return {
      success: true,
      removed: before - this.items.length,
      remaining: this.items.length
    };
  }

  paste(id) {
    const entry = this.items.find((item) => item.id === id);
    if (!entry) {
      return { success: false, verified: false, error: 'Clipboard entry not found.' };
    }
    if (!this.clipboard || typeof this.clipboard.writeText !== 'function' || typeof this.clipboard.readText !== 'function') {
      return { success: false, verified: false, error: 'Clipboard API is unavailable.' };
    }
    try {
      this.clipboard.writeText(entry.text);
      const readBack = this.clipboard.readText();
      const verified = readBack === entry.text;
      return {
        success: verified,
        verified,
        item: cloneItem(entry),
        message: verified ? 'Restored clipboard entry.' : undefined,
        error: verified ? undefined : 'Clipboard readback did not match the saved entry.'
      };
    } catch (err) {
      return {
        success: false,
        verified: false,
        error: err?.message || 'Failed to restore clipboard entry.'
      };
    }
  }

  dispose() {
    this.disposed = true;
    this.enabled = false;
    this._stopTimer();
  }
}

module.exports = { ClipboardHistoryStore };
