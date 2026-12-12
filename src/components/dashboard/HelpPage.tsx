import React from 'react';
import { Terminal, Globe, Volume2, Sparkles, BookOpen, ShieldCheck } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton } from '../ui/DesktopPrimitives';

interface Props {
  onStartOnboarding: () => void;
  isActive?: boolean;
}

export const HelpPage: React.FC<Props> = ({ onStartOnboarding }) => {
  const commandSections = [
    {
      title: 'Browser & YouTube',
      icon: Globe,
      examples: [
        '"Open YouTube." (your default browser)',
        '"Open github.com/Syed-Nazeer-07/companio."',
        '"Search Google for React hooks."',
        '"Pause the current YouTube video." (Companio-controlled Edge session)'
      ]
    },
    {
      title: 'Windows Desktop',
      icon: Terminal,
      examples: [
        '"Open Calculator." / "Open Notepad."',
        '"Open File Explorer." / "Open Downloads folder."',
        '"Open VS Code." / "Open Task Manager."',
        '"Take a screenshot."'
      ]
    },
    {
      title: 'Volume & Notes',
      icon: Volume2,
      examples: [
        '"Set volume to 60%." / "Lower volume."',
        '"Mute the audio." / "Unmute the sound."',
        '"Remember that my exam is Monday."',
        '"Show my notes." / "Clear notes." (requires confirmation)'
      ]
    },
    {
      title: 'Approval-First Workflows',
      icon: Sparkles,
      examples: [
        '"Open Notepad and set volume to 45%."',
        '"Open YouTube and search Google for Python tutorials."',
        'Multi-step and higher-risk actions always request confirmation.',
        'Local AI or optional cloud providers only plan allowlisted tools.'
      ]
    }
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Help & Docs"
        description="Command patterns, safety boundaries, and guided setup access."
        actions={
          <ActionButton variant="primary" onClick={onStartOnboarding}>
            <BookOpen className="w-3.5 h-3.5" />
            <span>Run Setup Wizard</span>
          </ActionButton>
        }
      />

      <SectionCard
        icon={<ShieldCheck className="w-4 h-4" />}
        title="How Command Routing Works"
        bodyClassName="text-xs text-[var(--studio-muted)] leading-relaxed"
      >
        Clear single-action commands such as <code className="font-mono text-[var(--studio-ink)]">open</code>,{' '}
        <code className="font-mono text-[var(--studio-ink)]">set</code>,{' '}
        <code className="font-mono text-[var(--studio-ink)]">search</code>, or{' '}
        <code className="font-mono text-[var(--studio-ink)]">save</code> use fast deterministic execution where allowed.
        Ambiguous or multi-step requests invoke your configured local or cloud model (when ready) and prompt for explicit approval before modifying files or system state.
      </SectionCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {commandSections.map((sec) => {
          const Icon = sec.icon;
          return (
            <SectionCard key={sec.title} title={sec.title} icon={<Icon className="w-4 h-4" />}>
              <ul className="space-y-2">
                {sec.examples.map((ex) => (
                  <li
                    key={ex}
                    className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--studio-ink)]"
                  >
                    {ex}
                  </li>
                ))}
              </ul>
            </SectionCard>
          );
        })}
      </div>
    </div>
  );
};
