import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Globe,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2
} from 'lucide-react';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { ActionButton, SectionCard, StatusPill } from '../ui/DesktopPrimitives';

const ACTIONBRIDGE_PRESET_NAME = 'ActionBridge';
const ACTIONBRIDGE_PRESET_URL = 'https://actionbridge-api-i8u3.onrender.com/mcp';

type McpServerRecord = {
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  url?: string;
  allowLocal?: boolean;
  command?: string;
  args?: string[];
  enabled: boolean;
  hasToken?: boolean;
};

type McpToolRecord = {
  serverId?: string;
  serverName?: string;
  name: string;
  description?: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    title?: string;
  };
};

type McpBridge = {
  listMcpServers?: () => Promise<McpServerRecord[] | { success?: boolean; servers?: McpServerRecord[]; error?: string }>;
  addMcpServer?: (config: {
    name: string;
    transport: 'http' | 'stdio';
    url?: string;
    allowLocal?: boolean;
    token?: string;
    command?: string;
    args?: string[];
    enabled?: boolean;
  }) => Promise<McpServerRecord | { success?: boolean; server?: McpServerRecord; error?: string }>;
  removeMcpServer?: (id: string) => Promise<{ success?: boolean; error?: string } | boolean | void>;
  toggleMcpServer?: (id: string, enabled: boolean) => Promise<McpServerRecord | { success?: boolean; server?: McpServerRecord; error?: string }>;
  discoverMcpTools?: (id: string) => Promise<McpToolRecord[] | { success?: boolean; tools?: McpToolRecord[]; error?: string }>;
};

const getMcpBridge = (): McpBridge => desktopBridge as unknown as McpBridge;

function parseArgLine(raw: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) args.push(current);
  return args;
}

function unwrapServers(res: unknown): { servers: McpServerRecord[]; error?: string } {
  if (Array.isArray(res)) return { servers: res as McpServerRecord[] };
  if (res && typeof res === 'object') {
    const obj = res as { success?: boolean; servers?: McpServerRecord[]; error?: string };
    if (obj.success === false) return { servers: [], error: obj.error || 'Could not load MCP servers.' };
    if (Array.isArray(obj.servers)) return { servers: obj.servers };
  }
  return { servers: [] };
}

function unwrapTools(res: unknown): { tools: McpToolRecord[]; error?: string } {
  if (Array.isArray(res)) return { tools: res as McpToolRecord[] };
  if (res && typeof res === 'object') {
    const obj = res as { success?: boolean; tools?: McpToolRecord[]; error?: string };
    if (obj.success === false) return { tools: [], error: obj.error || 'Could not discover MCP tools.' };
    if (Array.isArray(obj.tools)) return { tools: obj.tools };
  }
  return { tools: [] };
}

export const McpServersCard: React.FC = () => {
  const native = isNativeDesktop();
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'http' | 'stdio'>('http');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [allowLocal, setAllowLocal] = useState(false);
  const [command, setCommand] = useState('');
  const [argsLine, setArgsLine] = useState('');

  const [toolsByServer, setToolsByServer] = useState<Record<string, McpToolRecord[]>>({});
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});

  const refresh = useCallback(async () => {
    const bridge = getMcpBridge();
    if (!native || typeof bridge.listMcpServers !== 'function') return;
    setLoading(true);
    try {
      const res = await bridge.listMcpServers();
      const parsed = unwrapServers(res);
      setServers(parsed.servers);
      if (parsed.error) setError(parsed.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load MCP servers.');
    } finally {
      setLoading(false);
    }
  }, [native]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyActionBridgePreset = () => {
    setName(ACTIONBRIDGE_PRESET_NAME);
    setTransport('http');
    setUrl(ACTIONBRIDGE_PRESET_URL);
    setAllowLocal(false);
    setError('');
    setFeedback('ActionBridge preset filled. Add an optional Bearer token and click Add server.');
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const bridge = getMcpBridge();
    if (!native || typeof bridge.addMcpServer !== 'function') {
      setError('MCP connector IPC is unavailable in this build.');
      return;
    }
    setSubmitting(true);
    setError('');
    setFeedback('');
    try {
      const payload = transport === 'http'
        ? {
            name: name.trim(),
            transport: 'http' as const,
            url: url.trim(),
            allowLocal,
            ...(token.trim() ? { token: token.trim() } : {}),
            enabled: true
          }
        : {
            name: name.trim(),
            transport: 'stdio' as const,
            command: command.trim(),
            args: parseArgLine(argsLine),
            enabled: true
          };

      const res = await bridge.addMcpServer(payload);
      if (res && typeof res === 'object' && 'success' in res && res.success === false) {
        setError(res.error || 'Could not add MCP server.');
        return;
      }

      // Clear secret input immediately so the Bearer token is never held or shown back.
      setToken('');
      setName('');
      setUrl('');
      setCommand('');
      setArgsLine('');
      setAllowLocal(false);
      setFeedback('MCP server saved.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add MCP server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (server: McpServerRecord) => {
    const bridge = getMcpBridge();
    if (!native || typeof bridge.toggleMcpServer !== 'function') return;
    setBusyId(server.id);
    setError('');
    setFeedback('');
    try {
      const nextEnabled = !server.enabled;
      const res = await bridge.toggleMcpServer(server.id, nextEnabled);
      if (res && typeof res === 'object' && 'success' in res && res.success === false) {
        setError(res.error || 'Could not update MCP server.');
        return;
      }
      if (!nextEnabled) {
        setToolsByServer((prev) => {
          const next = { ...prev };
          delete next[server.id];
          return next;
        });
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not toggle MCP server.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscover = async (server: McpServerRecord) => {
    const bridge = getMcpBridge();
    if (!native || typeof bridge.discoverMcpTools !== 'function') return;
    setBusyId(server.id);
    setError('');
    setFeedback('');
    try {
      const res = await bridge.discoverMcpTools(server.id);
      const parsed = unwrapTools(res);
      if (parsed.error) {
        setError(parsed.error);
        return;
      }
      setToolsByServer((prev) => ({ ...prev, [server.id]: parsed.tools }));
      setExpandedServers((prev) => ({ ...prev, [server.id]: true }));
      setFeedback(`Discovered ${parsed.tools.length} tool${parsed.tools.length === 1 ? '' : 's'} from ${server.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not discover MCP tools.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (server: McpServerRecord) => {
    const bridge = getMcpBridge();
    if (!native || typeof bridge.removeMcpServer !== 'function') return;
    setBusyId(server.id);
    setError('');
    setFeedback('');
    try {
      const res = await bridge.removeMcpServer(server.id);
      if (res && typeof res === 'object' && 'success' in res && res.success === false) {
        setError(res.error || 'Could not remove MCP server.');
        return;
      }
      setToolsByServer((prev) => {
        const next = { ...prev };
        delete next[server.id];
        return next;
      });
      setExpandedServers((prev) => {
        const next = { ...prev };
        delete next[server.id];
        return next;
      });
      setFeedback(`Removed ${server.name}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove MCP server.');
    } finally {
      setBusyId(null);
    }
  };

  const bridgeReady = native && typeof getMcpBridge().listMcpServers === 'function';

  return (
    <SectionCard
      title="MCP servers"
      description="Connect external Streamable HTTP or local stdio MCP connectors with approval gating."
      icon={<Plug className="w-4 h-4" />}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton size="sm" variant="secondary" onClick={applyActionBridgePreset}>
            <Globe className="w-3.5 h-3.5" />
            ActionBridge preset
          </ActionButton>
          <ActionButton
            size="sm"
            variant="ghost"
            onClick={() => void refresh()}
            loading={loading}
            disabled={!bridgeReady}
            aria-label="Refresh MCP servers"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </ActionButton>
        </div>
      }
      bodyClassName="space-y-4"
    >
      {!native && (
        <p className="text-xs text-[var(--studio-muted)]">
          MCP connections are managed in the installed Windows desktop app.
        </p>
      )}

      <form onSubmit={(e) => void handleAdd(e)} className="space-y-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--studio-ink)]">Add MCP server</span>
          <div className="inline-flex rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] p-0.5">
            <button
              type="button"
              onClick={() => setTransport('http')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                transport === 'http'
                  ? 'bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                  : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
              }`}
            >
              <Globe className="w-3 h-3" />
              HTTP
            </button>
            <button
              type="button"
              onClick={() => setTransport('stdio')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                transport === 'stdio'
                  ? 'bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                  : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
              }`}
            >
              <Terminal className="w-3 h-3" />
              stdio
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--studio-muted)]">Server name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ActionBridge"
              required
              className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-xs text-[var(--studio-ink)] placeholder:text-[var(--studio-muted)] focus:outline-none focus:border-[var(--studio-accent)]"
            />
          </label>

          {transport === 'http' ? (
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--studio-muted)]">Endpoint URL</span>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/mcp"
                required
                className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--studio-ink)] placeholder:text-[var(--studio-muted)] focus:outline-none focus:border-[var(--studio-accent)]"
              />
            </label>
          ) : (
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--studio-muted)]">Command</span>
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="node"
                required
                className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--studio-ink)] placeholder:text-[var(--studio-muted)] focus:outline-none focus:border-[var(--studio-accent)]"
              />
            </label>
          )}
        </div>

        {transport === 'http' ? (
          <div className="space-y-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--studio-muted)]">
                Bearer token (optional, encrypted with Windows DPAPI and never shown again)
              </span>
              <input
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Optional Bearer token"
                className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--studio-ink)] placeholder:text-[var(--studio-muted)] focus:outline-none focus:border-[var(--studio-accent)]"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--studio-muted)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allowLocal}
                onChange={(e) => setAllowLocal(e.target.checked)}
                className="rounded border-[var(--studio-border)] accent-[var(--studio-accent)]"
              />
              Allow localhost / 127.0.0.1 HTTP for local dev servers
            </label>
          </div>
        ) : (
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--studio-muted)]">Arguments (space-separated)</span>
            <input
              type="text"
              value={argsLine}
              onChange={(e) => setArgsLine(e.target.value)}
              placeholder="path/to/server.js --stdio"
              className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--studio-ink)] placeholder:text-[var(--studio-muted)] focus:outline-none focus:border-[var(--studio-accent)]"
            />
          </label>
        )}

        <div className="flex items-center justify-end">
          <ActionButton
            type="submit"
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!native || typeof getMcpBridge().addMcpServer !== 'function'}
          >
            <Plus className="w-3.5 h-3.5" />
            Add server
          </ActionButton>
        </div>
      </form>

      {error && (
        <p role="alert" className="text-xs text-[var(--studio-vermilion)]">
          {error}
        </p>
      )}
      {feedback && (
        <p role="status" className="text-xs text-[var(--studio-muted)]">
          {feedback}
        </p>
      )}

      {servers.length === 0 ? (
        <p className="text-xs text-[var(--studio-muted)]">
          No MCP servers configured yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {servers.map((server) => {
            const tools = toolsByServer[server.id];
            const expanded = Boolean(expandedServers[server.id]);
            const isBusy = busyId === server.id;

            return (
              <div
                key={server.id}
                className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-[var(--studio-ink)]">{server.name}</span>
                      <StatusPill tone="accent">{server.transport.toUpperCase()}</StatusPill>
                      {server.hasToken && <StatusPill tone="success">Token encrypted</StatusPill>}
                      {server.allowLocal && <StatusPill tone="warning">Local allowed</StatusPill>}
                      <StatusPill tone={server.enabled ? 'success' : 'neutral'}>
                        {server.enabled ? 'Enabled' : 'Disabled'}
                      </StatusPill>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--studio-muted)] break-all">
                      {server.transport === 'http'
                        ? server.url
                        : [server.command, ...(server.args || [])].filter(Boolean).join(' ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <label className="inline-flex items-center gap-1.5 mr-1 text-[11px] text-[var(--studio-muted)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={server.enabled}
                        disabled={isBusy}
                        onChange={() => void handleToggle(server)}
                        className="rounded border-[var(--studio-border)] accent-[var(--studio-accent)]"
                      />
                      Enabled
                    </label>
                    <ActionButton
                      size="sm"
                      variant="secondary"
                      disabled={!server.enabled || isBusy}
                      loading={isBusy}
                      onClick={() => void handleDiscover(server)}
                    >
                      Discover tools
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      variant="danger"
                      disabled={isBusy}
                      onClick={() => void handleRemove(server)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </ActionButton>
                  </div>
                </div>

                {tools && (
                  <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)]">
                    <button
                      type="button"
                      onClick={() => setExpandedServers((prev) => ({ ...prev, [server.id]: !expanded }))}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-[var(--studio-ink)] cursor-pointer"
                    >
                      <span>{tools.length} discovered tool{tools.length === 1 ? '' : 's'}</span>
                      {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    {expanded && (
                      <div className="border-t border-[var(--studio-border)] divide-y divide-[var(--studio-border)]">
                        {tools.length === 0 ? (
                          <p className="px-3 py-2 text-[11px] text-[var(--studio-muted)]">
                            Server returned no tools.
                          </p>
                        ) : (
                          tools.map((tool) => {
                            const readOnly = tool.annotations?.readOnlyHint === true;
                            return (
                              <div key={tool.name} className="px-3 py-2 space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono text-[11px] font-semibold text-[var(--studio-ink)]">
                                    {tool.name}
                                  </span>
                                  <StatusPill tone={readOnly ? 'success' : 'warning'}>
                                    {readOnly ? (
                                      <>
                                        <ShieldCheck className="w-3 h-3" />
                                        Read-only
                                      </>
                                    ) : (
                                      <>
                                        <ShieldAlert className="w-3 h-3" />
                                        Approval required
                                      </>
                                    )}
                                  </StatusPill>
                                </div>
                                {tool.description && (
                                  <p className="text-[11px] text-[var(--studio-muted)] leading-relaxed">
                                    {tool.description}
                                  </p>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-[var(--studio-muted)]">
        Bearer tokens are encrypted using Windows DPAPI and never stored in plaintext. Non-read-only tools always require confirmation before running.
      </p>
    </SectionCard>
  );
};
