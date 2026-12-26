import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, Coins, CreditCard, RefreshCw, Snowflake } from 'lucide-react';
import { api } from '../lib/api.ts';
import { computeFrozenStats, formatFrozenAmount } from '../shared/frozenFunds.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type { AuthUser, FrozenTransaction } from '../shared/types.ts';
import { CopyButton } from './CopyButton.tsx';

interface FrozenStatsPanelProps {
  user: AuthUser;
  standalone?: boolean;
}

interface StatCardDef {
  id: 'usdt' | 'egp' | 'paypal_usd';
  title: string;
  subtitle: string;
  formattedValue: string;
  copyValue: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  iconBgClass: string;
  borderClass: string;
  valueClass: string;
}

export const FrozenStatsPanel: React.FC<FrozenStatsPanelProps> = ({ user, standalone = false }) => {
  const showUsdt = userHasPermission(user, 'view.frozen_stats.usdt');
  const showEgp = userHasPermission(user, 'view.frozen_stats.egp');
  const showPaypalUsd = userHasPermission(user, 'view.frozen_stats.paypal_usd');
  const hasAny = showUsdt || showEgp || showPaypalUsd;

  const [transactions, setTransactions] = useState<FrozenTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchBalances = useCallback(async () => {
    if (!hasAny) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFrozenTransactions();
      setTransactions(res.transactions || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل أرصدة الأموال المجمدة');
    } finally {
      setLoading(false);
    }
  }, [hasAny]);

  useEffect(() => {
    void fetchBalances();
  }, [fetchBalances]);

  const stats = useMemo(() => computeFrozenStats(transactions), [transactions]);

  const cards = useMemo<StatCardDef[]>(() => {
    const usdtCents = stats.byCurrency.find((r) => r.currency === 'USDT')?.balanceCents ?? 0;
    const egpCents = stats.byCurrency.find((r) => r.currency === 'EGP')?.balanceCents ?? 0;
    const paypalUsdCents = stats.paypalByCurrency.find((r) => r.currency === 'USD')?.balanceCents ?? 0;

    const list: StatCardDef[] = [];

    if (showUsdt) {
      list.push({
        id: 'usdt',
        title: 'المتوفر في USDT',
        subtitle: 'رصيد العملات الرقمية المتاح',
        formattedValue: formatFrozenAmount(usdtCents, 'USDT'),
        copyValue: formatFrozenAmount(usdtCents, 'USDT', false),
        icon: Coins,
        accentClass: 'text-emerald-700 dark:text-emerald-300',
        iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
        borderClass: 'border-emerald-200/80 dark:border-emerald-900/70',
        valueClass: usdtCents < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white',
      });
    }

    if (showEgp) {
      list.push({
        id: 'egp',
        title: 'المتوفر في الجنيه المصري',
        subtitle: 'الرصيد المتاح بالجنيه المصري',
        formattedValue: formatFrozenAmount(egpCents, 'EGP'),
        copyValue: formatFrozenAmount(egpCents, 'EGP', false),
        icon: Banknote,
        accentClass: 'text-amber-700 dark:text-amber-300',
        iconBgClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
        borderClass: 'border-amber-200/80 dark:border-amber-900/70',
        valueClass: egpCents < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white',
      });
    }

    if (showPaypalUsd) {
      list.push({
        id: 'paypal_usd',
        title: 'المتوفر في باي بال دولار',
        subtitle: 'رصيد PayPal بالدولار الأمريكي',
        formattedValue: formatFrozenAmount(paypalUsdCents, 'USD'),
        copyValue: formatFrozenAmount(paypalUsdCents, 'USD', false),
        icon: CreditCard,
        accentClass: 'text-indigo-700 dark:text-indigo-300',
        iconBgClass: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
        borderClass: 'border-indigo-200/80 dark:border-indigo-900/70',
        valueClass: paypalUsdCents < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white',
      });
    }

    return list;
  }, [showEgp, showPaypalUsd, showUsdt, stats]);

  if (!hasAny) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-500 dark:text-slate-400">
        لا توجد صلاحيات مفعلة لعرض إحصائيات الأموال المجمدة لهذا الحساب.
      </div>
    );
  }

  const gridColsClass =
    cards.length === 1
      ? 'grid-cols-1 max-w-md'
      : cards.length === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : cards.length === 3
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

  return (
    <section
      aria-label="إحصائيات الأموال المجمدة"
      className={`rounded-2xl border border-cyan-200/80 dark:border-cyan-900/60 bg-white dark:bg-slate-900 shadow-xs overflow-hidden ${
        standalone ? '' : 'mt-5'
      }`}
    >
      <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-l from-cyan-50/90 via-white to-slate-50/70 dark:from-cyan-950/40 dark:via-slate-900 dark:to-slate-900 border-b border-cyan-100 dark:border-cyan-900/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-cyan-600 text-white flex items-center justify-center shrink-0">
            <Snowflake className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-tight">
              إحصائيات الأموال المجمدة
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              الأرصدة المتوفرة فقط — للعرض فقط ومنفصلة تماماً عن باقي حسابات البرنامج
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchBalances()}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      <div className="p-4 sm:p-5">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading && transactions.length === 0 ? (
          <div className={`grid ${gridColsClass} gap-3.5`}>
            {cards.map((card) => (
              <div
                key={card.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 animate-pulse space-y-3"
              >
                <div className="h-4 w-28 bg-slate-200 dark:bg-slate-700 rounded" />
                <div className="h-7 w-36 bg-slate-200 dark:bg-slate-700 rounded" />
                <div className="h-3 w-40 bg-slate-200/80 dark:bg-slate-700/70 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <div className={`grid ${gridColsClass} gap-3.5`}>
            {cards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.id}
                  className={`rounded-xl border ${card.borderClass} bg-slate-50/60 dark:bg-slate-800/50 p-4 flex flex-col justify-between gap-3 transition-shadow hover:shadow-xs`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${card.iconBgClass}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className={`text-xs sm:text-sm font-bold leading-snug ${card.accentClass}`}>
                        {card.title}
                      </span>
                    </div>
                    <CopyButton value={card.copyValue} title={`نسخ ${card.title}`} />
                  </div>

                  <div>
                    <div className={`text-xl sm:text-2xl font-extrabold font-mono-num tracking-tight privacy-mask ${card.valueClass}`}>
                      {card.formattedValue}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {card.subtitle}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
