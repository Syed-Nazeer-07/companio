import React from 'react';
import { AppSettings } from '../../types';
import { UserRound, Check } from 'lucide-react';

type Appearance = NonNullable<AppSettings['overlay']['appearance']>;

export const AppearancePicker: React.FC<{ value?: Appearance; onChange: (value: Appearance) => void }> = ({ value = 'minimal', onChange }) => (
  <div className="appearance-options" role="group" aria-label="Assistant appearance">
    <button type="button" data-appearance-option="minimal" aria-pressed={value === 'minimal'} onClick={() => onChange('minimal')}>
      <div className="appearance-preview">
        <div className="appearance-preview-mini"><img alt="" src={import.meta.env.BASE_URL + 'companio-icon.svg'} /><span>Ask Companio…</span></div>
      </div>
      <div className="appearance-option-label"><span>Minimal</span>{value === 'minimal' && <Check className="w-4 h-4" />}</div>
      <p>Compact desktop launcher and command panel.</p>
    </button>
    <button type="button" data-appearance-option="character" aria-pressed={value === 'character'} onClick={() => onChange('character')}>
      <div className="appearance-preview">
        <div className="appearance-preview-mini"><UserRound className="w-5 h-5" /><span>Animated companion</span></div>
      </div>
      <div className="appearance-option-label"><span>Character</span>{value === 'character' && <Check className="w-4 h-4" />}</div>
      <p>The same assistant with an optional companion.</p>
    </button>
  </div>
);
