import { CharacterId } from '../../types';

export interface CompanionProfile {
  id: CharacterId;
  name: string;
  role: string;
  desc: string;
  accent: string;
  personality: string;
  opticsStyle: string;
  voiceSummary: string;
}

export const characterCollection: CompanionProfile[] = [
  {
    id: 'sparky',
    name: 'Sparky',
    role: 'Aether Capsule',
    desc: 'Matte pearl acoustic capsule with brushed titanium trim and a recessed obsidian optical visor.',
    accent: '#27272a',
    personality: 'Structured and methodical — highlights clear workflow steps and verified outcomes.',
    opticsStyle: 'Precision dual platinum optical bars inside a recessed smoked visor',
    voiceSummary: 'Balanced, crisp articulation (Microsoft Mark cadence)'
  },
  {
    id: 'boba',
    name: 'Boba',
    role: 'Obsidian Pebble',
    desc: 'Weighted anodized obsidian monolith with a machined warm-titanium equator band.',
    accent: '#52525b',
    personality: 'Dependable and grounded — tailored for calm, uninterrupted daily workflows.',
    opticsStyle: 'Warm titanium optical lenses in a panoramic dark glass chamber',
    voiceSummary: 'Warm, grounded phrasing with straightforward status updates'
  },
  {
    id: 'pixel',
    name: 'Pixel',
    role: 'Prism Module',
    desc: 'Chamfered octagonal gunmetal hardware unit with silver trim and linear status optics.',
    accent: '#3f3f46',
    personality: 'Nimble and inquisitive — built for fast research, code lookup, and shortcuts.',
    opticsStyle: 'Sharp linear silver aperture bars aligned inside a chamfered glass bay',
    voiceSummary: 'Upbeat, responsive cadence for rapid task feedback'
  },
  {
    id: 'mochi',
    name: 'Mochi',
    role: 'Porcelain Sphere',
    desc: 'Satin pearl acoustic sphere balanced above a dark anodized magnetic levitation ring.',
    accent: '#71717a',
    personality: 'Calm and unhurried — keeps updates concise without visual noise.',
    opticsStyle: 'Soft diffused pearl micro-lenses on a flush obsidian horizon band',
    voiceSummary: 'Soft, even-paced tone suited to quiet workspaces'
  },
  {
    id: 'cloudie',
    name: 'Cloudie',
    role: 'Halo Gimbal',
    desc: 'Concentric brushed-silver gyroscopic rings suspending a dark sapphire-graphite optical core.',
    accent: '#475569',
    personality: 'Reflective and analytical — keeps context structured across multi-step work.',
    opticsStyle: 'Concentric slate-silver aperture optics with subtle focus reticle',
    voiceSummary: 'Composed, articulate intonation with minimal filler'
  },
  {
    id: 'kiko',
    name: 'Kiko',
    role: 'Onyx Sentinel',
    desc: 'Tapered brushed-carbon monolith with twin minimalist titanium resonator fins.',
    accent: '#18181b',
    personality: 'Attentive and discerning — stays poised at rest until summoned.',
    opticsStyle: 'Angled high-contrast cool-silver optical blades on deep carbon glass',
    voiceSummary: 'Measured, deliberate pacing with crisp sentence endings'
  }
];
