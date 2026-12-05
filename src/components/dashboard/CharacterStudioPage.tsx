import React, { useState, useEffect } from 'react';
import { AppSettings, CharacterId, CharacterState } from '../../types';
import { CharacterRenderer } from '../characters/CharacterRenderer';
import { characterCollection } from '../characters/characterCollection';
import { speechService } from '../../services/speechService';
import { Check, Sliders, Volume2, MessageCircle } from 'lucide-react';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
}

export const CharacterStudioPage: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [previewState, setPreviewState] = useState<CharacterState>('idle');
  const [previewAudioLevel, setPreviewAudioLevel] = useState(0);
  const [previewingVoice, setPreviewingVoice] = useState(false);

  const characters = characterCollection;
  const activeProfile = characters.find((c) => c.id === settings.characterId) || characters[0];

  useEffect(() => () => {
    speechService.stopSpeaking();
  }, []);

  useEffect(() => {
    if (previewState !== 'talking') {
      setPreviewAudioLevel(0);
      return;
    }
    let phase = 0;
    const timer = window.setInterval(() => {
      phase += 0.45;
      setPreviewAudioLevel(Number((0.35 + Math.abs(Math.sin(phase)) * 0.55).toFixed(2)));
    }, 110);
    return () => window.clearInterval(timer);
  }, [previewState]);

  const handleSelect = (id: CharacterId) => {
    if (previewingVoice) {
      speechService.stopSpeaking();
      setPreviewingVoice(false);
    }
    onUpdateSettings({ characterId: id });
  };

  const handlePreviewVoice = () => {
    if (previewingVoice) {
      speechService.stopSpeaking();
      setPreviewingVoice(false);
      setPreviewState('idle');
      return;
    }
    const lines: Record<string, string> = {
      sparky: `Hi! I'm Sparky, ready to organize your Windows workflow and keep everything verified.`,
      boba: `Hey there, I'm Boba. Steady, cozy, and right here whenever you want a hand.`,
      pixel: `Hey! Pixel here — fast lookups, quick actions, let's build something cool!`,
      mochi: `Hello, I'm Mochi. Quiet when you focus, responsive whenever you summon me.`,
      cloudie: `Good day, I'm Cloudie. Tell me what you are working on and we'll plan it cleanly.`,
      kiko: `I'm Kiko. Poised and attentive — summon me anytime on your desktop.`
    };
    setPreviewingVoice(true);
    setPreviewState('talking');
    speechService.speak(lines[activeProfile.id] || lines.sparky, {
      characterId: activeProfile.id,
      rate: settings.voice.ttsRate,
      pitch: settings.voice.ttsPitch,
      volume: settings.voice.ttsVolume,
      muted: false,
      onAudioLevel: (lvl) => setPreviewAudioLevel(lvl),
      onEnd: () => {
        setPreviewingVoice(false);
        setPreviewState('idle');
      }
    });
  };

  const testStates: CharacterState[] = [
    'idle',
    'waking',
    'listening',
    'thinking',
    'talking',
    'success',
    'confused',
    'sleeping'
  ];

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      <div>
        <h2 className="text-2xl font-bold text-slate-900 mb-1.5">Character Studio</h2>
        <p className="text-sm text-slate-600">
          Choose a distinctive companion and preview its actual interaction states before using it on your desktop.
        </p>
      </div>

      {/* Main Studio Viewport */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Interactive Preview & State Tester */}
        <div className="acrylic-card rounded-2xl p-6 flex flex-col items-center justify-between border border-slate-200 min-h-[380px] shadow-sm">
          <div className="w-full flex items-center justify-between text-xs text-slate-500 pb-3 border-b border-slate-100">
            <span className="font-bold text-slate-800">Live Animation Preview</span>
            <span className="capitalize text-zinc-900 font-semibold">State: {previewState}</span>
          </div>

          <div className="relative w-48 h-56 flex items-center justify-center my-4">
            <CharacterRenderer
              characterId={settings.characterId}
              state={previewState}
              scale={settings.overlay.scale}
              audioLevel={previewAudioLevel}
            />
          </div>

          {/* Animation State Tester Buttons */}
          <div className="w-full space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider">Trigger Expression:</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePreviewVoice}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                    previewingVoice
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <MessageCircle className="w-3 h-3" />
                  {previewingVoice ? 'Stop voice' : 'Preview Voice'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewState((prev) => (prev === 'talking' ? 'idle' : 'talking'))}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                    previewState === 'talking'
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200'
                  }`}
                >
                  <Volume2 className="w-3 h-3" />
                  {previewState === 'talking' ? 'Stop speaking' : 'Preview Speaking'}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {testStates.map((st) => (
                <button
                  key={st}
                  onClick={() => setPreviewState(st)} aria-pressed={previewState === st}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-all ${
                    previewState === st
                      ? 'bg-zinc-900 text-white shadow-sm'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Customization Controls */}
        <div className="lg:col-span-2 acrylic-card rounded-2xl p-6 space-y-6 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-zinc-800" />
            <span>Companion Customization</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Assistant Name
              </label>
              <input
                type="text"
                value={settings.characterName}
                onChange={(e) => onUpdateSettings({ characterName: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm font-semibold focus:outline-none focus:border-zinc-700 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Character Scale: {Math.round(settings.overlay.scale * 100)}%
              </label>
              <input
                type="range"
                min="0.6"
                max="1.4"
                step="0.05"
                value={settings.overlay.scale}
                onChange={(e) => onUpdateSettings({
                  overlay: { ...settings.overlay, scale: parseFloat(e.target.value) }
                })}
                className="w-full accent-zinc-900 h-2 bg-slate-200 rounded-lg cursor-pointer mt-3"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900">{activeProfile.name} · {activeProfile.role}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: activeProfile.accent }} />
                Optic signature
              </span>
            </div>
            <p className="text-slate-600"><strong className="text-slate-800">Personality:</strong> {activeProfile.personality}</p>
            <p className="text-slate-600"><strong className="text-slate-800">Optics:</strong> {activeProfile.opticsStyle}</p>
            <p className="text-slate-600"><strong className="text-slate-800">Voice cadence:</strong> {activeProfile.voiceSummary}</p>
          </div>
        </div>
      </div>

      {/* Character Gallery Grid */}
      <div>
        <h3 className="text-base font-bold text-slate-900 mb-4">Companion collection</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {characters.map((char) => {
            const isSelected = settings.characterId === char.id;
            return (
              <button type="button"
                key={char.id}
                aria-pressed={isSelected}
                onClick={() => handleSelect(char.id)}
                className={`acrylic-card rounded-2xl p-5 cursor-pointer relative border transition-all text-left ${
                  isSelected
                    ? 'border-zinc-900 ring-2 ring-zinc-900/15 bg-zinc-100/70 shadow-md'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {isSelected && (
                  <div className="absolute top-4 right-4 w-6 h-6 rounded-full bg-zinc-900 text-white flex items-center justify-center shadow-md">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </div>
                )}

                <div className="h-28 flex items-center justify-center mb-3">
                  <CharacterRenderer characterId={char.id} state="idle" scale={0.7} />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h4 className="font-bold text-slate-900 text-base">{char.name}</h4>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold border border-slate-200">
                      {char.role}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {char.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
