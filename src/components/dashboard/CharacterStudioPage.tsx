import React, { useState, useEffect } from 'react';
import { AppearancePicker } from '../ui/AppearancePicker';
import { AppSettings, CharacterId, CharacterState } from '../../types';
import { StudioCharacter } from '../characters/StudioCharacter';
import { characterCollection, getCompanionProfile } from '../characters/characterCollection';
import { desktopBridge } from '../../services/desktopBridge';
import { speechService } from '../../services/speechService';
import { Volume2, Square, ChevronDown, ChevronRight, SlidersHorizontal, Check } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton, StatusPill } from '../ui/DesktopPrimitives';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  isActive?: boolean;
}

const PREVIEW_STATES: Array<{ id: CharacterState; label: string }> = [
  { id: 'idle', label: 'Idle' },
  { id: 'waking', label: 'Waking' },
  { id: 'listening', label: 'Listening' },
  { id: 'thinking', label: 'Thinking' },
  { id: 'talking', label: 'Talking' },
  { id: 'executing', label: 'Executing' },
  { id: 'success', label: 'Success' },
  { id: 'failure', label: 'Failure' },
  { id: 'confused', label: 'Confused' },
  { id: 'sleeping', label: 'Sleeping' }
];

const CHARACTER_SAMPLE_LINES: Partial<Record<CharacterId, string>> = {
  sparky: "Hey! I'm Sparky — sharp ears, fast answers, ready whenever you call.",
  boba: "Hi there, I'm Boba. Take a breath, we can tackle everything step by step.",
  pixel: "Pixel online. Systems clear, workspace tidy, ready for your next command.",
  mochi: "Hello! I'm Mochi. I'm right beside you if you'd like to talk something through.",
  cloudie: "Good to see you. I'm Cloudie — calm focus whenever you want a second pair of eyes.",
  kiko: "Kiko here. Quiet, sharp, and standing by when you need a hand."
};

export const CharacterStudioPage: React.FC<Props> = ({ settings, onUpdateSettings, isActive = true }) => {
  const characterMode = settings.overlay.appearance === 'character';
  const [previewState, setPreviewState] = useState<CharacterState>('idle');
  const [isPreviewSpeaking, setIsPreviewSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const activeChar = getCompanionProfile(settings.characterId || 'sparky');
  const displayName = settings.characterName?.trim() || activeChar.name;

  useEffect(() => {
    if ((!isActive || !characterMode) && isPreviewSpeaking) {
      speechService.stopSpeaking();
      setIsPreviewSpeaking(false);
      setPreviewState('idle');
    }
  }, [isActive, characterMode, isPreviewSpeaking]);

  useEffect(() => {
    if (previewState !== 'talking' || !isActive || !characterMode) {
      setAudioLevel(0);
      return;
    }
    const timer = window.setInterval(() => {
      setAudioLevel(0.35 + Math.random() * 0.55);
    }, 140);
    return () => window.clearInterval(timer);
  }, [previewState, isActive, characterMode]);

  const handleSelectCharacter = (id: CharacterId) => {
    if (isPreviewSpeaking) {
      speechService.stopSpeaking();
      setIsPreviewSpeaking(false);
    }
    const profile = getCompanionProfile(id);
    onUpdateSettings({
      characterId: id,
      characterName: profile.name,
      character: {
        ...settings.character,
        id,
        name: profile.name,
        tagline: profile.tagline,
        description: profile.description,
        accentColor: profile.palette.primary,
        glowColor: profile.palette.accent,
        badge: profile.role
      }
    });
    desktopBridge.sendStateUpdate({
      characterId: id,
      characterName: profile.name,
      reaction: 'waking'
    });
    setPreviewState('waking');
    window.setTimeout(() => {
      setPreviewState((prev: CharacterState) => (prev === 'waking' ? 'idle' : prev));
    }, 850);
  };

  const toggleVoicePreview = () => {
    if (isPreviewSpeaking) {
      speechService.stopSpeaking();
      setIsPreviewSpeaking(false);
      setPreviewState('idle');
      return;
    }
    setIsPreviewSpeaking(true);
    setPreviewState('talking');
    const customRate = Number.isFinite(settings.voice?.ttsRate)
      ? Math.min(1.5, Math.max(0.7, settings.voice.ttsRate * activeChar.personality.speechRate))
      : activeChar.personality.speechRate;
    const line = CHARACTER_SAMPLE_LINES[activeChar.id] || CHARACTER_SAMPLE_LINES.sparky!;
    speechService.speak(line, {
      voiceName: settings.voice?.ttsVoice,
      characterId: activeChar.id,
      pitch: activeChar.personality.speechPitch,
      rate: customRate,
      volume: settings.voice?.ttsVolume ?? 0.9,
      muted: false,
      onEnd: () => {
        setIsPreviewSpeaking(false);
        setPreviewState('idle');
      }
    });
  };

  const overlayScale = settings.overlay?.scale ?? 1;
  const scalePct = Math.round(overlayScale * 100);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Appearance"
        description="Choose how Companio appears on your desktop."
      />

      <AppearancePicker value={settings.overlay.appearance} onChange={appearance => onUpdateSettings({ overlay: { ...settings.overlay, appearance } })} />
      <SectionCard title="Theme">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Application theme">
          {(['light', 'dark', 'system'] as const).map(theme => (
            <button type="button" key={theme} aria-pressed={settings.theme === theme}
              className={'appearance-theme-option ' + (settings.theme === theme ? 'is-selected' : '')}
              onClick={() => onUpdateSettings({ theme })}>{theme === 'system' ? 'Match Windows' : theme === 'light' ? 'Light' : 'Dark'}</button>
          ))}
        </div>
      </SectionCard>
      {characterMode && <>
      {/* Primary above-the-fold layout: 6-character selector grid + Live Active Companion stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7">
          <div
            className="grid grid-cols-2 sm:grid-cols-3 gap-3"
            role="listbox"
            aria-label="Desktop companions"
          >
            {characterCollection.map((char) => {
              const isSelected = activeChar.id === char.id;
              return (
                <button
                  key={char.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-character-card={char.id}
                  onClick={() => handleSelectCharacter(char.id)}
                  className={`group relative flex flex-col items-center rounded-xl border p-3.5 text-center transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] shadow-sm'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface-2)]'
                  }`}
                >
                  {isSelected && (
                    <span
                      className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--studio-accent)] text-[var(--studio-accent-ink)]"
                      aria-label="Active character"
                    >
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                  <div className="flex h-24 items-center justify-center">
                    <StudioCharacter
                      characterId={char.id}
                      state={isSelected ? previewState : 'idle'}
                      scale={0.54}
                      paused={!isActive || (isSelected && previewState === 'idle')}
                    />
                  </div>
                  <div className="mt-1.5 w-full">
                    <div className="text-xs font-semibold text-[var(--studio-ink)] flex items-center justify-center gap-1.5">
                      <span>{char.name}</span>
                    </div>
                    <div className="text-[11px] text-[var(--studio-muted)] truncate">
                      {char.species} · {char.role}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <SectionCard className="lg:col-span-5" bodyClassName="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-lg font-semibold text-[var(--studio-ink)] truncate">
                  {displayName}
                </h3>
                <span className="text-[11px] font-medium text-[var(--studio-accent)]">Active</span>
              </div>
              <p className="text-xs text-[var(--studio-muted)] mt-0.5">
                {activeChar.species} · {activeChar.tagline}
              </p>
            </div>
          </div>

          <div
            className="flex flex-col items-center justify-center rounded-xl bg-[var(--studio-surface-2)] py-5 px-4 min-h-[200px]"
          >
            <StudioCharacter
              characterId={activeChar.id}
              state={previewState}
              reactionId={previewState}
              customColor={settings.character?.accentColor || activeChar.palette.primary}
              customAccent={settings.character?.glowColor || activeChar.palette.accent}
              scale={1.08}
              audioLevel={audioLevel}
              paused={!isActive}
            />
            <div className="mt-2 flex items-center gap-2 text-[11px] text-[var(--studio-muted)]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: activeChar.palette.primary }}
              />
              <span className="capitalize">{previewState}</span>
              <span>·</span>
              <span>Rate {activeChar.personality.speechRate.toFixed(2)}x</span>
            </div>
          </div>

          <p className="text-xs text-[var(--studio-muted)] leading-relaxed">
            {activeChar.description}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <ActionButton
              variant={isPreviewSpeaking ? 'danger' : 'primary'}
              onClick={toggleVoicePreview}
              aria-label={isPreviewSpeaking ? 'Stop Voice' : 'Preview Voice'}
            >
              {isPreviewSpeaking ? <Square className="w-3.5 h-3.5 fill-current" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{isPreviewSpeaking ? 'Stop Voice' : 'Preview Voice'}</span>
            </ActionButton>

            <label className="flex flex-1 min-w-[150px] items-center gap-2.5 text-xs text-[var(--studio-muted)]">
              <span className="shrink-0 font-medium">Size {scalePct}%</span>
              <input
                type="range"
                min={0.75}
                max={1.25}
                step={0.05}
                aria-label="Character overlay scale"
                value={overlayScale}
                onChange={(e) => {
                  const nextScale = parseFloat(e.target.value);
                  onUpdateSettings({
                    overlay: { ...settings.overlay, scale: nextScale }
                  });
                }}
                className="w-full accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>
          </div>
        </SectionCard>
      </div>

      {/* Collapsible Advanced Customization & Expression Tester */}
      <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)]">
        <button
          type="button"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          aria-expanded={advancedOpen}
          className="w-full flex items-center justify-between px-5 py-3 text-left text-xs font-semibold text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)] rounded-xl transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--studio-muted)]" />
            <span>Customize name &amp; test expressions</span>
          </span>
          {advancedOpen ? (
            <ChevronDown className="w-4 h-4 text-[var(--studio-muted)]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--studio-muted)]" />
          )}
        </button>

        {advancedOpen && (
          <div className="border-t border-[var(--studio-border)] px-5 py-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label htmlFor="companio-name-input" className="block text-xs font-semibold text-[var(--studio-ink)] mb-1">
                  Display Name
                </label>
                <input
                  id="companio-name-input"
                  type="text"
                  maxLength={24}
                  value={settings.characterName ?? activeChar.name}
                  onChange={(e) => onUpdateSettings({ characterName: e.target.value })}
                  placeholder={activeChar.name}
                  className="w-full rounded-lg border px-3 py-1.5 text-xs"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-[var(--studio-ink)] mb-1">
                  Personality &amp; Voice Match
                </div>
                <div className="text-xs text-[var(--studio-muted)]">
                  {activeChar.personality.tone}
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[var(--studio-ink)] mb-2">
                Reaction State Preview
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PREVIEW_STATES.map((item) => {
                  const selected = previewState === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (isPreviewSpeaking && item.id !== 'talking') {
                          speechService.stopSpeaking();
                          setIsPreviewSpeaking(false);
                        }
                        setPreviewState(item.id);
                        desktopBridge.sendStateUpdate({ reaction: item.id });
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
      </>}
    </div>
  );
};
