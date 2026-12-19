import React, { useMemo, useRef, useState } from 'react';
import { TOOL_CATALOG, type ToolSchema } from '../../services/toolCatalog';
import { buildDashboardParams, isChatOnly, parameterChoices, runDashboardTool, toolMatches, type DashboardActionResult } from '../../services/dashboardToolRunner';
import { ArrowRight, Play, Search, ShieldCheck } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton, StatusPill, EmptyState } from '../ui/DesktopPrimitives';

const categories = ['All', 'Browser', 'Windows Apps', 'Audio & Media', 'System'];
const fieldClass = 'w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-2 text-sm';

export const AutomationPage: React.FC<{ isActive?: boolean; onLaunchOverlay: () => void }> = ({ onLaunchOverlay }) => {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [result, setResult] = useState<DashboardActionResult | null>(null);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const filteredTools = useMemo(() => TOOL_CATALOG.filter(tool =>
    (selectedCategory === 'All' || tool.category === selectedCategory) && toolMatches(tool, searchQuery)
  ), [selectedCategory, searchQuery]);
  const selected = filteredTools.find(tool => tool.id === selectedId);
  const chatOnly = !!selected && isChatOnly(selected.id);

  const selectTool = (tool: ToolSchema) => {
    if (runningRef.current) return;
    setSelectedId(tool.id);
    setFields({});
    setResult(null);
    // Move keyboard focus into the selected detail panel so its form is easy to reach.
    requestAnimationFrame(() => detailRef.current?.focus({ preventScroll: false }));
  };

  const run = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || chatOnly || runningRef.current) return;
    let params: Record<string, unknown>;
    try {
      params = buildDashboardParams(selected, fields);
    } catch (error) {
      setResult({ kind: 'error', message: error instanceof Error ? error.message : 'Check the inputs.' });
      return;
    }
    runningRef.current = true;
    setRunning(true);
    setResult(null);
    try {
      setResult(await runDashboardTool(selected.id, params, selected.name));
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Automation & Tools" description="Find a desktop or browser action, configure its inputs, and run it directly." />
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--studio-muted-2)]" />
          <input value={searchQuery} disabled={running} onChange={e => { setSearchQuery(e.target.value); setSelectedId(null); setResult(null); }}
            placeholder="Search tools, apps, or commands…" aria-label="Filter automation tools" className={fieldClass + ' pl-9'} />
        </div>
        <div className="flex items-center flex-wrap gap-2" aria-label="Tool categories">
          {categories.map(category => (
            <button key={category} type="button" aria-pressed={selectedCategory === category} disabled={running}
              onClick={() => { setSelectedCategory(category); setSelectedId(null); setResult(null); }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${selectedCategory === category
                ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'}`}>
              {category}
            </button>
          ))}
          <span className="ml-auto text-xs text-[var(--studio-muted)]">{filteredTools.length} tools</span>
        </div>
      </div>
      {!filteredTools.length ? (
        <EmptyState icon={<Search className="w-4 h-4" />} title="No matching tools"
          description="Try searching for an app name or a different action."
          action={<ActionButton onClick={() => { setSearchQuery(''); setSelectedCategory('All'); }}>Reset filter</ActionButton>} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4 items-start">
          <div className="space-y-2 max-h-[58vh] overflow-y-auto pr-1" aria-label="Available tools">
            {filteredTools.map(tool => (
              <button key={tool.id} type="button" onClick={() => selectTool(tool)} aria-pressed={selected?.id === tool.id} disabled={running}
                className={`w-full flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-60 ${selected?.id === tool.id
                  ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:bg-[var(--studio-surface-2)]'}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-[var(--studio-ink)]">{tool.name}</div>
                  <div className="text-xs text-[var(--studio-muted)] mt-0.5">{tool.category}{isChatOnly(tool.id) ? ' · Companion chat' : ''}</div>
                </div>
                <ArrowRight className="w-4 h-4 shrink-0 text-[var(--studio-muted)]" />
              </button>
            ))}
          </div>
          <div ref={detailRef} tabIndex={-1} role="region" className="lg:sticky lg:top-4 order-first lg:order-none min-w-0 outline-none" aria-label="Tool details">
            {selected ? (
              <SectionCard title={selected.name} description={selected.description}
                action={<StatusPill tone={chatOnly ? 'warning' : 'neutral'}>{chatOnly ? 'Companion chat' : 'Direct action'}</StatusPill>}
                bodyClassName="space-y-4">
                {!!selected.permissionsRequired.length && <p className="flex gap-2 text-xs text-[var(--studio-muted)]"><ShieldCheck className="w-4 h-4 shrink-0" />{selected.permissionsRequired.join(' · ')}</p>}
                {chatOnly ? (
                  <div className="space-y-3">
                    <p className="text-sm text-[var(--studio-muted)]">Use companion chat so this action can follow its normal planning and review process.</p>
                    <ActionButton variant="primary" onClick={onLaunchOverlay}>Open companion <ArrowRight className="w-3.5 h-3.5" /></ActionButton>
                  </div>
                ) : (
                  <form onSubmit={run} className="space-y-4">
                    {selected.parameters.map(parameter => {
                      const options = parameter.type === 'boolean' ? ['true', 'false'] : parameterChoices(selected.id, parameter.name);
                      const value = fields[parameter.name] || '';
                      const update = (next: string) => { setFields(prev => ({ ...prev, [parameter.name]: next })); setResult(null); };
                      return (
                        <label key={parameter.name} className="block space-y-1.5">
                          <span className="block text-xs font-semibold text-[var(--studio-ink)] capitalize">{parameter.name}{!parameter.required && ' (optional)'}</span>
                          <span className="block text-xs text-[var(--studio-muted)]">{parameter.description}</span>
                          {options ? <select className={fieldClass} value={value} required={parameter.required} disabled={running} onChange={e => update(e.target.value)}>
                            <option value="">Choose…</option>
                            {options.map(option => <option key={option} value={option}>{option === 'true' ? 'Yes' : option === 'false' ? 'No' : option}</option>)}
                          </select> : parameter.type === 'array' ?
                            <textarea className={fieldClass} rows={4} value={value} placeholder="One URL per line" required={parameter.required} disabled={running} onChange={e => update(e.target.value)} /> :
                            <input className={fieldClass} type={parameter.type === 'number' ? 'number' : 'text'} value={value}
                              required={parameter.required} disabled={running} onChange={e => update(e.target.value)}
                              min={parameter.name === 'level' ? 0 : parameter.name === 'delta' ? -100 : undefined}
                              max={['level', 'delta'].includes(parameter.name) ? 100 : undefined} />}
                        </label>
                      );
                    })}
                    <ActionButton variant="primary" type="submit" loading={running}>{!running && <Play className="w-3.5 h-3.5" />}{running ? 'Running…' : 'Run action'}</ActionButton>
                  </form>
                )}
                {result && <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3 space-y-2" role="status" aria-live="polite">
                  <StatusPill tone={result.kind === 'verified' ? 'success' : result.kind === 'unverified' ? 'warning' : 'danger'}>
                    {result.kind === 'verified' ? 'Verified' : result.kind === 'unverified' ? 'Unverified' : 'Failed'}
                  </StatusPill>
                  <p className="text-sm text-[var(--studio-ink)] break-words whitespace-pre-wrap">{result.message}</p>
                </div>}
                {!!selected.samplePrompts.length && <div className="border-t border-[var(--studio-border)] pt-3">
                  <div className="text-xs font-semibold text-[var(--studio-ink)] mb-1">Try saying</div>
                  {selected.samplePrompts.slice(0, 2).map(prompt => <p key={prompt} className="text-xs text-[var(--studio-muted)] leading-relaxed">{prompt}</p>)}
                </div>}
              </SectionCard>
            ) : <SectionCard><p className="text-sm text-[var(--studio-muted)]">Select a tool to see its inputs and execution options.</p></SectionCard>}
          </div>
        </div>
      )}
    </div>
  );
};
