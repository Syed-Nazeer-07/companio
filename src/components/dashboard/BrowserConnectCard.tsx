import React, { useEffect, useState } from 'react';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { ActionButton, SectionCard } from '../ui/DesktopPrimitives';

type Status = { enabled: boolean; connected: boolean; code: string; error?: string };

export const BrowserConnectCard: React.FC = () => {
  const [status, setStatus] = useState<Status | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isNativeDesktop()) return;
    let alive = true;
    const refresh = () => void desktopBridge.getBrowserBridge().then((next) => { if (alive && next) setStatus(next); });
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  if (!status) return null;

  return (
    <SectionCard title="Connect my browser">
      <div className="space-y-3 text-sm">
        <label className="flex items-start justify-between gap-3 cursor-pointer">
          <span>
            <span className="block font-medium text-[var(--studio-ink)]">Let Companio use a tab in my Chrome or Edge</span>
            <span className="block text-xs text-[var(--studio-muted)]">
              It can only touch the tab you share with the extension. Pressing buttons asks first, and Screen Awareness must be on.
            </span>
          </span>
          <input
            type="checkbox"
            checked={status.enabled}
            onChange={(event) => void desktopBridge.setBrowserBridge(event.target.checked).then((next) => { if (next) setStatus(next); })}
            className="mt-1 w-4 h-4 accent-[var(--studio-accent)] cursor-pointer shrink-0"
          />
        </label>

        {status.error && <p role="alert" className="text-xs text-red-600">{status.error}</p>}

        {status.enabled && !status.error && (
          <>
            <ol className="list-decimal pl-4 space-y-1 text-xs text-[var(--studio-muted)]">
              <li>Open <code>chrome://extensions</code> or <code>edge://extensions</code> and turn on Developer mode.</li>
              <li>Choose "Load unpacked" and pick the extension folder.</li>
              <li>Open the page you want, click the extension, paste this code and share the tab.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton onClick={() => void navigator.clipboard.writeText(status.code).then(() => setCopied(true))}>
                {copied ? 'Code copied' : 'Copy pairing code'}
              </ActionButton>
              <ActionButton onClick={() => void desktopBridge.openBrowserExtensionFolder()}>Open extension folder</ActionButton>
              <span className="text-xs text-[var(--studio-muted)]" role="status">
                {status.connected ? 'Extension connected' : 'Waiting for the extension'}
              </span>
            </div>
          </>
        )}
      </div>
    </SectionCard>
  );
};
