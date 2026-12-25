import { CharacterId } from '../../types';

export interface CompanionProfile {
  id: CharacterId;
  name: string;
  species: string;
  role: string;
  tagline: string;
  description: string;
  silhouetteLabel: string;
  palette: {
    primary: string;
    secondary: string;
    accent: string;
    surface: string;
  };
  personality: {
    tone: string;
    energy: 'high' | 'calm' | 'focused' | 'warm' | 'balanced';
    systemPromptHint: string;
    greetingStyle: string;
    speechRate: number;
    speechPitch: number;
    voiceRoleHint: 'female' | 'male' | 'neutral';
    preferredVoiceNames: string[];
    reactionIntensity: 'lively' | 'subtle' | 'measured';
    idleAffirmation: string;
  };
}

export const characterCollection: CompanionProfile[] = [
  {
    id: 'kiko',
    name: 'Miso',
    species: 'Pixel Cat',
    role: 'Calm & Attentive',
    tagline: 'Sleepy eyes, sharp ears',
    description: 'A soft grey cat who keeps you company and answers without fuss.',
    silhouetteLabel: 'Pixel Cat',
    palette: {
      primary: '#93879a',
      secondary: '#fff9f0',
      accent: '#f6c8a8',
      surface: '#fff7ed'
    },
    personality: {
      tone: 'Warm, composed, quietly perceptive',
      energy: 'balanced',
      systemPromptHint: 'Be Miso (Pixel Cat): calm, observant, friendly phrasing.',
      greetingStyle: 'Gentle purr',
      speechRate: 1.07,
      speechPitch: 1.08,
      voiceRoleHint: 'female',
      preferredVoiceNames: ['Michelle', 'Jenny', 'Ravi', 'Aria', 'Zira'],
      reactionIntensity: 'measured',
      idleAffirmation: 'Right beside you when you need me.'
    }
  },
  {
    id: 'pixel',
    name: 'Jelly',
    species: 'Pixel Blob',
    role: 'Clean & Crisp',
    tagline: 'Bouncy and to the point',
    description: 'A mint-green blob that wobbles along while it works through your steps.',
    silhouetteLabel: 'Pixel Blob',
    palette: {
      primary: '#55b985',
      secondary: '#ecfdf5',
      accent: '#059669',
      surface: '#f0fdf7'
    },
    personality: {
      tone: 'Exact, helpful, concise, dry subtle charm',
      energy: 'focused',
      systemPromptHint: 'Be Jelly (Pixel Blob): crisp, logical, structured, zero filler words.',
      greetingStyle: 'Direct status check',
      speechRate: 1.07,
      speechPitch: 1.08,
      voiceRoleHint: 'neutral',
      preferredVoiceNames: ['Aria', 'Jenny', 'Neerja', 'Heera', 'Guy'],
      reactionIntensity: 'measured',
      idleAffirmation: 'Systems tidy and listening.'
    }
  },
  {
    id: 'sparky',
    name: 'Bolt',
    species: 'Pixel Robot',
    role: 'Quick & Witty',
    tagline: 'Fast on the draw',
    description: 'A little robot built for quick commands and searches.',
    silhouetteLabel: 'Pixel Robot',
    palette: {
      primary: '#4b5262',
      secondary: '#fed7aa',
      accent: '#f59e0b',
      surface: '#fff7ed'
    },
    personality: {
      tone: 'Crisp, witty, curious, energetic without rambling',
      energy: 'high',
      systemPromptHint: 'Be Bolt (Pixel Robot): quick-thinking, observant, slightly playful, concise.',
      greetingStyle: 'Quick check-in',
      speechRate: 1.07,
      speechPitch: 1.08,
      voiceRoleHint: 'male',
      preferredVoiceNames: ['Mark', 'David', 'Ravi', 'Andrew', 'Christopher'],
      reactionIntensity: 'lively',
      idleAffirmation: 'Ready when you need a hand.'
    }
  },
  {
    id: 'cloudie',
    name: 'Pip',
    species: 'Pixel Penguin',
    role: 'Thoughtful & Clear',
    tagline: 'Quiet and steady',
    description: 'A round penguin for focused work and patient explanations.',
    silhouetteLabel: 'Pixel Penguin',
    palette: {
      primary: '#232433',
      secondary: '#e3ebf6',
      accent: '#3b82f6',
      surface: '#f4f7fc'
    },
    personality: {
      tone: 'Poised, thoughtful, quiet clarity',
      energy: 'calm',
      systemPromptHint: 'Be Pip (Pixel Penguin): calm, lucid, insightful, brief pauses rather than hype.',
      greetingStyle: 'Quiet orientation',
      speechRate: 1.07,
      speechPitch: 1.08,
      voiceRoleHint: 'female',
      preferredVoiceNames: ['Sonia', 'Libby', 'Catherine', 'Jenny', 'Zira'],
      reactionIntensity: 'subtle',
      idleAffirmation: 'Holding quiet space while you focus.'
    }
  }
];

export const COMPANION_COLLECTION = characterCollection;

// Earlier releases had six characters; map the two retired ones.
export const RETIRED_CHARACTERS: Record<string, CharacterId> = { mochi: 'kiko', boba: 'cloudie' };

export const getCompanionProfile = (id?: string): CompanionProfile => {
  const current = RETIRED_CHARACTERS[id || ''] || id;
  return characterCollection.find((c) => c.id === current) || characterCollection.find((c) => c.id === 'sparky')!;
};
