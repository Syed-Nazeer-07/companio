import React, { useState } from 'react';
import { TOOL_CATALOG, ToolSchema } from '../../services/toolCatalog';
import { desktopBridge } from '../../services/desktopBridge';
import { Play, CheckCircle2, AlertCircle, ShieldCheck, Search } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton, StatusPill, EmptyState } from '../ui/DesktopPrimitives';

export const AutomationPage: React.FC<{ isActive?: boolean }> = () => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [testingToolId, setTestingToolId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, any>>({});

  const categories = ['All', 'Browser', 'Windows Apps', 'Audio & Media', 'System'];

  const filteredTools = TOOL_CATALOG.filter((tool) => {
    const matchesCategory = selectedCategory === 'All' || tool.category === selectedCategory;
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      tool.name.toLowerCase().includes(q) ||
      tool.description.toLowerCase().includes(q) ||
      tool.id.toLowerCase().includes(q);
    return matchesCategory && matchesQuery;
  });

  const handleTestTool = async (tool: ToolSchema) => {
    setTestingToolId(tool.id);
    setTestResults((prev) => ({ ...prev, [tool.id]: { loading: true } }));

    let params: Record<string, unknown> = {};
    if (tool.id === 'browser.youtube.search_and_play') {
      params = { creator: 'CarryMinati', topic: '' };
    } else if (tool.id === 'browser.youtube.control') {
      params = { action: 'pause' };
    } else if (tool.id === 'browser.search_google') {
      params = { query: 'Windows 11 ARM64 Snapdragon X Elite' };
    } else if (tool.id === 'browser.open_url') {
      params = { url: 'https://github.com' };
    } else if (tool.id === 'win.explorer.open') {
      params = { folder: 'downloads' };
    } else if (tool.id === 'win.volume.set') {
      params = { level: 60 };
    } else if (tool.id === 'win.volume.mute') {
      params = { mute: false };
    } else if (tool.id === 'win.spotify.play_track') {
      params = { query: 'Graffitia Green Day' };
    } else if (tool.id === 'win.media.control') {
      params = { action: 'play' };
    }

    const missing = tool.parameters.filter((parameter) => parameter.required && !(parameter.name in params));
    if (
      missing.length ||
      tool.id.startsWith('utility.') ||
      ['win.system.lock', 'win.recyclebin.empty', 'win.clipboard.clear'].includes(tool.id)
    ) {
      setTestResults((prev) => ({
        ...prev,
        [tool.id]: {
          loading: false,
          success: false,
          verified: false,
          error: missing.length
            ? 'Test inputs required: ' + missing.map((x) => x.name).join(', ')
            : 'Requires a direct prompt with confirmation.'
        }
      }));
      setTestingToolId(null);
      return;
    }

    try {
      const result = await desktopBridge.executeTool(tool.id, params);
      setTestResults((prev) => ({
        ...prev,
        [tool.id]: {
          loading: false,
          success: result?.success === true && result?.verified === true,
          message: result?.message || 'Operation executed',
          error: result?.error,
          verified: result?.verified === true
        }
      }));
    } catch (err: any) {
      setTestResults((prev) => ({
        ...prev,
        [tool.id]: {
          loading: false,
          success: false,
          error: err.message,
          verified: false
        }
      }));
    } finally {
      setTestingToolId(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Automation & Tools"
        description="Inspect allowlisted Windows & browser actions, required permissions, and live verification outcomes."
      />

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Tool categories">
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)] font-semibold'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--studio-muted-2)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter tools…"
            aria-label="Filter automation tools"
            className="w-full rounded-lg border pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {filteredTools.length === 0 ? (
        <EmptyState
          icon={<Search className="w-4 h-4" />}
          title="No matching tools"
          description="Try clearing the search query or selecting All categories."
          action={
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => {
                setSelectedCategory('All');
                setSearchQuery('');
              }}
            >
              Reset filter
            </ActionButton>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredTools.map((tool) => {
            const testStatus = testResults[tool.id];
            const isTesting = testingToolId === tool.id;
            return (
              <SectionCard key={tool.id} bodyClassName="flex flex-col justify-between gap-3 h-full">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <StatusPill tone="neutral">{tool.category}</StatusPill>
                    <span className="font-mono text-[11px] text-[var(--studio-muted-2)] truncate">
                      {tool.id}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-[var(--studio-ink)]">{tool.name}</h3>
                  <p className="text-xs text-[var(--studio-muted)] leading-relaxed">{tool.description}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {tool.permissionsRequired.map((perm) => (
                      <span
                        key={perm}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-muted)]"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        {perm}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-[var(--studio-border)] pt-3">
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleTestTool(tool)}
                    loading={isTesting}
                  >
                    {!isTesting && <Play className="w-3 h-3 fill-current" />}
                    <span>{isTesting ? 'Verifying…' : 'Test Action'}</span>
                  </ActionButton>

                  {testStatus && !testStatus.loading && (
                    <div className="text-[11px] font-medium flex items-center gap-1 min-w-0">
                      {testStatus.success ? (
                        <span className="inline-flex items-center gap-1 text-[var(--studio-success)]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Verified</span>
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[var(--studio-vermilion)] truncate"
                          title={testStatus.error}
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{testStatus.error || 'Failed'}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </SectionCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
