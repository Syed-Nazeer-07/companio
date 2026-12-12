import { desktopBridge } from './desktopBridge';

interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
  inFlight?: Promise<T>;
}

const DEFAULT_TTL_MS = 15_000;

const managedStatusEntry: { data: CacheEntry<any> | null } = { data: null };
const cloudStatusEntry: { data: CacheEntry<any> | null } = { data: null };
const whisperStatusEntry: { data: CacheEntry<any> | null } = { data: null };
const startupStatusEntry: { data: CacheEntry<any> | null } = { data: null };
const diagnosticsEntry: { data: CacheEntry<any> | null } = { data: null };

let cachedVoices: SpeechSynthesisVoice[] | null = null;
let cachedMics: { items: Array<{ deviceId: string; label: string }>; fetchedAt: number } | null = null;

// Single multiplexed managed-AI progress listener so tabs don't pile duplicate IPC handlers
const managedProgressListeners = new Set<(progress: any) => void>();
let sharedProgressUnsub: (() => void) | null = null;
let lastManagedProgress: any = null;

function ensureManagedProgressSubscription() {
  if (sharedProgressUnsub) return;
  sharedProgressUnsub = desktopBridge.onManagedAiProgress((progress) => {
    lastManagedProgress = progress;
    if (progress?.managedStatus && managedStatusEntry.data) {
      managedStatusEntry.data.value = progress.managedStatus;
      managedStatusEntry.data.fetchedAt = Date.now();
    }
    managedProgressListeners.forEach((listener) => {
      try {
        listener(progress);
      } catch {}
    });
  });
}

async function fetchWithTtl<T>(
  slot: { data: CacheEntry<T> | null },
  fetcher: () => Promise<T>,
  force: boolean,
  ttlMs = DEFAULT_TTL_MS
): Promise<T> {
  const now = Date.now();
  if (!force && slot.data && now - slot.data.fetchedAt < ttlMs && slot.data.value !== undefined) {
    return slot.data.value;
  }
  if (slot.data?.inFlight) {
    return slot.data.inFlight;
  }

  const inFlight = fetcher().then((value) => {
    slot.data = { value, fetchedAt: Date.now() };
    return value;
  }).catch((error) => {
    if (slot.data) {
      slot.data.inFlight = undefined;
    }
    throw error;
  });

  if (slot.data) {
    slot.data.inFlight = inFlight;
  } else {
    slot.data = { value: undefined as unknown as T, fetchedAt: 0, inFlight };
  }
  return inFlight;
}

export const dashboardRuntimeCache = {
  getManagedAiStatus(force = false) {
    return fetchWithTtl(managedStatusEntry, () => desktopBridge.getManagedAiStatus(), force, 10_000);
  },

  peekManagedAiStatus() {
    return managedStatusEntry.data?.value ?? null;
  },

  updateManagedAiStatus(next: any) {
    if (next && typeof next === 'object') {
      managedStatusEntry.data = { value: next, fetchedAt: Date.now() };
    }
  },

  getCloudAiStatus(force = false) {
    return fetchWithTtl(cloudStatusEntry, () => desktopBridge.getCloudAiStatus(), force, 20_000);
  },

  getWhisperStatus(force = false) {
    return fetchWithTtl(whisperStatusEntry, () => desktopBridge.getWhisperStatus(), force, 20_000);
  },

  updateWhisperStatus(next: any) {
    if (next && typeof next === 'object') {
      whisperStatusEntry.data = { value: next, fetchedAt: Date.now() };
    }
  },

  getStartupStatus(force = false) {
    return fetchWithTtl(startupStatusEntry, () => desktopBridge.getStartupStatus(), force, 30_000);
  },

  getDesktopDiagnostics(force = false) {
    return fetchWithTtl(diagnosticsEntry, () => desktopBridge.getDesktopDiagnostics(), force, 30_000);
  },

  getLastManagedProgress() {
    return lastManagedProgress;
  },

  subscribeManagedAiProgress(listener: (progress: any) => void): () => void {
    ensureManagedProgressSubscription();
    managedProgressListeners.add(listener);
    if (lastManagedProgress) {
      try {
        listener(lastManagedProgress);
      } catch {}
    }
    return () => {
      managedProgressListeners.delete(listener);
      if (managedProgressListeners.size === 0 && sharedProgressUnsub) {
        sharedProgressUnsub();
        sharedProgressUnsub = null;
      }
    };
  },

  getSpeechVoices(): SpeechSynthesisVoice[] {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const current = window.speechSynthesis.getVoices();
    if (current.length > 0) {
      cachedVoices = current;
      return current;
    }
    return cachedVoices || [];
  },

  async getMicrophones(force = false): Promise<Array<{ deviceId: string; label: string }>> {
    if (!force && cachedMics && Date.now() - cachedMics.fetchedAt < 30_000) {
      return cachedMics.items;
    }
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices
        .filter((device) => device.kind === 'audioinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Microphone ${index + 1}`
        }));
      cachedMics = { items: mics, fetchedAt: Date.now() };
      return mics;
    } catch {
      return [];
    }
  },

  invalidate(scope?: 'managedAi' | 'cloudAi' | 'whisper' | 'startup' | 'diagnostics' | 'all') {
    if (!scope || scope === 'all') {
      managedStatusEntry.data = null;
      cloudStatusEntry.data = null;
      whisperStatusEntry.data = null;
      startupStatusEntry.data = null;
      diagnosticsEntry.data = null;
      cachedMics = null;
      return;
    }
    if (scope === 'managedAi') managedStatusEntry.data = null;
    if (scope === 'cloudAi') cloudStatusEntry.data = null;
    if (scope === 'whisper') whisperStatusEntry.data = null;
    if (scope === 'startup') startupStatusEntry.data = null;
    if (scope === 'diagnostics') diagnosticsEntry.data = null;
  },

  resetForTests() {
    this.invalidate('all');
    lastManagedProgress = null;
    cachedVoices = null;
    managedProgressListeners.clear();
    if (sharedProgressUnsub) {
      sharedProgressUnsub();
      sharedProgressUnsub = null;
    }
  }
};
