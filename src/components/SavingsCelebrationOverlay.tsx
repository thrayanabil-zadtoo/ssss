import React, { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';
import celebrationImg from '../assets/images/savings_goal_trophy_1797761350680.jpg';
import { formatPiasters } from '../shared/money.ts';
import type { SavingsBox, SavingsMovement } from '../shared/types.ts';

export interface SavingsCelebrationEvent {
  key: string;
  kind: 'monthly' | 'target';
  boxId: number;
  boxName: string;
  achievedPiasters: number;
  goalPiasters: number;
  periodLabel?: string;
}

const AUTO_DISMISS_MS = 6500;

function celebratedStorageKey(workspaceId: number): string {
  return `tahweelat_savings_celebrated_ws_${workspaceId}`;
}

export function loadCelebratedKeys(workspaceId: number): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(celebratedStorageKey(workspaceId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markCelebratedKeys(workspaceId: number, keys: string[]): void {
  if (typeof window === 'undefined' || keys.length === 0) return;
  try {
    const set = loadCelebratedKeys(workspaceId);
    for (const k of keys) set.add(k);
    // Keep storage compact (most recent 200 keys)
    const arr = Array.from(set).slice(-200);
    window.localStorage.setItem(celebratedStorageKey(workspaceId), JSON.stringify(arr));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Detects newly completed monthly or overall savings targets for active boxes
 * that have not yet triggered a celebration on this workspace/device.
 */
export function detectNewSavingsCelebrations(
  workspaceId: number,
  boxes: SavingsBox[],
  movements: SavingsMovement[],
  currentMonthKey: string
): SavingsCelebrationEvent[] {
  if (!boxes.length) return [];
  const seen = loadCelebratedKeys(workspaceId);

  const balanceByBox = new Map<number, number>();
  const monthDepositsByBox = new Map<number, number>();

  for (const m of movements) {
    const signed = m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters;
    balanceByBox.set(m.boxId, (balanceByBox.get(m.boxId) || 0) + signed);
    if (m.type === 'deposit' && (m.movementDateCairo || '').slice(0, 7) === currentMonthKey) {
      monthDepositsByBox.set(m.boxId, (monthDepositsByBox.get(m.boxId) || 0) + m.amountPiasters);
    }
  }

  const events: SavingsCelebrationEvent[] = [];

  for (const box of boxes) {
    if (!box.isActive) continue;
    const balance = balanceByBox.get(box.id) || 0;
    const monthDeposits = monthDepositsByBox.get(box.id) || 0;

    if (box.targetAmountPiasters > 0 && balance >= box.targetAmountPiasters) {
      const key = `target:${box.id}:${box.targetAmountPiasters}`;
      if (!seen.has(key)) {
        events.push({
          key,
          kind: 'target',
          boxId: box.id,
          boxName: box.name,
          achievedPiasters: balance,
          goalPiasters: box.targetAmountPiasters,
        });
      }
    }

    if (box.monthlyPlanPiasters > 0 && monthDeposits >= box.monthlyPlanPiasters) {
      const key = `monthly:${box.id}:${currentMonthKey}:${box.monthlyPlanPiasters}`;
      if (!seen.has(key)) {
        events.push({
          key,
          kind: 'monthly',
          boxId: box.id,
          boxName: box.name,
          achievedPiasters: monthDeposits,
          goalPiasters: box.monthlyPlanPiasters,
          periodLabel: currentMonthKey,
        });
      }
    }
  }

  return events;
}

const CONFETTI_PARTICLES = [
  { right: '10%', top: '8%', color: 'bg-amber-400', delay: '0ms', size: 'w-2 h-2 rounded-sm' },
  { right: '22%', top: '4%', color: 'bg-emerald-500', delay: '180ms', size: 'w-2.5 h-1.5 rounded-full' },
  { right: '38%', top: '6%', color: 'bg-amber-300', delay: '90ms', size: 'w-2 h-2 rotate-45' },
  { right: '56%', top: '4%', color: 'bg-teal-500', delay: '260ms', size: 'w-2 h-2 rounded-full' },
  { right: '72%', top: '7%', color: 'bg-yellow-400', delay: '140ms', size: 'w-2.5 h-1.5 rounded-sm' },
  { right: '86%', top: '10%', color: 'bg-emerald-400', delay: '320ms', size: 'w-2 h-2 rotate-45' },
  { right: '16%', top: '20%', color: 'bg-yellow-300', delay: '400ms', size: 'w-1.5 h-1.5 rounded-full' },
  { right: '80%', top: '18%', color: 'bg-amber-500', delay: '220ms', size: 'w-1.5 h-1.5 rounded-sm' },
];

interface SavingsCelebrationOverlayProps {
  event: SavingsCelebrationEvent | null;
  onDismiss: () => void;
}

export const SavingsCelebrationOverlay: React.FC<SavingsCelebrationOverlayProps> = ({ event, onDismiss }) => {
  useEffect(() => {
    if (!event) return;
    const timer = window.setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [event, onDismiss]);

  if (!event) return null;

  const isTarget = event.kind === 'target';
  const pct = event.goalPiasters > 0 ? Math.round((event.achievedPiasters / event.goalPiasters) * 100) : 100;

  return (
    <div
      className="no-print fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-[2px]"
      onClick={onDismiss}
      role="dialog"
      aria-live="polite"
      aria-label="تهنئة باكتمال هدف التوفير"
    >
      <div
        key={event.key}
        className="animate-celebration-pop relative w-full max-w-md overflow-hidden rounded-2xl bg-[#fbf8f1] border-2 border-amber-300/90 shadow-2xl text-center"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle floating confetti particles */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 overflow-hidden z-10">
          {CONFETTI_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              className={`absolute ${p.color} ${p.size} animate-confetti-float`}
              style={{ right: p.right, top: p.top, animationDelay: p.delay }}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق الاحتفال"
          className="absolute top-3 left-3 z-20 p-1.5 rounded-full bg-white/85 hover:bg-white text-slate-600 shadow-sm cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Celebration Illustration */}
        <div className="relative w-full aspect-[4/3] max-h-64 overflow-hidden bg-[#f7f2e7]">
          <img
            src={celebrationImg}
            alt="احتفال اكتمال هدف التوفير"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#fbf8f1] to-transparent" />
        </div>

        {/* Message */}
        <div className="px-6 pb-5 pt-1 space-y-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-100/90 border border-emerald-200 px-3 py-1 rounded-full">
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span>{isTarget ? 'إنجاز الهدف الإجمالي الكلي' : `إنجاز هدف شهر ${event.periodLabel || ''}`}</span>
          </div>

          <h2 className="text-xl font-bold font-display text-slate-900 leading-snug">
            {isTarget ? 'مبروك! وصلت إلى الهدف الكلي للتوفير' : 'مبروك! اكتمل مبلغ التوفير الشهري'}
          </h2>

          <p className="text-sm text-slate-700 leading-relaxed">
            في صندوق <strong className="text-emerald-800">{event.boxName}</strong> حققت{' '}
            <strong className="font-mono-num text-emerald-700">{formatPiasters(event.achievedPiasters)}</strong>{' '}
            من أصل{' '}
            <strong className="font-mono-num text-slate-900">{formatPiasters(event.goalPiasters)}</strong>{' '}
            <span className="font-mono-num text-xs font-semibold text-amber-700">({pct}%)</span>
          </p>

          {!isTarget && (
            <p className="text-[11px] text-slate-500">
              عند انتهاء الشهر سيُرحّل المبلغ تلقائياً كتصنيف «توفير شهري منتهي — مكتمل» ويظل محسوباً ضمن الإجمالي الكلي.
            </p>
          )}

          <button
            type="button"
            onClick={onDismiss}
            className="mt-1 px-6 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl shadow-sm cursor-pointer transition-colors"
          >
            شكراً، إغلاق
          </button>
        </div>

        {/* Auto-dismiss countdown progress bar */}
        <div className="h-1 w-full bg-amber-100 overflow-hidden">
          <div className="h-full bg-gradient-to-l from-emerald-600 via-amber-500 to-emerald-500 animate-celebration-drain" />
        </div>
      </div>
    </div>
  );
};
