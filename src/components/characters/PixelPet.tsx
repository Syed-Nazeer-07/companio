import React, { useEffect, useRef } from 'react';
import { CharacterId, CharacterState } from '../../types';

// Original 16-wide pixel art. Letters index into the pet's colours; "." is empty.
interface Sprite {
  eyes: [number, number][];
  mouth: [number, number];
  beak?: boolean;
  shine?: boolean;
  colors: Record<string, string>;
  art: string[];
}

const MISO: Sprite = {
  eyes: [[4, 6], [10, 6]], mouth: [7, 9], shine: true,
  colors: { k: '#3b2f3a', b: '#b9aeb8', w: '#f6f1f4', p: '#f29cb0', e: '#2a2230' },
  art: ['..k..........k..', '.kbk........kbk.', '.kpbk......kbpk.', '.kbbbkkkkkkbbbk.', '.kbbbbbbbbbbbbk.', 'kbbbbbbbbbbbbbbk', 'kbbbbbbbbbbbbbbk', 'kbbbbbbbbbbbbbbk', 'kbppbbbbbbbbppbk', 'kbbbbbwwwwbbbbbk', '.kbbbwwwwwwbbbk.', '..kbbbwwwwbbbk..', '..kbbkkkkkkbbk..', '..kkkk....kkkk..']
};
const JELLY: Sprite = {
  eyes: [[4, 7], [10, 7]], mouth: [7, 10], shine: true,
  colors: { k: '#1f4d3a', b: '#7fdcaa', w: '#e2fff0', p: '#f7a8b8', s: '#55b985', e: '#163528' },
  art: ['................', '......kkkk......', '....kkbbbbkk....', '...kbwwbbbbbk...', '..kbwbbbbbbbbk..', '..kbbbbbbbbbbk..', '.kbbbbbbbbbbbbk.', '.kbbbbbbbbbbbbk.', '.kbbbbbbbbbbbbk.', 'kbppbbbbbbbbppbk', 'kbbbbbbbbbbbbbbk', 'ksbbbbbbbbbbbbsk', '.kssssssssssssk.', '..kkkkkkkkkkkk..']
};
const BOLT: Sprite = {
  eyes: [[5, 5], [9, 5]], mouth: [7, 7],
  colors: { k: '#23262e', b: '#d9dde6', w: '#8df0b0', p: '#ff7d8a', s: '#9aa1b0', e: '#8df0b0' },
  art: ['.......pp.......', '.......kk.......', '...kkkkkkkkkk...', '..kbbbbbbbbbbk..', '.kbkkkkkkkkkkbk.', 'skbkkkkkkkkkkbks', 'skbkkkkkkkkkkbks', 'skbkkkkkkkkkkbks', '.kbkkkkkkkkkkbk.', '..kbbbbbbbbbbk..', '...kkkkkkkkkk...', '..kbbbwwwwbbbk..', '..kbbbbbbbbbbk..', '...kk......kk...']
};
const PIP: Sprite = {
  eyes: [[5, 4], [9, 4]], mouth: [7, 6], beak: true, shine: true,
  colors: { k: '#232433', w: '#fbfbff', p: '#f7a8b8', e: '#14151f', y: '#f2c94c' },
  art: ['......kkkk......', '....kkkkkkkk....', '...kkkkkkkkkk...', '..kkkwwkkwwkkk..', '..kkwwwwwwwwkk..', '..kkwwwwwwwwkk..', '..kkwwwyywwwkk..', '.kkkppwwwwppkkk.', '.kkkwwwwwwwwkkk.', '.kkwwwwwwwwwwkk.', '..kwwwwwwwwwwk..', '..kkwwwwwwwwkk..', '...kkkkkkkkkk...', '...yyy....yyy...']
};

const SPRITES: Record<Exclude<CharacterId, 'custom'>, Sprite> = {
  kiko: MISO, mochi: MISO,
  pixel: JELLY,
  sparky: BOLT,
  cloudie: PIP, boba: PIP
};

const EFFECT = '#23262e';
const GOLD = '#f2c94c';
const RED = '#e5484d';

function drawPet(context: CanvasRenderingContext2D, pet: Sprite, state: CharacterState, t: number, audioLevel: number) {
  const px = (x: number, y: number, color: string, w = 1, h = 1) => { context.fillStyle = color; context.fillRect(x, y, w, h); };
  const mark = (x: number, y: number, rows: string[], color: string) =>
    rows.forEach((row, dy) => [...row].forEach((c, dx) => { if (c === '#') px(x + dx, y + dy, color); }));
  const frame = Math.floor(t * 4);
  const hop = state === 'success' || state === 'waking' ? [0, -2, -3, -2, 0, 0][Math.floor(t * 9) % 6]
    : state === 'sleeping' ? Math.floor(t) % 2
    : -(Math.floor(t * 1.6) % 2);
  const sway = state === 'confused' || state === 'failure' ? [0, 1, 0, -1][frame % 4] : 0;
  const ox = 3 + sway;
  const oy = 5 + hop;

  context.clearRect(0, 0, 22, 20);
  px(6, 19, 'rgba(0,0,0,.14)', 10);
  pet.art.forEach((row, y) => [...row].forEach((c, x) => { if (c !== '.' && pet.colors[c]) px(ox + x, oy + y, pet.colors[c]); }));

  const eye = pet.colors.e;
  const blink = state === 'idle' && t % 3.2 < 0.18;
  pet.eyes.forEach(([x, y], index) => {
    const X = ox + x;
    const Y = oy + y;
    if (state === 'sleeping' || blink) px(X, Y + 1, eye, 2);
    else if (state === 'success') { px(X, Y + 1, eye); px(X + 1, Y, eye); px(X + 2, Y + 1, eye); }
    else if (state === 'thinking') px(X + 1, Y - (frame % 2), eye, 1, 2);
    else if (state === 'executing') { px(X, Y + 1, eye, 2); px(X + (frame % 2), Y, eye); }
    else if (state === 'failure') { px(X, Y, eye); px(X + 1, Y + 1, eye); px(X + 1, Y, eye); px(X, Y + 1, eye); }
    else if (state === 'confused' && index === 1) px(X, Y + 1, eye);
    else { px(X, Y, eye, 2, state === 'listening' ? 3 : 2); if (pet.shine) px(X, Y, '#fff'); }
  });

  const [mx, my] = pet.mouth;
  const open = state === 'talking' && (audioLevel > 0.15 || Math.floor(t * 8) % 2 === 1);
  if (pet.beak) { if (open) px(ox + mx, oy + my + 1, '#d99a2b', 2); }
  else if (open) px(ox + mx, oy + my, eye, 2, 2);
  else if (state === 'success') { px(ox + mx - 1, oy + my, eye); px(ox + mx, oy + my + 1, eye, 2); px(ox + mx + 2, oy + my, eye); }
  else if (state !== 'sleeping') px(ox + mx, oy + my, eye, 2);

  if (state === 'listening') {
    for (let i = 0; i <= frame % 3; i++) { px(2 - i, 10 - i, EFFECT, 1, 2 + i * 2); px(19 + i, 10 - i, EFFECT, 1, 2 + i * 2); }
  }
  if (state === 'thinking') for (let i = 0; i <= frame % 3; i++) px(14 + i * 3, 3 - i, EFFECT, 2, 2);
  if (state === 'executing') { px(7, 17, '#777f8c', 8, 2); px(6, 19, '#555c68', 10); px(8 + (Math.floor(t * 10) % 6), 16, GOLD); }
  if (state === 'success' && frame % 2) for (const [x, y] of [[2, 4], [19, 3], [20, 12]]) { px(x, y - 1, GOLD, 1, 3); px(x - 1, y, GOLD, 3); }
  if (state === 'confused') mark(17, frame % 2, ['.##.', '#..#', '..#.', '....', '..#.'], EFFECT);
  if (state === 'failure') mark(18, frame % 2, ['##', '##', '##', '..', '##'], RED);
  if (state === 'sleeping') [[16, 4], [19, 0]].forEach(([x, y], i) => { if (frame % 4 > i) mark(x, y, ['###', '.#.', '###'], EFFECT); });
}

interface Props {
  characterId: CharacterId;
  state: CharacterState;
  scale?: number;
  audioLevel?: number;
  paused?: boolean;
}

export const PixelPet: React.FC<Props> = ({ characterId, state, scale = 1, audioLevel = 0, paused = false }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const level = useRef(audioLevel);
  level.current = audioLevel;
  const safeScale = Number.isFinite(scale) && scale > 0.2 ? scale : 1;

  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    const pet = SPRITES[characterId === 'custom' ? 'sparky' : characterId] || BOLT;
    const still = paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const started = performance.now();
    const paint = () => drawPet(context, pet, state, still ? 1 : 0.5 + (performance.now() - started) / 1000, level.current);
    paint();
    if (still) return;
    // Pixel art only needs about a dozen frames a second.
    const timer = window.setInterval(() => { if (!document.hidden) paint(); }, 80);
    return () => window.clearInterval(timer);
  }, [characterId, state, paused]);

  return (
    <canvas ref={ref} width={22} height={20} className="pixel-pet pointer-events-none select-none"
      data-character={characterId} data-state={state} aria-hidden="true"
      style={{ width: Math.round(176 * safeScale), height: Math.round(160 * safeScale) }} />
  );
};
