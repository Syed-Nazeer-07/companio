import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { version } from '../../../package.json';
import { desktopBridge, isNativeDesktop, type ReleaseCheckResult } from '../../services/desktopBridge';
import { ActionButton, SectionCard, StatusPill } from '../ui/DesktopPrimitives';

type ReleaseDownloadProgress = {
  receivedBytes: number;
  totalBytes: number;
  percent: number;
};

type ReleaseDownloadResult = {
  success: boolean;
  verified?: boolean;
  path?: string;
  version?: string;
  sha256?: string;
  sizeBytes?: number;
  error?: string;
};

type ReleaseUpdateBridgeExtensions = {
  downloadReleaseUpdate?: () => Promise<ReleaseDownloadResult>;
  launchReleaseInstaller?: () => Promise<{ success: boolean; error?: string }>;
  onReleaseDownloadProgress?: (callback: (progress: ReleaseDownloadProgress) => void) => () => void;
};

const getReleaseExtensions = (): ReleaseUpdateBridgeExtensions =>
  desktopBridge as unknown as ReleaseUpdateBridgeExtensions;

export const ReleaseUpdateCard: React.FC = () => {
  const [result, setResult] = useState<ReleaseCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<ReleaseDownloadProgress | null>(null);
  const [verified, setVerified] = useState<ReleaseDownloadResult | null>(null);
  const [feedback, setFeedback] = useState('');
  const busy = useRef(false);
  const native = isNativeDesktop();

  useEffect(() => {
    const ext = getReleaseExtensions();
    if (!native || typeof ext.onReleaseDownloadProgress !== 'function') return undefined;
    return ext.onReleaseDownloadProgress((update) => {
      if (update && Number.isFinite(update.percent)) {
        setProgress(update);
      }
    });
  }, [native]);

  const check = async () => {
    if (busy.current || !native) return;
    busy.current = true;
    setChecking(true);
    setResult(null);
    setProgress(null);
    setVerified(null);
    setFeedback('');
    try {
      setResult(await desktopBridge.checkReleaseUpdate());
    } catch {
      setResult({ status: 'error', error: 'Could not check for updates. Try again.', checkedAt: Date.now() });
    } finally {
      busy.current = false;
      setChecking(false);
    }
  };

  const open = async () => {
    if (busy.current || result?.status !== 'available') return;
    busy.current = true;
    setOpening(true);
    setFeedback('');
    try {
      const response = await desktopBridge.openCheckedRelease();
      setFeedback(response.success
        ? 'Windows received the request. Confirm the release page opened in your browser.'
        : response.error || 'Could not open the official release page.');
    } catch {
      setFeedback('Could not open the official release page. Run the update check again.');
    } finally {
      busy.current = false;
      setOpening(false);
    }
  };

  const download = async () => {
    const ext = getReleaseExtensions();
    if (busy.current || result?.status !== 'available' || typeof ext.downloadReleaseUpdate !== 'function') return;
    busy.current = true;
    setDownloading(true);
    setVerified(null);
    setProgress({ receivedBytes: 0, totalBytes: result.sizeBytes, percent: 0 });
    setFeedback('');
    try {
      const response = await ext.downloadReleaseUpdate();
      if (response?.success && response.verified) {
        setVerified(response);
        setProgress({ receivedBytes: response.sizeBytes || result.sizeBytes, totalBytes: response.sizeBytes || result.sizeBytes, percent: 100 });
        setFeedback('Installer downloaded and SHA-256 verified.');
      } else {
        setProgress(null);
        setFeedback(response?.error || 'Could not download or verify the update.');
      }
    } catch {
      setProgress(null);
      setFeedback('Could not download or verify the update. Run the check again.');
    } finally {
      busy.current = false;
      setDownloading(false);
    }
  };

  const install = async () => {
    const ext = getReleaseExtensions();
    if (busy.current || !verified?.verified || typeof ext.launchReleaseInstaller !== 'function') return;
    busy.current = true;
    setInstalling(true);
    setFeedback('');
    try {
      const response = await ext.launchReleaseInstaller();
      setFeedback(response?.success
        ? 'Verified installer launched. Follow the Windows setup prompts to finish updating.'
        : response?.error || 'Could not launch the verified installer.');
    } catch {
      setFeedback('Could not launch the verified installer. Download and verify again.');
    } finally {
      busy.current = false;
      setInstalling(false);
    }
  };

  const canDownload = typeof getReleaseExtensions().downloadReleaseUpdate === 'function';
  const canInstall = typeof getReleaseExtensions().launchReleaseInstaller === 'function';

  return (
    <SectionCard title="App updates" description="Check official GitHub releases for your installed Windows architecture."
      icon={<RefreshCw className="w-4 h-4" />}
      action={<ActionButton onClick={() => void check()} loading={checking} disabled={!native || opening || downloading || installing} size="sm" variant="secondary">
        {checking ? 'Checking…' : 'Check for updates'}
      </ActionButton>}
      bodyClassName="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-[var(--studio-ink)]">
          <span className="font-medium">Installed</span>
          <span className="ml-2 font-mono text-xs">{result?.installedVersion || version}</span>
        </div>
        <StatusPill tone="neutral">{version.includes('-rc.') ? 'Preview channel' : 'Stable channel'}</StatusPill>
      </div>
      {!native && <p className="text-xs text-[var(--studio-muted)]">Update checking is available in the installed Windows app.</p>}
      {checking && <p role="status" className="text-xs text-[var(--studio-muted)]">Checking published release metadata. No installer is being downloaded.</p>}
      {result && (
        <div role="status" aria-live="polite" data-release-check-result={result.status} className="space-y-2">
          {result.status === 'error' ? (
            <p className="text-sm text-[var(--studio-vermilion)]">{result.error}</p>
          ) : result.status === 'current' ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-[var(--studio-success)]">No newer release found</p>
              <p className="text-xs text-[var(--studio-muted)]">Latest published version in this channel: {result.latestVersion}.</p>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[var(--studio-ink)]">Version {result.latestVersion} available</p>
                  <p className="text-xs text-[var(--studio-muted)] mt-1 break-words">{result.architecture.toUpperCase()} · {(result.sizeBytes / 1_000_000).toFixed(1)} MB</p>
                </div>
                <StatusPill tone={result.preview ? 'warning' : 'accent'}>{result.preview ? 'Preview release' : 'New release'}</StatusPill>
              </div>
              <p className="font-mono text-xs break-all select-text text-[var(--studio-ink)]">{result.assetName}</p>
              <details className="text-xs text-[var(--studio-muted)]">
                <summary className="cursor-pointer font-medium">Published SHA-256</summary>
                <code className="mt-2 block break-all select-text text-[var(--studio-ink)]">{result.sha256}</code>
              </details>
              {downloading && progress && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
                    <span>Downloading &amp; verifying…</span>
                    <span className="font-mono">{progress.percent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-border)]">
                    <div
                      className="h-full bg-[var(--studio-accent)] transition-all duration-150"
                      style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
                    />
                  </div>
                </div>
              )}
              {verified?.verified && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-2">
                  <StatusPill tone="success">
                    <ShieldCheck className="w-3 h-3" />
                    SHA-256 verified
                  </StatusPill>
                  <code className="font-mono text-[11px] text-[var(--studio-muted)] break-all">
                    {(verified.sha256 || result.sha256).slice(0, 16)}…
                  </code>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton variant="primary" size="sm" onClick={() => void open()} loading={opening} disabled={downloading || installing}>
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open official release
                </ActionButton>
                {canDownload && !verified?.verified && (
                  <ActionButton variant="secondary" size="sm" onClick={() => void download()} loading={downloading} disabled={opening || installing}>
                    <Download className="w-3.5 h-3.5" />
                    Download &amp; verify
                  </ActionButton>
                )}
                {verified?.verified && canInstall && (
                  <ActionButton variant="primary" size="sm" onClick={() => void install()} loading={installing} disabled={opening || downloading}>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Install verified update
                  </ActionButton>
                )}
              </div>
            </div>
          )}
          <p className="text-[11px] text-[var(--studio-muted)]">Checked {new Date(result.checkedAt).toLocaleTimeString()}.</p>
        </div>
      )}
      {feedback && <p role="status" className="text-xs text-[var(--studio-muted)]">{feedback}</p>}
      <p className="text-xs leading-relaxed text-[var(--studio-muted)]">
        Checks run only when requested. No automatic download or installation. Verify the installer checksum and keep Windows security enabled; current preview installers are unsigned.
      </p>
    </SectionCard>
  );
};
