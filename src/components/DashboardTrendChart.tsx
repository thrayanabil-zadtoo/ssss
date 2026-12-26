import React, { useMemo, useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import { isInternalTransfer } from '../shared/internalTransfer.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import type { IncomingTransaction, OutgoingTransaction } from '../shared/types.ts';

interface DashboardTrendChartProps {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  canViewIncoming: boolean;
  canViewOutgoing: boolean;
  showProfitsSection: boolean;
}

interface DayPoint {
  date: string;
  label: string;
  inc: number;
  out: number;
  profit: number;
}

function addDays(baseIso: string, delta: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export const DashboardTrendChart: React.FC<DashboardTrendChartProps> = ({
  incoming,
  outgoing,
  canViewIncoming,
  canViewOutgoing,
  showProfitsSection,
}) => {
  const defaultMode: 'profit' | 'volume' = showProfitsSection ? 'profit' : 'volume';
  const [mode, setMode] = useState<'profit' | 'volume'>(defaultMode);
  const [days, setDays] = useState<7 | 30>(7);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const today = getCairoNow().cairoDate;

  const series = useMemo<DayPoint[]>(() => {
    const map = new Map<string, DayPoint>();
    const list: DayPoint[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      const point: DayPoint = {
        date,
        label: `${date.slice(8, 10)}/${date.slice(5, 7)}`,
        inc: 0,
        out: 0,
        profit: 0,
      };
      map.set(date, point);
      list.push(point);
    }

    for (const tx of incoming) {
      if (tx.status !== 'approved' || isInternalTransfer(tx)) continue;
      const d = (tx.txDateCairo || '').trim().slice(0, 10);
      const p = map.get(d);
      if (!p) continue;
      p.inc += Number(tx.amountPiasters || 0);
      p.profit += Number(tx.profitPiasters || 0);
    }

    for (const tx of outgoing) {
      if (tx.status !== 'approved' || isInternalTransfer(tx)) continue;
      const d = (tx.txDateCairo || '').trim().slice(0, 10);
      const p = map.get(d);
      if (!p) continue;
      p.out += Number(tx.amountPiasters || 0);
    }

    return list;
  }, [incoming, outgoing, days, today]);

  if (!canViewIncoming && !canViewOutgoing && !showProfitsSection) return null;

  const activeMode: 'profit' | 'volume' =
    mode === 'profit' && !showProfitsSection ? 'volume' : mode;

  const maxValue = Math.max(
    1,
    ...series.map((p) =>
      activeMode === 'profit'
        ? Math.max(0, p.profit)
        : Math.max(canViewIncoming ? p.inc : 0, canViewOutgoing ? p.out : 0)
    )
  );

  const totalPeriodInc = series.reduce((a, p) => a + p.inc, 0);
  const totalPeriodOut = series.reduce((a, p) => a + p.out, 0);
  const totalPeriodProfit = series.reduce((a, p) => a + p.profit, 0);

  const activePoint =
    selectedIdx !== null && series[selectedIdx]
      ? series[selectedIdx]
      : series[series.length - 1] ?? null;

  const chartW = 680;
  const chartH = 190;
  const padL = 12;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;
  const slotW = innerW / Math.max(1, series.length);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {activeMode === 'profit' ? (
            <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          ) : (
            <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          )}
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
            {activeMode === 'profit' ? 'تطوّر الربح اليومي' : 'حركة الوارد مقابل الصادر'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showProfitsSection && (canViewIncoming || canViewOutgoing) && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('profit')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeMode === 'profit'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                الأرباح
              </button>
              <button
                type="button"
                onClick={() => setMode('volume')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeMode === 'volume'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                الوارد / الصادر
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setDays(7);
                setSelectedIdx(null);
              }}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                days === 7
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              7 أيام
            </button>
            <button
              type="button"
              onClick={() => {
                setDays(30);
                setSelectedIdx(null);
              }}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                days === 30
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              30 يوماً
            </button>
          </div>
        </div>
      </div>

      {/* Period Summary Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {activeMode === 'profit' ? (
            <span>
              إجمالي ربح الفترة:{' '}
              <strong className="font-mono-num text-teal-700 dark:text-teal-400 privacy-mask">
                {formatPiasters(totalPeriodProfit)}
              </strong>
            </span>
          ) : (
            <>
              {canViewIncoming && (
                <span>
                  وارد الفترة:{' '}
                  <strong className="font-mono-num text-emerald-700 dark:text-emerald-400 privacy-mask">
                    {formatPiasters(totalPeriodInc)}
                  </strong>
                </span>
              )}
              {canViewOutgoing && (
                <span>
                  صادر الفترة:{' '}
                  <strong className="font-mono-num text-rose-700 dark:text-rose-400 privacy-mask">
                    {formatPiasters(totalPeriodOut)}
                  </strong>
                </span>
              )}
            </>
          )}
        </div>

        {activePoint && (
          <div className="text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-2">
            <span className="font-mono-num text-slate-500 dark:text-slate-400">{activePoint.date}</span>
            {activeMode === 'profit' ? (
              <span className="font-mono-num font-bold text-teal-700 dark:text-teal-300 privacy-mask">
                {formatPiasters(activePoint.profit)}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                {canViewIncoming && (
                  <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300 privacy-mask">
                    +{formatPiasters(activePoint.inc)}
                  </span>
                )}
                {canViewOutgoing && (
                  <span className="font-mono-num font-bold text-rose-700 dark:text-rose-300 privacy-mask">
                    -{formatPiasters(activePoint.out)}
                  </span>
                )}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Crisp Interactive SVG Chart */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="w-full min-w-[300px] h-44 sm:h-48 block select-none"
          role="img"
          aria-label={activeMode === 'profit' ? 'رسم بياني للربح اليومي' : 'رسم بياني للوارد والصادر'}
        >
          {/* Baseline & subtle grid */}
          {[0, 0.5, 1].map((t) => {
            const y = padT + innerH * (1 - t);
            return (
              <line
                key={t}
                x1={padL}
                x2={chartW - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray={t === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
            );
          })}

          {series.map((p, idx) => {
            const xCenter = padL + idx * slotW + slotW / 2;
            const isSelected = selectedIdx === idx || (selectedIdx === null && idx === series.length - 1);
            const showLabel = days === 7 || idx % 5 === 0 || idx === series.length - 1;

            if (activeMode === 'profit') {
              const barW = Math.max(4, Math.min(34, slotW * 0.58));
              const h = Math.max(p.profit > 0 ? 3 : 0, (Math.max(0, p.profit) / maxValue) * innerH);
              const y = padT + innerH - h;
              return (
                <g
                  key={p.date}
                  className="cursor-pointer"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => setSelectedIdx(idx)}
                >
                  <rect
                    x={padL + idx * slotW}
                    y={padT}
                    width={slotW}
                    height={innerH}
                    fill={isSelected ? 'rgba(13, 148, 136, 0.08)' : 'transparent'}
                    rx="4"
                  />
                  <rect
                    x={xCenter - barW / 2}
                    y={y}
                    width={barW}
                    height={h}
                    rx="4"
                    className={
                      isSelected
                        ? 'fill-teal-600 dark:fill-teal-400 transition-opacity'
                        : 'fill-teal-500/75 dark:fill-teal-500/60 hover:fill-teal-600 transition-opacity'
                    }
                  />
                  {showLabel && (
                    <text
                      x={xCenter}
                      y={chartH - 8}
                      textAnchor="middle"
                      className={`text-[10px] font-mono-num ${
                        isSelected
                          ? 'fill-slate-900 dark:fill-slate-100 font-bold'
                          : 'fill-slate-500 dark:fill-slate-400'
                      }`}
                    >
                      {p.label}
                    </text>
                  )}
                </g>
              );
            }

            const barGroupW = Math.max(6, Math.min(32, slotW * 0.68));
            const dual = canViewIncoming && canViewOutgoing;
            const singleW = dual ? Math.max(2.5, (barGroupW - 2) / 2) : barGroupW;
            const incH = Math.max(p.inc > 0 ? 3 : 0, (p.inc / maxValue) * innerH);
            const outH = Math.max(p.out > 0 ? 3 : 0, (p.out / maxValue) * innerH);

            return (
              <g
                key={p.date}
                className="cursor-pointer"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => setSelectedIdx(idx)}
              >
                <rect
                  x={padL + idx * slotW}
                  y={padT}
                  width={slotW}
                  height={innerH}
                  fill={isSelected ? 'rgba(99, 102, 241, 0.08)' : 'transparent'}
                  rx="4"
                />
                {canViewIncoming && (
                  <rect
                    x={dual ? xCenter - singleW - 1 : xCenter - singleW / 2}
                    y={padT + innerH - incH}
                    width={singleW}
                    height={incH}
                    rx="3"
                    className={
                      isSelected
                        ? 'fill-emerald-600 dark:fill-emerald-400'
                        : 'fill-emerald-500/75 dark:fill-emerald-500/60'
                    }
                  />
                )}
                {canViewOutgoing && (
                  <rect
                    x={dual ? xCenter + 1 : xCenter - singleW / 2}
                    y={padT + innerH - outH}
                    width={singleW}
                    height={outH}
                    rx="3"
                    className={
                      isSelected
                        ? 'fill-rose-600 dark:fill-rose-400'
                        : 'fill-rose-500/75 dark:fill-rose-500/60'
                    }
                  />
                )}
                {showLabel && (
                  <text
                    x={xCenter}
                    y={chartH - 8}
                    textAnchor="middle"
                    className={`text-[10px] font-mono-num ${
                      isSelected
                        ? 'fill-slate-900 dark:fill-slate-100 font-bold'
                        : 'fill-slate-500 dark:fill-slate-400'
                    }`}
                  >
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
