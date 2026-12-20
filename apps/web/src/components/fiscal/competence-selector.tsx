'use client';

import { Button } from '@/components/ui/button';
import {
  formatCompetenceLabel,
  isValidCompetence,
  shiftCompetence,
} from '@/lib/format';

type CompetenceSelectorProps = {
  value: string;
  onChange: (competence: string) => void;
  disabled?: boolean;
  id?: string;
};

export function CompetenceSelector({
  value,
  onChange,
  disabled = false,
  id = 'competence',
}: CompetenceSelectorProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm text-text2">
        Competência
      </label>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="secondary"
          className="px-3"
          disabled={disabled}
          aria-label="Competência anterior"
          onClick={() => onChange(shiftCompetence(value, -1))}
        >
          ‹
        </Button>
        <input
          id={id}
          type="month"
          value={isValidCompetence(value) ? value : ''}
          disabled={disabled}
          className="min-h-touch rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm tabular-nums text-text"
          onChange={(event) => {
            const next = event.target.value;
            if (isValidCompetence(next)) onChange(next);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          className="px-3"
          disabled={disabled}
          aria-label="Próxima competência"
          onClick={() => onChange(shiftCompetence(value, 1))}
        >
          ›
        </Button>
      </div>
      <span className="text-xs text-text3">{formatCompetenceLabel(value)}</span>
    </div>
  );
}
