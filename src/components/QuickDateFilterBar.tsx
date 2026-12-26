import React from 'react';
import { getCairoNow } from '../shared/money.ts';

export type QuickDatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month';

function addDaysCairo(baseIsoDate: string, deltaDays: number): string {
  const [y, m, d] = baseIsoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getRangeForPreset(preset: QuickDatePreset, todayCairo?: string): { from: string; to: string } {
  const today = todayCairo || getCairoNow().cairoDate;
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'yesterday') {
    const y = addDaysCairo(today, -1);
    return { from: y, to: y };
  }
  if (preset === 'week') {
    return { from: addDaysCairo(today, -6), to: today };
  }
  if (preset === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  return { from: '', to: '' };
}

export function detectActivePreset(dateFrom: string, dateTo: string, todayCairo?: string): QuickDatePreset | null {
  const today = todayCairo || getCairoNow().cairoDate;
  if (!dateFrom && !dateTo) return 'all';
  if (dateFrom === today && dateTo === today) return 'today';
  const y = addDaysCairo(today, -1);
  if (dateFrom === y && dateTo === y) return 'yesterday';
  if (dateFrom === addDaysCairo(today, -6) && dateTo === today) return 'week';
  if (dateFrom === `${today.slice(0, 7)}-01` && dateTo === today) return 'month';
  return null;
}

interface QuickDateFilterBarProps {
  dateFrom: string;
  dateTo: string;
  onSelectRange: (from: string, to: string, preset: QuickDatePreset) => void;
  className?: string;
}

const PRESETS: { id: QuickDatePreset; label: string }[] = [
  { id: 'all', label: 'الكل' },
  { id: 'today', label: 'اليوم' },
  { id: 'yesterday', label: 'أمس' },
  { id: 'week', label: 'آخر 7 أيام' },
  { id: 'month', label: 'هذا الشهر' },
];

export const QuickDateFilterBar: React.FC<QuickDateFilterBarProps> = ({
  dateFrom,
  dateTo,
  onSelectRange,
  className = '',
}) => {
  const today = getCairoNow().cairoDate;
  const active = detectActivePreset(dateFrom, dateTo, today);

  return (
    <div className={`flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto max-w-full ${className}`}>
      {PRESETS.map((p) => {
        const isActive = active === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              const range = getRangeForPreset(p.id, today);
              onSelectRange(range.from, range.to, p.id);
            }}
            className={`px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isActive
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
};
