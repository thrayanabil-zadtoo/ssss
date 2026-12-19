import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, Search } from 'lucide-react';
import type { PrintableReportData } from '../lib/exportUtils.ts';
import {
  computeDirectionLimitReport,
  computeWalletNumberNetBalances,
  type DirectionLimitReport,
  type LimitChannel,
  type LimitDirection,
  type LimitStatus,
  type WalletLimitSummary,
  type WalletNumberNetBalance,
} from '../shared/limits.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type {
  AuthUser,
  IncomingTransaction,
  OutgoingTransaction,
  WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';

interface LimitsViewProps {
  user: AuthUser;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  canViewProfitTotals?: boolean;
  initialDirection?: LimitDirection;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

interface UsedDirectionStats {
  usedWallets: WalletLimitSummary[];
  cappedCount: number;
  unlimitedCount: number;
  vodafoneCount: number;
  instapayCount: number;
  warningCount: number;
  exceededCount: number;
  todayTxCount: number;
  cappedDailyLimit: number;
  cappedDailyUsed: number;
  cappedDailyRemaining: number;
  cappedDailyPercent: number;
  unlimitedDailyUsed: number;
  cappedMonthlyLimit: number;
  cappedMonthlyUsed: number;
  cappedMonthlyRemaining: number;
  cappedMonthlyPercent: number;
  unlimitedMonthlyUsed: number;
}

function summarizeUsedWallets(report: DirectionLimitReport): UsedDirectionStats {
  const usedWallets = report.wallets.filter((w) => w.monthCount > 0);
  let cappedCount = 0;
  let unlimitedCount = 0;
  let vodafoneCount = 0;
  let instapayCount = 0;
  let warningCount = 0;
  let exceededCount = 0;
  let todayTxCount = 0;
  let cappedDailyLimit = 0;
  let cappedDailyUsed = 0;
  let cappedDailyRemaining = 0;
  let unlimitedDailyUsed = 0;
  let cappedMonthlyLimit = 0;
  let cappedMonthlyUsed = 0;
  let cappedMonthlyRemaining = 0;
  let unlimitedMonthlyUsed = 0;

  for (const w of usedWallets) {
    if (w.channel === 'vodafone_cash') vodafoneCount += 1;
    else instapayCount += 1;
    if (w.status === 'warning') warningCount += 1;
    if (w.status === 'exceeded') exceededCount += 1;
    todayTxCount += w.todayCount;

    if (w.isUnlimited) {
      unlimitedCount += 1;
      unlimitedDailyUsed += w.dailyUsedPiasters;
      unlimitedMonthlyUsed += w.monthlyUsedPiasters;
    } else {
      cappedCount += 1;
      if (w.dailyLimitPiasters !== null && w.dailyRemainingPiasters !== null) {
        cappedDailyLimit += w.dailyLimitPiasters;
        cappedDailyUsed += w.dailyUsedPiasters;
        cappedDailyRemaining += w.dailyRemainingPiasters;
      }
      if (w.monthlyLimitPiasters !== null && w.monthlyRemainingPiasters !== null) {
        cappedMonthlyLimit += w.monthlyLimitPiasters;
        cappedMonthlyUsed += w.monthlyUsedPiasters;
        cappedMonthlyRemaining += w.monthlyRemainingPiasters;
      }
    }
  }

  const pct = (used: number, limit: number) =>
    limit > 0 ? Math.max(0, Math.round((used / limit) * 1000) / 10) : 0;

  return {
    usedWallets,
    cappedCount,
    unlimitedCount,
    vodafoneCount,
    instapayCount,
    warningCount,
    exceededCount,
    todayTxCount,
    cappedDailyLimit,
    cappedDailyUsed,
    cappedDailyRemaining,
    cappedDailyPercent: pct(cappedDailyUsed, cappedDailyLimit),
    unlimitedDailyUsed,
    cappedMonthlyLimit,
    cappedMonthlyUsed,
    cappedMonthlyRemaining,
    cappedMonthlyPercent: pct(cappedMonthlyUsed, cappedMonthlyLimit),
    unlimitedMonthlyUsed,
  };
}

function barFillClass(percent: number): string {
  if (percent >= 100) return 'bg-rose-600';
  if (percent >= 80) return 'bg-amber-500';
  return 'bg-emerald-600';
}

function statusTextInfo(status: LimitStatus): { label: string; className: string } {
  if (status === 'exceeded') return { label: 'تجاوز الحد', className: 'text-rose-700 font-semibold' };
  if (status === 'warning') return { label: 'اقترب من الحد', className: 'text-amber-700 font-semibold' };
  if (status === 'unlimited') return { label: 'مفتوح', className: 'text-teal-700 font-semibold' };
  return { label: 'ضمن الحد', className: 'text-emerald-700 font-medium' };
}

function clampBarWidth(percent: number): string {
  return `${Math.max(0, Math.min(100, percent))}%`;
}

export const LimitsView: React.FC<LimitsViewProps> = ({
  user,
  incoming,
  outgoing,
  wallets,
  canViewProfitTotals = false,
  initialDirection,
}) => {
  const canViewOutgoing = userHasPermission(user, 'view.outgoing');
  const canViewIncoming = userHasPermission(user, 'view.incoming');

  const resolveDefaultDirection = (): LimitDirection => {
    if (initialDirection === 'receive' && canViewIncoming) return 'receive';
    if (initialDirection === 'send' && canViewOutgoing) return 'send';
    if (canViewOutgoing) return 'send';
    return 'receive';
  };

  const todayCairo = getCairoNow().cairoDate;
  const [direction, setDirection] = useState<LimitDirection>(resolveDefaultDirection);
  const [channelFilter, setChannelFilter] = useState<'all' | LimitChannel>('all');
  const [targetDate, setTargetDate] = useState<string>(todayCairo);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (initialDirection === 'receive' && canViewIncoming) setDirection('receive');
    else if (initialDirection === 'send' && canViewOutgoing) setDirection('send');
  }, [initialDirection, canViewIncoming, canViewOutgoing]);

  useEffect(() => {
    if (direction === 'send' && !canViewOutgoing && canViewIncoming) setDirection('receive');
    if (direction === 'receive' && !canViewIncoming && canViewOutgoing) setDirection('send');
  }, [direction, canViewIncoming, canViewOutgoing]);

  const effectiveDate = targetDate || todayCairo;
  const isToday = effectiveDate === todayCairo;

  const sendStats = useMemo(
    () =>
      canViewOutgoing
        ? summarizeUsedWallets(
            computeDirectionLimitReport({
              direction: 'send',
              incoming: [],
              outgoing,
              wallets,
              targetDateCairo: effectiveDate,
              channelFilter: 'all',
            })
          )
        : null,
    [canViewOutgoing, outgoing, wallets, effectiveDate]
  );

  const receiveStats = useMemo(
    () =>
      canViewIncoming
        ? summarizeUsedWallets(
            computeDirectionLimitReport({
              direction: 'receive',
              incoming,
              outgoing: [],
              wallets,
              targetDateCairo: effectiveDate,
              channelFilter: 'all',
            })
          )
        : null,
    [canViewIncoming, incoming, wallets, effectiveDate]
  );

  const activeStats = direction === 'send' ? sendStats : receiveStats;

  const normalizedQuery = search.trim().toLowerCase();

  const visibleWallets = useMemo(() => {
    if (!activeStats) return [];
    return activeStats.usedWallets.filter((w) => {
      if (channelFilter !== 'all' && w.channel !== channelFilter) return false;
      if (!normalizedQuery) return true;
      const hay = [
        w.walletNumberDisplay,
        w.walletNumberNormalized,
        w.rule.label,
        ...w.linkedWalletNames,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [activeStats, channelFilter, normalizedQuery]);

  const netBalances = useMemo(
    () =>
      computeWalletNumberNetBalances({
        incoming,
        outgoing,
        wallets,
      }),
    [incoming, outgoing, wallets]
  );

  const netBalancesByKey = useMemo(() => {
    const map = new Map<string, WalletNumberNetBalance>();
    for (const item of netBalances) map.set(item.key, item);
    return map;
  }, [netBalances]);

  const filteredNetBalances = useMemo(() => {
    return netBalances.filter((b) => {
      if (channelFilter !== 'all' && b.channel !== channelFilter) return false;
      if (!normalizedQuery) return true;
      const hay = [b.walletNumberDisplay, b.walletNumberNormalized, ...b.linkedWalletNames]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [netBalances, channelFilter, normalizedQuery]);

  const totalNetRemainingPiasters = useMemo(
    () =>
      filteredNetBalances.reduce(
        (acc, b) =>
          acc +
          (canViewProfitTotals
            ? b.netRemainingPiasters
            : b.totalIncomingPiasters - b.totalOutgoingPiasters - b.totalOutgoingBankFeesFromBalancePiasters),
        0
      ),
    [filteredNetBalances, canViewProfitTotals]
  );

  const isSend = direction === 'send';
  const usedLabel = isSend ? 'أُرسل' : 'استُقبل';

  const renderDirectionBox = (dir: LimitDirection, stats: UsedDirectionStats) => {
    const active = direction === dir;
    const isSendBox = dir === 'send';
    const Icon = isSendBox ? ArrowUpRight : ArrowDownLeft;
    const activeBorder = isSendBox
      ? 'border-rose-600 ring-1 ring-rose-600/15'
      : 'border-emerald-600 ring-1 ring-emerald-600/15';
    const iconBg = active
      ? isSendBox
        ? 'bg-rose-600 text-white'
        : 'bg-emerald-600 text-white'
      : 'bg-slate-100 text-slate-700';
    const accentText = isSendBox ? 'text-rose-700' : 'text-emerald-700';

    const hasCapped = stats.cappedCount > 0;
    const hasUnlimited = stats.unlimitedCount > 0;
    const onlyUnlimited = !hasCapped && hasUnlimited;
    const totalUsedCount = stats.usedWallets.length;

    const metaParts: string[] = [];
    if (totalUsedCount === 0) {
      metaParts.push('لا توجد أرقام مستخدمة');
    } else {
      if (stats.vodafoneCount > 0) metaParts.push(`${stats.vodafoneCount} فودافون كاش`);
      if (stats.instapayCount > 0) {
        metaParts.push(isSendBox ? `${stats.instapayCount} إنستاباي` : `${stats.instapayCount} إنستاباي (مفتوح)`);
      }
      metaParts.push(`${stats.todayTxCount} ${isToday ? 'اليوم' : 'في التاريخ'}`);
    }

    return (
      <button
        type="button"
        onClick={() => setDirection(dir)}
        aria-pressed={active}
        className={`w-full text-right rounded-xl border bg-white p-5 sm:p-6 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/30 ${
          active ? activeBorder : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 transition-colors ${iconBg}`}>
              <Icon className="w-5 h-5" />
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight">
              {isSendBox ? 'حد الإرسال' : 'حد الاستقبال'}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            <ChannelBrandIcon channel="vodafone_cash" size="sm" framed />
            <ChannelBrandIcon channel="instapay" size="sm" framed />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5 pt-4 border-t border-slate-100">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">{isToday ? 'اليومي' : effectiveDate}</span>
              {hasCapped && <span className="font-mono-num text-slate-500">{stats.cappedDailyPercent}%</span>}
              {onlyUnlimited && <span className="text-teal-700 font-medium">مفتوح</span>}
            </div>
            <div
              className={`font-mono-num text-lg sm:text-xl font-bold ${
                onlyUnlimited
                  ? 'text-teal-700'
                  : !hasCapped
                  ? 'text-slate-400'
                  : stats.cappedDailyRemaining < 0
                  ? 'text-rose-700'
                  : accentText
              }`}
            >
              {onlyUnlimited ? 'مفتوح' : hasCapped ? formatPiasters(stats.cappedDailyRemaining) : '—'}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              {onlyUnlimited ? (
                <div className="h-full w-full rounded-full bg-teal-100" />
              ) : (
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(stats.cappedDailyPercent)}`}
                  style={{ width: clampBarWidth(hasCapped ? stats.cappedDailyPercent : 0) }}
                />
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono-num">
              {onlyUnlimited
                ? `${isSendBox ? 'أُرسل' : 'استُقبل'}: ${formatPiasters(stats.unlimitedDailyUsed)}`
                : hasCapped
                ? `${isSendBox ? 'أُرسل' : 'استُقبل'}: ${formatPiasters(stats.cappedDailyUsed)} / ${formatPiasters(stats.cappedDailyLimit)}`
                : '—'}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">الشهري</span>
              {hasCapped && <span className="font-mono-num text-slate-500">{stats.cappedMonthlyPercent}%</span>}
              {onlyUnlimited && <span className="text-teal-700 font-medium">مفتوح</span>}
            </div>
            <div
              className={`font-mono-num text-lg sm:text-xl font-bold ${
                onlyUnlimited
                  ? 'text-teal-700'
                  : !hasCapped
                  ? 'text-slate-400'
                  : stats.cappedMonthlyRemaining < 0
                  ? 'text-rose-700'
                  : 'text-slate-900'
              }`}
            >
              {onlyUnlimited ? 'مفتوح' : hasCapped ? formatPiasters(stats.cappedMonthlyRemaining) : '—'}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              {onlyUnlimited ? (
                <div className="h-full w-full rounded-full bg-teal-100" />
              ) : (
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(stats.cappedMonthlyPercent)}`}
                  style={{ width: clampBarWidth(hasCapped ? stats.cappedMonthlyPercent : 0) }}
                />
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono-num">
              {onlyUnlimited
                ? `${isSendBox ? 'أُرسل' : 'استُقبل'}: ${formatPiasters(stats.unlimitedMonthlyUsed)}`
                : hasCapped
                ? `${isSendBox ? 'أُرسل' : 'استُقبل'}: ${formatPiasters(stats.cappedMonthlyUsed)} / ${formatPiasters(stats.cappedMonthlyLimit)}`
                : '—'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">
          <span>{metaParts.join(' · ')}</span>
          {stats.exceededCount > 0 ? (
            <span className="text-rose-700 font-semibold">{stats.exceededCount} تجاوزت الحد</span>
          ) : stats.warningCount > 0 ? (
            <span className="text-amber-700 font-semibold">{stats.warningCount} قريبة من الحد</span>
          ) : null}
        </div>
      </button>
    );
  };

  const renderWalletCard = (w: WalletLimitSummary) => {
    const statusInfo = statusTextInfo(w.status);
    const borderHover =
      w.status === 'exceeded'
        ? 'border-rose-200'
        : w.channel === 'vodafone_cash'
        ? 'border-slate-200 hover:border-red-200'
        : 'border-slate-200 hover:border-purple-200';

    return (
      <article
        key={w.key}
        className={`rounded-xl border bg-white p-4 sm:p-5 space-y-4 transition-colors ${borderHover}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <ChannelBrandIcon channel={w.channel} size="md" framed />
            <div className="min-w-0">
              <div dir="ltr" className="font-mono-num text-base sm:text-lg font-bold text-slate-900 inline-block break-all">
                {w.walletNumberDisplay}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="font-medium text-slate-700">{w.rule.shortLabel}</span>
                {w.linkedWalletNames.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[200px]">{w.linkedWalletNames.join('، ')}</span>
                  </>
                )}
              </div>
            </div>
          </div>
          <span className={`text-xs shrink-0 pt-0.5 ${statusInfo.className}`}>{statusInfo.label}</span>
        </div>

        {w.isUnlimited ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg bg-slate-50 border border-slate-200/80 p-3.5">
            <div className="space-y-1">
              <div className="text-xs text-slate-500">{isToday ? 'اليومي' : effectiveDate}</div>
              <div className="font-mono-num text-base sm:text-lg font-bold text-slate-900">
                {formatPiasters(w.dailyUsedPiasters)}
              </div>
              <div className="text-[11px] text-teal-700 font-medium">المتبقي: مفتوح</div>
            </div>
            <div className="space-y-1 sm:border-r sm:border-slate-200 sm:pr-3">
              <div className="text-xs text-slate-500">الشهري</div>
              <div className="font-mono-num text-base sm:text-lg font-bold text-slate-900">
                {formatPiasters(w.monthlyUsedPiasters)}
              </div>
              <div className="text-[11px] text-teal-700 font-medium">المتبقي: مفتوح</div>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold text-slate-800">
                  اليومي{' '}
                  {w.dailyLimitPiasters !== null && (
                    <span className="font-normal text-slate-500 font-mono-num">
                      ({formatPiasters(w.dailyLimitPiasters)})
                    </span>
                  )}
                </span>
                <span className="font-mono-num text-slate-500">{w.dailyPercent ?? 0}%</span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 rounded-lg px-3 py-2.5 border border-slate-100">
                <div>
                  <span className="text-[11px] text-slate-500 block">{usedLabel}</span>
                  <span className="font-mono-num text-sm sm:text-base font-bold text-slate-900">
                    {formatPiasters(w.dailyUsedPiasters)}
                  </span>
                </div>
                <div className="border-r border-slate-200 pr-3">
                  <span className="text-[11px] text-slate-500 block">المتبقي</span>
                  <span
                    className={`font-mono-num text-sm sm:text-base font-bold ${
                      w.dailyRemainingPiasters !== null && w.dailyRemainingPiasters < 0
                        ? 'text-rose-700'
                        : (w.dailyPercent ?? 0) >= 80
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {w.dailyRemainingPiasters === null
                      ? 'مفتوح'
                      : w.dailyRemainingPiasters < 0
                      ? `تجاوز ${formatPiasters(Math.abs(w.dailyRemainingPiasters))}`
                      : formatPiasters(w.dailyRemainingPiasters)}
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(w.dailyPercent ?? 0)}`}
                  style={{ width: clampBarWidth(w.dailyPercent ?? 0) }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold text-slate-800">
                  الشهري{' '}
                  {w.monthlyLimitPiasters !== null && (
                    <span className="font-normal text-slate-500 font-mono-num">
                      ({formatPiasters(w.monthlyLimitPiasters)})
                    </span>
                  )}
                </span>
                <span className="font-mono-num text-slate-500">{w.monthlyPercent ?? 0}%</span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 rounded-lg px-3 py-2.5 border border-slate-100">
                <div>
                  <span className="text-[11px] text-slate-500 block">{usedLabel}</span>
                  <span className="font-mono-num text-sm sm:text-base font-bold text-slate-900">
                    {formatPiasters(w.monthlyUsedPiasters)}
                  </span>
                </div>
                <div className="border-r border-slate-200 pr-3">
                  <span className="text-[11px] text-slate-500 block">المتبقي</span>
                  <span
                    className={`font-mono-num text-sm sm:text-base font-bold ${
                      w.monthlyRemainingPiasters !== null && w.monthlyRemainingPiasters < 0
                        ? 'text-rose-700'
                        : (w.monthlyPercent ?? 0) >= 80
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {w.monthlyRemainingPiasters === null
                      ? 'مفتوح'
                      : w.monthlyRemainingPiasters < 0
                      ? `تجاوز ${formatPiasters(Math.abs(w.monthlyRemainingPiasters))}`
                      : formatPiasters(w.monthlyRemainingPiasters)}
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(w.monthlyPercent ?? 0)}`}
                  style={{ width: clampBarWidth(w.monthlyPercent ?? 0) }}
                />
              </div>
            </div>
          </div>
        )}

        {(() => {
          const bal = netBalancesByKey.get(w.key);
          if (!bal) return null;
          const remaining = canViewProfitTotals
            ? bal.netRemainingPiasters
            : bal.totalIncomingPiasters - bal.totalOutgoingPiasters - bal.totalOutgoingBankFeesFromBalancePiasters;
          return (
            <div className="rounded-lg bg-teal-50/50 border border-teal-200/80 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-teal-950 flex items-center gap-1.5">
                  <Banknote className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>{canViewProfitTotals ? 'الرصيد الفعلي المتبقي (بعد الربح والصادر)' : 'الرصيد المتبقي (بعد الصادر)'}</span>
                </span>
                <span
                  className={`font-mono-num text-base font-bold ${
                    remaining < 0 ? 'text-rose-700' : 'text-teal-700'
                  }`}
                >
                  {formatPiasters(remaining)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-num text-slate-600">
                <span>
                  وارد: <strong className="text-emerald-700">{formatPiasters(bal.totalIncomingPiasters)}</strong>
                </span>
                {canViewProfitTotals && (
                  <span>
                    ربح: <strong className="text-indigo-700">-{formatPiasters(bal.totalProfitPiasters)}</strong>
                  </span>
                )}
                <span>
                  صادر: <strong className="text-rose-700">-{formatPiasters(bal.totalOutgoingPiasters)}</strong>
                </span>
                {bal.totalOutgoingBankFeesFromBalancePiasters !== 0 && (
                  <span>
                    عمولة بنك:{' '}
                    <strong className="text-amber-700">
                      -{formatPiasters(bal.totalOutgoingBankFeesFromBalancePiasters)}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          );
        })()}
      </article>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Two Boxes: Sending & Receiving Limits */}
      <div className={`grid grid-cols-1 ${sendStats && receiveStats ? 'md:grid-cols-2' : ''} gap-4`}>
        {sendStats && renderDirectionBox('send', sendStats)}
        {receiveStats && renderDirectionBox('receive', receiveStats)}
      </div>

      {/* Compact Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0" role="group" aria-label="تصفية حسب الوسيلة">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'vodafone_cash', label: 'فودافون كاش' },
              { id: 'instapay', label: 'إنستاباي' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setChannelFilter(opt.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer min-h-[34px] inline-flex items-center gap-1.5 ${
                channelFilter === opt.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.id !== 'all' && <ChannelBrandIcon channel={opt.id} size="xs" />}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم المحفظة أو اسمها..."
            className="w-full pr-9 pl-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 min-h-[38px]"
          />
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            id="limits-target-date"
            type="date"
            value={targetDate}
            aria-label="التاريخ"
            onChange={(e) => setTargetDate(e.target.value || todayCairo)}
            className="px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg bg-white min-h-[38px]"
          />
          {!isToday && (
            <button
              type="button"
              onClick={() => setTargetDate(todayCairo)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer min-h-[38px]"
            >
              اليوم
            </button>
          )}
        </div>
      </div>

      {/* Actual Remaining Balances Summary Per Number */}
      {filteredNetBalances.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
            <div className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">
                {canViewProfitTotals
                  ? 'الرصيد الفعلي المتبقي لكل رقم (بعد خصم الربح والصادر)'
                  : 'الرصيد المتبقي لكل رقم (بعد خصم الصادر)'}
              </h3>
            </div>
            <div className="text-xs text-slate-600">
              إجمالي المتبقي:{' '}
              <strong
                className={`font-mono-num text-sm ${
                  totalNetRemainingPiasters < 0 ? 'text-rose-700' : 'text-teal-700'
                }`}
              >
                {formatPiasters(totalNetRemainingPiasters)}
              </strong>
            </div>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredNetBalances.map((bal) => {
              const remaining = canViewProfitTotals
                ? bal.netRemainingPiasters
                : bal.totalIncomingPiasters - bal.totalOutgoingPiasters - bal.totalOutgoingBankFeesFromBalancePiasters;
              return (
                <div
                  key={bal.key}
                  className="rounded-lg border border-slate-200 bg-slate-50/40 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChannelBrandIcon channel={bal.channel} size="sm" framed />
                      <div className="min-w-0">
                        <div dir="ltr" className="font-mono-num text-sm font-bold text-slate-900 truncate inline-block">
                          {bal.walletNumberDisplay}
                        </div>
                        {bal.linkedWalletNames.length > 0 && (
                          <div className="text-[11px] text-slate-500 truncate">
                            {bal.linkedWalletNames.join('، ')}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div className="text-[10px] text-slate-500">المتبقي الفعلي</div>
                      <div
                        className={`font-mono-num text-base font-bold ${
                          remaining < 0 ? 'text-rose-700' : 'text-teal-700'
                        }`}
                      >
                        {formatPiasters(remaining)}
                      </div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-num text-slate-600">
                    <span>
                      وارد: <strong className="text-emerald-700">{formatPiasters(bal.totalIncomingPiasters)}</strong>
                    </span>
                    {canViewProfitTotals && (
                      <span>
                        ربح: <strong className="text-indigo-700">-{formatPiasters(bal.totalProfitPiasters)}</strong>
                      </span>
                    )}
                    <span>
                      صادر: <strong className="text-rose-700">-{formatPiasters(bal.totalOutgoingPiasters)}</strong>
                    </span>
                    {bal.totalOutgoingBankFeesFromBalancePiasters !== 0 && (
                      <span>
                        بنك:{' '}
                        <strong className="text-amber-700">
                          -{formatPiasters(bal.totalOutgoingBankFeesFromBalancePiasters)}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Used Wallet Limit Cards Only */}
      {visibleWallets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <div className="flex items-center justify-center gap-2.5" aria-hidden="true">
            {channelFilter !== 'instapay' && <ChannelBrandIcon channel="vodafone_cash" size="md" framed />}
            {channelFilter !== 'vodafone_cash' && <ChannelBrandIcon channel="instapay" size="md" framed />}
          </div>
          <p className="text-sm font-medium text-slate-600">
            {normalizedQuery
              ? 'لا توجد أرقام مطابقة للبحث'
              : `لا توجد أرقام مستخدمة في ${isSend ? 'الإرسال' : 'الاستقبال'} خلال هذا الشهر`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visibleWallets.map((w) => renderWalletCard(w))}
        </div>
      )}
    </div>
  );
};
