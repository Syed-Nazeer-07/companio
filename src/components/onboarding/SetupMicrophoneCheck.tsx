import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import type { AppSettings } from '../../types';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { speechService } from '../../services/speechService';

export function SetupMicrophoneCheck({ settings, onUpdateSettings }: { settings: AppSettings; onUpdateSettings?: (patch: Partial<AppSettings>) => void }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof desktopBridge.getWhisperStatus>> | null>(null);
  const [live, setLive] = useState(false);
  const [level, setLevel] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [heard, setHeard] = useState('');
  const active = useRef(false);
  useEffect(() => {
    let mounted = true;
    void desktopBridge.getWhisperStatus().then(value => { if (mounted) setStatus(value); }).catch(() => {});
    return () => { mounted = false; if (active.current) speechService.stopListening(); active.current = false; };
  }, []);

  const stop = () => {
    if (!active.current) return;
    active.current = false;
    speechService.stopListening();
    setLive(false);
    setLevel(0);
    setFeedback('Test cancelled. You can try again or continue setup.');
  };
  const test = () => {
    if (active.current) return;
    active.current = true;
    setLive(true); setHeard(''); setLevel(0); setFeedback('Preparing microphone…');
    const settle = (message: string, transcript = '') => {
      if (!active.current) return;
      active.current = false;
      setLive(false); setLevel(0); setFeedback(message); setHeard(transcript);
    };
    void speechService.startListening(
      text => { if (active.current) setFeedback(text); },
      (text, detail) => settle('Recognition succeeded. Confirm the words below.' + (detail?.warning ? ' ' + detail.warning : ''), text),
      error => settle(error),
      value => { if (active.current) setLevel(value); },
      () => settle('No clear words recognized. Try again closer to the microphone, or continue without voice.'),
      settings.voice.recognitionLanguage || 'en-IN', false, settings.voice.recognitionEngine || 'auto',
      { deviceId: settings.voice.microphoneDeviceId, pauseToleranceMs: settings.voice.naturalPauseToleranceMs }
    );
  };
  return (
    <section className="rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] p-4 space-y-3" aria-label="Microphone check">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="font-semibold text-sm">Microphone check <span className="text-xs font-normal text-[var(--studio-muted)]">· Optional</span></h3>
          <p className="mt-1 text-xs text-[var(--studio-muted)]">Say “Hello Companio”. This only checks recognition. No commands run.</p>
          <p className="mt-1 text-xs text-[var(--studio-muted)]">{status?.configured ? 'Offline Whisper · ' + (status.multilingual ? 'Multilingual' : 'English') : 'Windows dictation available when configured in Windows'}</p>
        </div>
        <button type="button" className="desktop-btn-secondary shrink-0" disabled={!isNativeDesktop()} onClick={live ? stop : test}>
          {live ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {live ? 'Cancel test' : 'Test microphone'}
        </button>
      </div>
      {live && <div className="h-1.5 bg-[var(--studio-surface-3)] rounded-full overflow-hidden" role="meter" aria-label="Microphone level (Whisper)" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-[var(--studio-accent)]" style={{ width: Math.round(level * 100) + '%' }} />
      </div>}
      {feedback && <p role="status" className="text-xs text-[var(--studio-muted)]">{feedback}</p>}
      {heard && <p className="text-sm select-text font-medium break-words" data-setup-transcript>{heard}</p>}
      {onUpdateSettings && <label className="flex items-center gap-2 text-xs text-[var(--studio-muted)]">
        <input type="checkbox" checked={!settings.voice.muted} onChange={e => onUpdateSettings({ voice: { ...settings.voice, muted: !e.target.checked } })} />
        Speak responses aloud
      </label>}
    </section>
  );
}
