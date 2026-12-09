import React, { useEffect, useState } from 'react';
import { CharacterId, CharacterReactionId, CharacterState } from '../../types';
import { characterCollection } from './characterCollection';

interface OpticsPalette {
  core: string;
  soft: string;
  dim: string;
  accent: string;
  angled?: boolean;
  round?: boolean;
}

const OPTICS_PALETTES: Record<string, OpticsPalette> = {
  sparky: { core: '#f4f6f9', soft: '#b8c0ce', dim: '#525968', accent: '#ffffff' },
  boba: { core: '#eae5dc', soft: '#b8b1a6', dim: '#5c5852', accent: '#f5f2eb', round: true },
  pixel: { core: '#e5e9f0', soft: '#9aa4b5', dim: '#4b5362', accent: '#ffffff' },
  mochi: { core: '#f5f6f8', soft: '#c2c8d4', dim: '#5a606e', accent: '#ffffff', round: true },
  cloudie: { core: '#e2e8f2', soft: '#94a3b8', dim: '#475569', accent: '#f8fafc', round: true },
  kiko: { core: '#eef2f6', soft: '#9ca3af', dim: '#4b5563', accent: '#ffffff', angled: true },
};

function renderLensPair(
  lx: number,
  rx: number,
  y: number,
  w: number,
  h: number,
  palette: OpticsPalette,
  dx = 0,
  dy = 0
) {
  if (palette.round) {
    const rad = Math.max(2.6, Math.min(w, h) * 0.56);
    return (
      <g>
        <circle cx={lx + dx} cy={y + dy} r={rad} fill={palette.core} />
        <circle cx={rx + dx} cy={y + dy} r={rad} fill={palette.core} />
        <circle cx={lx + dx - 1} cy={y + dy - 1} r={rad * 0.34} fill={palette.accent} opacity="0.85" />
        <circle cx={rx + dx - 1} cy={y + dy - 1} r={rad * 0.34} fill={palette.accent} opacity="0.85" />
      </g>
    );
  }
  if (palette.angled) {
    const hw = w * 0.56;
    const hh = h * 0.52;
    return (
      <g>
        <path d={`M${lx + dx - hw} ${y + dy - hh * 0.6} L${lx + dx + hw} ${y + dy - hh * 0.1} L${lx + dx + hw * 0.7} ${y + dy + hh} L${lx + dx - hw * 0.85} ${y + dy + hh * 0.65} Z`} fill={palette.core} />
        <path d={`M${rx + dx + hw} ${y + dy - hh * 0.6} L${rx + dx - hw} ${y + dy - hh * 0.1} L${rx + dx - hw * 0.7} ${y + dy + hh} L${rx + dx + hw * 0.85} ${y + dy + hh * 0.65} Z`} fill={palette.core} />
      </g>
    );
  }
  return (
    <g>
      <rect x={lx + dx - w / 2} y={y + dy - h / 2} width={w} height={h} rx={Math.min(w, h) / 2} fill={palette.core} />
      <rect x={rx + dx - w / 2} y={y + dy - h / 2} width={w} height={h} rx={Math.min(w, h) / 2} fill={palette.core} />
    </g>
  );
}

function renderCharacterOptics(
  characterId: CharacterId,
  state: CharacterState,
  reactionId: CharacterReactionId,
  blinkClass: string,
  audioLevel: number
) {
  const palette = OPTICS_PALETTES[characterId] || OPTICS_PALETTES.sparky;
  const lx = 63;
  const rx = 97;
  const visorY = 74;
  const level = Number.isFinite(audioLevel) ? Math.max(0.12, Math.min(1, audioLevel)) : 0.32;

  const gazeDx = state === 'thinking' ? 3 : (state === 'confused' || reactionId === 'confused') ? -2 : 0;
  const gazeDy = state === 'thinking' ? -2 : state === 'waking' ? -1 : state === 'failure' ? 1.5 : 0;

  const renderOptics = () => {
    if (state === 'sleeping') {
      return (
        <g>
          <line x1={lx - 6} y1={visorY + 1} x2={lx + 6} y2={visorY + 1} stroke={palette.dim} strokeWidth="2" strokeLinecap="round" />
          <line x1={rx - 6} y1={visorY + 1} x2={rx + 6} y2={visorY + 1} stroke={palette.dim} strokeWidth="2" strokeLinecap="round" />
          <g className="companio-zzz" fill={palette.soft} fontSize="10" fontWeight="600" fontFamily="ui-monospace, Consolas, monospace">
            <text x="122" y="45" opacity="0.72">z</text>
            <text x="130" y="36" fontSize="11.5" opacity="0.52">Z</text>
          </g>
        </g>
      );
    }

    if (state === 'failure') {
      return (
        <g>
          <g stroke="#e07b72" strokeWidth="2.2" strokeLinecap="round">
            <path d={`M${lx - 4.5} ${visorY - 4} L${lx + 4.5} ${visorY + 4} M${lx + 4.5} ${visorY - 4} L${lx - 4.5} ${visorY + 4}`} />
            <path d={`M${rx - 4.5} ${visorY - 4} L${rx + 4.5} ${visorY + 4} M${rx + 4.5} ${visorY - 4} L${rx - 4.5} ${visorY + 4}`} />
          </g>
          <rect x="64" y="86" width="32" height="2" rx="1" fill="#e07b72" opacity="0.75" />
        </g>
      );
    }

    if (state === 'success' || reactionId === 'excited' || reactionId === 'proud') {
      return (
        <g>
          <g fill="none" stroke={palette.accent} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d={`M${lx - 6.5} ${visorY + 2} L${lx} ${visorY - 4.5} L${lx + 6.5} ${visorY + 2}`} />
            <path d={`M${rx - 6.5} ${visorY + 2} L${rx} ${visorY - 4.5} L${rx + 6.5} ${visorY + 2}`} />
          </g>
          <path d="M123 47 L124.6 50.8 L128.4 52.4 L124.6 54 L123 57.8 L121.4 54 L117.6 52.4 L121.4 50.8 Z" fill="#e5e7eb" opacity="0.9" />
        </g>
      );
    }

    if (state === 'waking') {
      return (
        <g>
          {renderLensPair(lx, rx, visorY - 1, 10, 12, palette, 0, -0.5)}
          <rect x="67" y="87" width="26" height="2" rx="1" fill={palette.soft} opacity="0.8" />
        </g>
      );
    }

    if (state === 'listening') {
      return (
        <g>
          {renderLensPair(lx, rx, visorY - 2, 10, 11.5, palette, 0, 0)}
          <g fill={palette.accent}>
            <rect x="70" y="85" width="2.4" height="5" rx="1.2" opacity="0.75" />
            <rect x="75" y="83.5" width="2.4" height="8" rx="1.2" opacity="0.95" />
            <rect x="80" y="84.5" width="2.4" height="6" rx="1.2" opacity="0.85" />
            <rect x="85" y="83" width="2.4" height="9" rx="1.2" opacity="0.95" />
            <rect x="90" y="85" width="2.4" height="5" rx="1.2" opacity="0.75" />
          </g>
        </g>
      );
    }

    if (state === 'talking') {
      const hMid = 4 + level * 8.5;
      const hSide = 3 + level * 5.2;
      const hOuter = 2.4 + level * 3.0;
      const waveY = 86;
      return (
        <g>
          {renderLensPair(lx, rx, visorY - 3, 9.5, 8.5, palette, 0, 0)}
          <g fill={palette.accent}>
            <rect x="67" y={waveY - hOuter / 2} width="2.5" height={hOuter} rx="1.25" opacity="0.72" />
            <rect x="72.5" y={waveY - hSide / 2} width="2.5" height={hSide} rx="1.25" opacity="0.88" />
            <rect x="78.5" y={waveY - hMid / 2} width="3" height={hMid} rx="1.5" opacity="1" />
            <rect x="84.5" y={waveY - hSide / 2} width="2.5" height={hSide} rx="1.25" opacity="0.88" />
            <rect x="90" y={waveY - hOuter / 2} width="2.5" height={hOuter} rx="1.25" opacity="0.72" />
          </g>
        </g>
      );
    }

    if (state === 'executing') {
      return (
        <g>
          {renderLensPair(lx, rx, visorY - 2, 11, 7, palette, 0, 0)}
          <rect x="58" y="86" width="44" height="2.6" rx="1.3" fill={palette.dim} />
          <rect x="58" y="86" width="24" height="2.6" rx="1.3" fill={palette.accent} />
        </g>
      );
    }

    if (state === 'thinking') {
      return (
        <g>
          {renderLensPair(lx, rx, visorY - 2, 9.5, 7, palette, gazeDx, gazeDy)}
          <g fill={palette.soft} className="companio-think-scan">
            <rect x="69" y="86" width="4" height="2.6" rx="1.3" opacity="0.55" />
            <rect x="76" y="86" width="8" height="2.6" rx="1.3" opacity="0.95" />
            <rect x="87" y="86" width="4" height="2.6" rx="1.3" opacity="0.55" />
          </g>
        </g>
      );
    }

    if (state === 'confused' || reactionId === 'confused') {
      return (
        <g>
          <rect x={lx - 5} y={visorY - 5} width="10" height="8" rx="3.5" fill={palette.core} />
          <rect x={rx - 5} y={visorY - 1} width="10" height="4.5" rx="2.2" fill={palette.soft} />
          <line x1="72" y1="87" x2="88" y2="85" stroke={palette.soft} strokeWidth="2" strokeLinecap="round" />
        </g>
      );
    }

    if (reactionId === 'playful') {
      return (
        <g className={blinkClass}>
          {renderLensPair(lx, lx, visorY - 1, 9.5, 9, palette, 0, 0)}
          <path d={`M${rx - 6} ${visorY + 1} L${rx} ${visorY - 3} L${rx + 6} ${visorY + 1}`} fill="none" stroke={palette.accent} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      );
    }

    if (reactionId === 'concerned') {
      return (
        <g className={blinkClass}>
          {renderLensPair(lx, rx, visorY + 0.5, 9.5, 7, palette, 0, 1)}
          <rect x="68" y="87" width="24" height="2" rx="1" fill="#d4a373" opacity="0.8" />
        </g>
      );
    }

    // Idle calm equilibrium optics
    return (
      <g className={blinkClass}>
        {renderLensPair(lx, rx, visorY - 1, 9.5, 9.5, palette, 0, 0)}
        <rect x="70" y="87" width="20" height="1.8" rx="0.9" fill={palette.dim} opacity="0.7" />
      </g>
    );
  };

  return <g>{renderOptics()}</g>;
}

export const StudioCharacter = React.memo(function StudioCharacter({
  characterId,
  state,
  reactionId = 'idle',
  scale = 1,
  audioLevel = 0,
  paused = false,
}: {
  characterId: CharacterId;
  state: CharacterState;
  reactionId?: CharacterReactionId;
  scale?: number;
  audioLevel?: number;
  paused?: boolean;
}) {
  const [idleBlinking, setIdleBlinking] = useState(false);
  const [idleBreathing, setIdleBreathing] = useState(false);

  // Event-driven intermittent blink & gentle micro-breathe so idle overlay never runs 60fps CSS loops.
  useEffect(() => {
    if (paused || state !== 'idle' || reactionId !== 'idle') {
      setIdleBlinking(false);
      setIdleBreathing(false);
      return;
    }

    let blinkOffTimer: ReturnType<typeof setTimeout> | null = null;
    let blinkNextTimer: ReturnType<typeof setTimeout> | null = null;
    let breatheOffTimer: ReturnType<typeof setTimeout> | null = null;
    let breatheNextTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleBlink = (delayMs: number) => {
      blinkNextTimer = setTimeout(() => {
        setIdleBlinking(true);
        blinkOffTimer = setTimeout(() => {
          setIdleBlinking(false);
          scheduleBlink(9500 + Math.floor(Math.random() * 3500));
        }, 250);
      }, delayMs);
    };

    const scheduleBreathe = (delayMs: number) => {
      breatheNextTimer = setTimeout(() => {
        setIdleBreathing(true);
        breatheOffTimer = setTimeout(() => {
          setIdleBreathing(false);
          scheduleBreathe(28000);
        }, 1650);
      }, delayMs);
    };

    scheduleBlink(4200);
    scheduleBreathe(14000);

    return () => {
      if (blinkNextTimer) clearTimeout(blinkNextTimer);
      if (blinkOffTimer) clearTimeout(blinkOffTimer);
      if (breatheNextTimer) clearTimeout(breatheNextTimer);
      if (breatheOffTimer) clearTimeout(breatheOffTimer);
    };
  }, [paused, state, reactionId]);

  const model = characterCollection.find((c) => c.id === characterId) || characterCollection[0];
  const safeScale = Number.isFinite(scale) ? Math.max(0.4, Math.min(1.5, scale)) : 1;
  const width = Math.round(160 * safeScale);
  const height = Math.round(180 * safeScale);
  const animation =
    state === 'waking'
      ? 'animate-companio-wake'
      : state === 'listening'
        ? 'animate-companio-listen'
        : state === 'thinking'
          ? 'animate-companio-think'
          : state === 'executing'
            ? 'animate-companio-execute'
            : state === 'failure'
              ? 'animate-companio-failure'
              : state === 'success' || reactionId === 'excited' || reactionId === 'proud'
                ? 'animate-companio-celebrate'
                : reactionId === 'playful'
                  ? 'animate-companio-playful'
                  : reactionId === 'concerned'
                    ? 'animate-companio-concerned'
                    : state === 'sleeping'
                      ? ''
                      : idleBreathing
                        ? 'animate-companio-idle'
                        : '';
  const blinkClass = state === 'idle' && idleBlinking ? 'companio-blink' : '';

  const characterVariant = (() => {
    switch (model.id) {
      case 'pixel': return 'pixel';
      case 'mochi': return 'mochi';
      case 'cloudie': return 'cloudie';
      case 'kiko': return 'kiko';
      case 'boba': return 'boba';
      case 'sparky':
      default: return 'sparky';
    }
  })();

  return (
    <div className="pointer-events-none select-none flex items-center justify-center">
      <svg width={width} height={height} viewBox="0 0 160 180" aria-hidden="true" data-character={characterVariant} data-optics={model.opticsStyle} data-state={state} data-reaction={reactionId} className={`studio-character ${animation}`}>
        <image href={`${import.meta.env.BASE_URL}characters/${model.id}.svg`} width="160" height="180" />
        {renderCharacterOptics(model.id, state, reactionId, blinkClass, audioLevel)}
      </svg>
    </div>
  );
});
