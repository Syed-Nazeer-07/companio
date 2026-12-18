import React, { useEffect, useRef, useState } from 'react';
import { CharacterId, CharacterState } from '../../types';
import { getCompanionProfile } from './characterCollection';

interface Props {
  characterId: CharacterId;
  state: CharacterState;
  reactionId?: string;
  customColor?: string;
  customAccent?: string;
  scale?: number;
  audioLevel?: number;
  paused?: boolean;
}

const getFaceGeometry = (id: CharacterId) => {
  switch (id) {
    case 'sparky':
      return { lx: 63, rx: 97, eyeY: 79, mouthY: 103, iris: '#3a1f10', blush: '#fb7185', isCatMouth: true };
    case 'boba':
      return { lx: 64, rx: 96, eyeY: 75, mouthY: 99, iris: '#2a1a10', blush: '#f4a28c', isCatMouth: false };
    case 'pixel':
      return { lx: 65, rx: 95, eyeY: 91, mouthY: 109, iris: '#064e3b', blush: '#6ee7b7', isCatMouth: false };
    case 'mochi':
      return { lx: 65, rx: 95, eyeY: 82, mouthY: 104, iris: '#3b2d35', blush: '#fda4af', isCatMouth: true };
    case 'cloudie':
      return { lx: 62, rx: 98, eyeY: 75, mouthY: 96, iris: '#1e293b', blush: '#93c5fd', isCatMouth: false };
    case 'kiko':
    default:
      return { lx: 64, rx: 96, eyeY: 79, mouthY: 102, iris: '#4a3222', blush: '#f5a98b', isCatMouth: true };
  }
};

function renderCharacterOptics(
  id: CharacterId,
  state: CharacterState,
  reactionId: string,
  blinkClass: string,
  audioLevel: number
) {
  const { lx, rx, eyeY, mouthY, iris, blush, isCatMouth } = getFaceGeometry(id);

  // Subtle cheek blush tints for warm states
  const showBlush = state === 'success' || state === 'talking' || state === 'waking' || state === 'idle';
  const mouthOpen = state === 'talking' ? Math.min(7, 3 + Math.round(audioLevel * 4)) : 0;

  // Expressive Eye Renderer per CompanionState
  const renderEyes = () => {
    if (state === 'sleeping') {
      return (
        <g stroke={iris} strokeWidth="2.6" strokeLinecap="round" fill="none">
          <path d={`M${lx - 7} ${eyeY + 1} Q${lx} ${eyeY + 5} ${lx + 7} ${eyeY + 1}`} />
          <path d={`M${rx - 7} ${eyeY + 1} Q${rx} ${eyeY + 5} ${rx + 7} ${eyeY + 1}`} />
        </g>
      );
    }

    if (state === 'success') {
      return (
        <g stroke={iris} strokeWidth="2.8" strokeLinecap="round" fill="none">
          <path d={`M${lx - 7} ${eyeY + 2} Q${lx} ${eyeY - 6} ${lx + 7} ${eyeY + 2}`} />
          <path d={`M${rx - 7} ${eyeY + 2} Q${rx} ${eyeY - 6} ${rx + 7} ${eyeY + 2}`} />
        </g>
      );
    }

    if (state === 'failure') {
      return (
        <g stroke={iris} strokeWidth="2.5" strokeLinecap="round" fill="none">
          <path d={`M${lx - 6} ${eyeY - 3} L${lx + 4} ${eyeY + 1} L${lx - 6} ${eyeY + 5}`} />
          <path d={`M${rx + 6} ${eyeY - 3} L${rx - 4} ${eyeY + 1} L${rx + 6} ${eyeY + 5}`} />
        </g>
      );
    }

    if (state === 'confused') {
      return (
        <g>
          {/* Left raised eyebrow, right inquisitive squint */}
          <path d={`M${lx - 7} ${eyeY - 10} Q${lx} ${eyeY - 13} ${lx + 6} ${eyeY - 9}`} stroke={iris} strokeWidth="2" strokeLinecap="round" fill="none" />
          <path d={`M${rx - 6} ${eyeY - 7} L${rx + 7} ${eyeY - 9}`} stroke={iris} strokeWidth="2" strokeLinecap="round" fill="none" />
          <circle cx={lx} cy={eyeY} r="5.6" fill={iris} />
          <circle cx={lx + 1.8} cy={eyeY - 1.8} r="2" fill="#ffffff" />
          <ellipse cx={rx} cy={eyeY + 1} rx="5.2" ry="3.8" fill={iris} />
          <circle cx={rx + 1.4} cy={eyeY - 0.5} r="1.5" fill="#ffffff" />
        </g>
      );
    }

    if (state === 'thinking' || reactionId === 'thinking') {
      return (
        <g>
          <path d={`M${lx - 6} ${eyeY - 9} L${lx + 6} ${eyeY - 8}`} stroke={iris} strokeWidth="2" strokeLinecap="round" />
          <path d={`M${rx - 6} ${eyeY - 8} L${rx + 6} ${eyeY - 9}`} stroke={iris} strokeWidth="2" strokeLinecap="round" />
          <ellipse cx={lx} cy={eyeY} rx="5.5" ry="5" fill={iris} />
          <ellipse cx={rx} cy={eyeY} rx="5.5" ry="5" fill={iris} />
          <circle cx={lx + 2.4} cy={eyeY - 1.5} r="2.1" fill="#ffffff" className="companio-think-scan" />
          <circle cx={rx + 2.4} cy={eyeY - 1.5} r="2.1" fill="#ffffff" className="companio-think-scan" />
        </g>
      );
    }

    if (state === 'listening') {
      return (
        <g>
          <circle cx={lx} cy={eyeY} r="6.4" fill={iris} />
          <circle cx={rx} cy={eyeY} r="6.4" fill={iris} />
          <circle cx={lx - 2} cy={eyeY - 2} r="2.5" fill="#ffffff" />
          <circle cx={rx - 2} cy={eyeY - 2} r="2.5" fill="#ffffff" />
          <circle cx={lx + 2.5} cy={eyeY + 2} r="1" fill="#ffffff" fillOpacity="0.85" />
          <circle cx={rx + 2.5} cy={eyeY + 2} r="1" fill="#ffffff" fillOpacity="0.85" />
        </g>
      );
    }

    // Idle, Waking, Executing, Talking — crisp friendly bright eyes with specular dot
    const eyeR = state === 'waking' ? 6.2 : 5.6;
    return (
      <g className={blinkClass}>
        {state === 'executing' && (
          <>
            <path d={`M${lx - 6} ${eyeY - 9} L${lx + 5} ${eyeY - 7}`} stroke={iris} strokeWidth="2" strokeLinecap="round" />
            <path d={`M${rx - 5} ${eyeY - 7} L${rx + 6} ${eyeY - 9}`} stroke={iris} strokeWidth="2" strokeLinecap="round" />
          </>
        )}
        <circle cx={lx} cy={eyeY} r={eyeR} fill={iris} />
        <circle cx={rx} cy={eyeY} r={eyeR} fill={iris} />
        <circle cx={lx - 1.9} cy={eyeY - 1.9} r="2.2" fill="#ffffff" />
        <circle cx={rx - 1.9} cy={eyeY - 1.9} r="2.2" fill="#ffffff" />
        <circle cx={lx + 2} cy={eyeY + 1.8} r="0.9" fill="#ffffff" fillOpacity="0.7" />
        <circle cx={rx + 2} cy={eyeY + 1.8} r="0.9" fill="#ffffff" fillOpacity="0.7" />
      </g>
    );
  };

  // Expressive Mouth Renderer per CompanionState
  const renderMouth = () => {
    if (id === 'cloudie') {
      // Owl speaks via subtle lower-beak movement rather than an extra mouth below beak
      if (state === 'talking' || state === 'waking' || state === 'success') {
        const drop = state === 'talking' ? Math.max(2, mouthOpen - 1) : 3;
        return (
          <path
            d={`M76 93 L84 93 L80 ${94 + drop} Z`}
            fill="#9a3412"
            stroke="#b45309"
            strokeWidth="1"
          />
        );
      }
      return null;
    }
    if (state === 'sleeping') {
      return <ellipse cx="80" cy={mouthY + 1} rx="3.2" ry="2.2" fill={iris} fillOpacity="0.7" />;
    }
    if (state === 'talking') {
      return (
        <ellipse
          cx="80"
          cy={mouthY + 1}
          rx="5.4"
          ry={mouthOpen}
          fill="#4c1d24"
          stroke={iris}
          strokeWidth="1.4"
        />
      );
    }
    if (state === 'waking' || state === 'listening') {
      return <circle cx="80" cy={mouthY + 1} r="3.4" fill="#4c1d24" stroke={iris} strokeWidth="1.4" />;
    }
    if (state === 'success') {
      return (
        <path
          d={`M73 ${mouthY - 1} Q80 ${mouthY + 8} 87 ${mouthY - 1}`}
          stroke={iris}
          strokeWidth="2.3"
          strokeLinecap="round"
          fill="#f43f5e"
          fillOpacity="0.22"
        />
      );
    }
    if (state === 'failure') {
      return (
        <path
          d={`M74 ${mouthY + 4} Q80 ${mouthY - 2} 86 ${mouthY + 4}`}
          stroke={iris}
          strokeWidth="2.2"
          strokeLinecap="round"
          fill="none"
        />
      );
    }
    if (state === 'confused') {
      return (
        <path
          d={`M74 ${mouthY + 2} Q77 ${mouthY - 1} 80 ${mouthY + 2} T86 ${mouthY + 1}`}
          stroke={iris}
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      );
    }
    if (state === 'thinking' || state === 'executing') {
      return <path d={`M75 ${mouthY + 1} L85 ${mouthY + 1}`} stroke={iris} strokeWidth="2.2" strokeLinecap="round" />;
    }
    if (isCatMouth) {
      return (
        <path
          d={`M74 ${mouthY} Q77 ${mouthY + 4} 80 ${mouthY + 0.5} Q83 ${mouthY + 4} 86 ${mouthY}`}
          stroke={iris}
          strokeWidth="2.1"
          strokeLinecap="round"
          fill="none"
        />
      );
    }
    return (
      <path
        d={`M74 ${mouthY} Q80 ${mouthY + 5} 86 ${mouthY}`}
        stroke={iris}
        strokeWidth="2.1"
        strokeLinecap="round"
        fill="none"
      />
    );
  };

  // Character-specific reaction badges (restrained, sharp geometric accents)
  const renderStateBadge = () => {
    switch (state) {
      case 'sleeping':
        return (
          <g fill="#6c8cff" fontSize="11" fontWeight="700" fontFamily="Segoe UI, sans-serif">
            <text x="116" y="42" className="companio-zzz">z</text>
            <text x="125" y="31" fontSize="13" className="companio-zzz">Z</text>
          </g>
        );
      case 'listening':
        return (
          <g stroke="#3b5bdb" strokeWidth="2" strokeLinecap="round" fill="none">
            <path d="M22 72 Q17 82 22 92" />
            <path d="M138 72 Q143 82 138 92" />
          </g>
        );
      case 'thinking':
        return (
          <g fill="#6c8cff">
            <circle cx="118" cy="40" r="2.8" />
            <circle cx="127" cy="34" r="3.4" />
            <circle cx="137" cy="30" r="4" />
          </g>
        );
      case 'confused':
        return (
          <text x="119" y="42" fill="#d97706" fontSize="17" fontWeight="700" fontFamily="Segoe UI, sans-serif">
            ?
          </text>
        );
      case 'success':
        return (
          <g transform="translate(120, 26)">
            <circle cx="10" cy="10" r="9" fill="#16a34a" />
            <path d="M6 10.2 L8.8 13 L14.2 7.5" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </g>
        );
      case 'failure':
        return (
          <g transform="translate(120, 26)">
            <circle cx="10" cy="10" r="9" fill="#dc3e31" />
            <path d="M10 6 L10 11 M10 13.8 L10 14.3" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
          </g>
        );
      default:
        return null;
    }
  };

  return (
    <g>
      {showBlush && (
        <g fill={blush} fillOpacity="0.28">
          <ellipse cx={lx - 9} cy={eyeY + 11} rx="5.5" ry="3" />
          <ellipse cx={rx + 9} cy={eyeY + 11} rx="5.5" ry="3" />
        </g>
      )}
      {renderEyes()}
      {renderMouth()}
      {renderStateBadge()}
    </g>
  );
}

export const StudioCharacter: React.FC<Props> = ({
  characterId,
  state,
  reactionId = 'idle',
  customColor,
  customAccent,
  scale = 1,
  audioLevel = 0,
  paused = false
}) => {
  const model = getCompanionProfile(characterId);
  const safeScale = Number.isFinite(scale) && scale > 0.2 ? scale : 1;
  const width = Math.round(160 * safeScale);
  const height = Math.round(180 * safeScale);
  const [idleBlinking, setIdleBlinking] = useState(false);
  const [idleBreathing, setIdleBreathing] = useState(false);
  const blinkResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const breatheResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Event-driven intermittent idle motion (preserves Phase 11 ~0% idle CPU target)
  useEffect(() => {
    if (paused || state !== 'idle') {
      setIdleBlinking(false);
      setIdleBreathing(false);
      return;
    }

    let cancelled = false;
    let blinkTimer: ReturnType<typeof setTimeout> | null = null;
    let breatheTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleBlink = (delayMs: number) => {
      blinkTimer = setTimeout(() => {
        if (cancelled) return;
        setIdleBlinking(true);
        blinkResetRef.current = setTimeout(() => {
          if (!cancelled) setIdleBlinking(false);
        }, 1900);
        scheduleBlink(9500 + Math.round(Math.random() * 3500));
      }, delayMs);
    };

    const scheduleBreathe = (delayMs: number) => {
      breatheTimer = setTimeout(() => {
        if (cancelled) return;
        setIdleBreathing(true);
        breatheResetRef.current = setTimeout(() => {
          if (!cancelled) setIdleBreathing(false);
        }, 7000);
        scheduleBreathe(14000);
      }, delayMs);
    };

    scheduleBlink(4200);
    scheduleBreathe(2200);

    return () => {
      cancelled = true;
      if (blinkTimer) clearTimeout(blinkTimer);
      if (breatheTimer) clearTimeout(breatheTimer);
      if (blinkResetRef.current) clearTimeout(blinkResetRef.current);
      if (breatheResetRef.current) clearTimeout(breatheResetRef.current);
    };
  }, [paused, state]);

  let animClass = 'animate-companio-idle';
  if (state === 'waking') animClass = 'animate-companio-wake';
  else if (state === 'listening') animClass = 'animate-companio-listen';
  else if (state === 'talking') animClass = 'animate-companio-talk';
  else if (state === 'thinking') animClass = 'animate-companio-think';
  else if (state === 'executing') animClass = 'animate-companio-execute';
  else if (state === 'success') animClass = 'animate-companio-success';
  else if (state === 'confused') animClass = 'animate-companio-confused';
  else if (state === 'failure') animClass = 'animate-companio-failure';
  else if (state === 'sleeping') animClass = 'animate-companio-sleep';
  else if (idleBreathing) animClass = 'animate-companio-idle';
  else animClass = '';

  const animation = paused ? 'companio-paused' : animClass;
  const blinkClass = state === 'idle' && idleBlinking ? 'companio-blink' : '';

  // Keep per-character optics switch explicit for structural checks & clear visual differentiation
  let opticsNode: React.ReactNode = null;
  switch (model.id) {
    case 'sparky':
    case 'boba':
    case 'pixel':
    case 'mochi':
    case 'cloudie':
    case 'kiko':
      opticsNode = renderCharacterOptics(model.id, state, reactionId, blinkClass, audioLevel);
      break;
  }

  return (
    <svg
      width={width} height={height}
      viewBox="0 0 160 180"
      aria-hidden="true"
      data-character={characterId}
      data-optics={model.opticsStyle}
      data-state={state}
      data-reaction={reactionId}
      data-primary-color={customColor || model.palette.primary}
      data-accent-color={customAccent || model.palette.accent}
      className={`studio-character ${animation}`}
    >
      <image href={`${import.meta.env.BASE_URL}characters/${model.id}.svg?v=rc35-ginger`} width="160" height="180" />
      {opticsNode}
    </svg>
  );
};
