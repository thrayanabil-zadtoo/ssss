import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Download,
  Printer,
  Search,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import {
  CHANNEL_LIMIT_RULES,
  cleanWalletNumberInput,
  collectKnownWalletNumbers,
  computeDirectionLimitReport,
  type LimitChannel,
  type LimitDirection,
  type LimitStatus,
  type UnassignedLimitTx,
  type WalletLimitSummary,
} from '../shared/limits.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  type AuthUser,
  type IncomingTransaction,
  type OutgoingTransaction,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { IncomingDetailModal, OutgoingDetailModal } from './TransactionModals.tsx';

interface LimitsViewProps {
  user: AuthUser;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  initialDirection?: LimitDirection;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

function barFillClass(percent: number): string {
  if (percent >= 100) return 'bg-rose-600';
  if (percent >= 80) return 'bg-amber-500';
  return 'bg-emerald-600';
}

function statusTextInfo(status: LimitStatus): { label: string; className: string } {
  if (status === 'exceeded') return { label: 'تجاوز الحد', className: 'text-rose-700 font-semibold' };
  if (status === 'warning') return { label: 'اقترب من الحد', className: 'text-amber-700 font-semibold' };
  if (status === 'unlimited') return { label: 'مفتوح (بلا حد)', className: 'text-teal-700 font-semibold' };
  return { label: 'ضمن الحد', className: 'text-emerald-700 font-medium' };
}

function clampBarWidth(percent: number): string {
  const clamped = Math.max(0, Math.min(100, percent));
  return `${clamped}%`;
}

export const LimitsView: React.FC<LimitsViewProps> = ({
  user,
  incoming,
  outgoing,
  wallets,
  initialDirection,
  onRefresh,
  onPrintReport,
}) => {
  const canViewOutgoing = userHasPermission(user, 'view.outgoing');
  const canViewIncoming = userHasPermission(user, 'view.incoming');
  const canExport =
    userHasPermission(user, 'view.reports') || canViewOutgoing || canViewIncoming;

  const canEditIncomingApproved =
    userHasPermission(user, 'op.incoming.approve') || userHasPermission(user, 'fin.tx.correct');
  const canEditOutgoingApproved =
    userHasPermission(user, 'op.outgoing.approve') || userHasPermission(user, 'fin.tx.correct');
  const canCreateIncoming = userHasPermission(user, 'op.incoming.create');
  const canCreateOutgoing = userHasPermission(user, 'op.outgoing.create');

  const canEditUnassigned = (item: UnassignedLimitTx): boolean => {
    if (item.direction === 'receive') {
      return canEditIncomingApproved || (item.status === 'pending' && canCreateIncoming);
    }
    return canEditOutgoingApproved || (item.status === 'pending' && canCreateOutgoing);
  };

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
  const [selectedWalletKey, setSelectedWalletKey] = useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = useState<'month' | 'day'>('month');
  const [ledgerTab, setLedgerTab] = useState<'entries' | 'people'>('entries');

  const [unassignedExpanded, setUnassignedExpanded] = useState<boolean>(false);
  const [draftNumbers, setDraftNumbers] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);

  const [openedIncoming, setOpenedIncoming] = useState<IncomingTransaction | null>(null);
  const [openedOutgoing, setOpenedOutgoing] = useState<OutgoingTransaction | null>(null);

  useEffect(() => {
    if (initialDirection === 'receive' && canViewIncoming) setDirection('receive');
    else if (initialDirection === 'send' && canViewOutgoing) setDirection('send');
  }, [initialDirection, canViewIncoming, canViewOutgoing]);

  useEffect(() => {
    if (direction === 'send' && !canViewOutgoing && canViewIncoming) setDirection('receive');
    if (direction === 'receive' && !canViewIncoming && canViewOutgoing) setDirection('send');
  }, [direction, canViewIncoming, canViewOutgoing]);

  useEffect(() => {
    setSelectedWalletKey(null);
    setAssignError(null);
  }, [direction, channelFilter]);

  const sendReport = useMemo(
    () =>
      canViewOutgoing
        ? computeDirectionLimitReport({
            direction: 'send',
            incoming,
            outgoing,
            wallets,
            targetDateCairo: targetDate || todayCairo,
            channelFilter: 'all',
          })
        : null,
    [canViewOutgoing, incoming, outgoing, wallets, targetDate, todayCairo]
  );

  const receiveReport = useMemo(
    () =>
      canViewIncoming
        ? computeDirectionLimitReport({
            direction: 'receive',
            incoming,
            outgoing,
            wallets,
            targetDateCairo: targetDate || todayCairo,
            channelFilter: 'all',
          })
        : null,
    [canViewIncoming, incoming, outgoing, wallets, targetDate, todayCairo]
  );

  const activeReport = useMemo(
    () =>
      computeDirectionLimitReport({
        direction,
        incoming: canViewIncoming ? incoming : [],
        outgoing: canViewOutgoing ? outgoing : [],
        wallets,
        targetDateCairo: targetDate || todayCairo,
        channelFilter,
      }),
    [direction, incoming, outgoing, canViewIncoming, canViewOutgoing, wallets, targetDate, todayCairo, channelFilter]
  );

  useEffect(() => {
    if (activeReport.wallets.length === 0 && activeReport.unassigned.length > 0) {
      setUnassignedExpanded(true);
    } else if (activeReport.unassigned.length > 0 && activeReport.unassigned.length <= 6) {
      setUnassignedExpanded(true);
    }
  }, [activeReport.wallets.length, activeReport.unassigned.length, direction]);

  const knownVodafoneSuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, incoming, outgoing, 'vodafone_cash'),
    [wallets, incoming, outgoing]
  );
  const knownInstapaySuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, incoming, outgoing, 'instapay'),
    [wallets, incoming, outgoing]
  );

  const normalizedQuery = search.trim().toLowerCase();

  const filteredWallets = useMemo(() => {
    if (!normalizedQuery) return activeReport.wallets;
    return activeReport.wallets.filter((w) => {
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
  }, [activeReport.wallets, normalizedQuery]);

  const selectedWallet = useMemo(
    () => activeReport.wallets.find((w) => w.key === selectedWalletKey) ?? null,
    [activeReport.wallets, selectedWalletKey]
  );

  const visibleEntries = useMemo(() => {
    return activeReport.entries.filter((e) => {
      if (selectedWalletKey && e.walletGroupKey !== selectedWalletKey) return false;
      if (periodFilter === 'day' && !e.isOnTargetDate) return false;
      if (normalizedQuery) {
        const hay = `${e.txCode} ${e.walletNumberDisplay} ${e.walletNumberNormalized} ${e.counterpartyName} ${e.counterpartyPhone} ${e.operatorUsername} ${e.walletName} ${e.referenceNumber}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [activeReport.entries, selectedWalletKey, periodFilter, normalizedQuery]);

  const visiblePeople = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        phone: string;
        count: number;
        totalPiasters: number;
        walletNumbers: string[];
        latestDateCairo: string;
        latestWalletNumber: string;
        latestDailyRemaining: number | null;
        latestMonthlyRemaining: number | null;
      }
    >();
    // visibleEntries is sorted newest-first, so the first occurrence holds the latest remaining values
    for (const e of visibleEntries) {
      const name = e.counterpartyName || 'غير محدد';
      const key = `${name.toLowerCase()}::${e.counterpartyPhone.trim()}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          name,
          phone: e.counterpartyPhone,
          count: 1,
          totalPiasters: e.amountPiasters,
          walletNumbers: [e.walletNumberDisplay],
          latestDateCairo: e.txDateCairo,
          latestWalletNumber: e.walletNumberDisplay,
          latestDailyRemaining: e.dailyRemainingAfterPiasters,
          latestMonthlyRemaining: e.monthlyRemainingAfterPiasters,
        });
      } else {
        existing.count += 1;
        existing.totalPiasters += e.amountPiasters;
        if (!existing.walletNumbers.includes(e.walletNumberDisplay)) {
          existing.walletNumbers.push(e.walletNumberDisplay);
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.totalPiasters - a.totalPiasters || b.latestDateCairo.localeCompare(a.latestDateCairo)
    );
  }, [visibleEntries]);

  const incomingById = useMemo(() => {
    const m = new Map<number, IncomingTransaction>();
    for (const t of incoming) m.set(t.id, t);
    return m;
  }, [incoming]);

  const outgoingById = useMemo(() => {
    const m = new Map<number, OutgoingTransaction>();
    for (const t of outgoing) m.set(t.id, t);
    return m;
  }, [outgoing]);

  const handleOpenTransaction = (dir: LimitDirection, id: number) => {
    if (dir === 'receive') {
      const found = incomingById.get(id);
      if (found) setOpenedIncoming(found);
    } else {
      const found = outgoingById.get(id);
      if (found) setOpenedOutgoing(found);
    }
  };

  const handleSaveUnassigned = async (item: UnassignedLimitTx) => {
    const rowKey = `${item.direction}-${item.id}`;
    const cleaned = cleanWalletNumberInput(draftNumbers[rowKey] || '');
    if (!cleaned) {
      setAssignError(`يرجى إدخال رقم المحفظة للعملية ${item.txCode} قبل الحفظ.`);
      return;
    }
    setAssignError(null);
    setSavingKey(rowKey);
    try {
      if (item.direction === 'receive') {
        await api.updateIncomingLimitWallet(item.id, { limitWalletNumber: cleaned });
      } else {
        await api.updateOutgoingLimitWallet(item.id, { limitWalletNumber: cleaned });
      }
      setDraftNumbers((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
      onRefresh();
    } catch (err: any) {
      setAssignError(err?.message || 'تعذر حفظ رقم المحفظة');
    } finally {
      setSavingKey(null);
    }
  };

  const isSend = direction === 'send';
  const directionTitle = isSend ? 'حد الإرسال' : 'حد الاستقبال';
  const isToday = (targetDate || todayCairo) === todayCairo;

  const exportHeaders = isSend
    ? [
        'التاريخ والوقت',
        'المستلم',
        'هاتف المستلم',
        'من أرسل (المسجل)',
        'رقم المحفظة',
        'الوسيلة',
        'المبلغ (ج.م)',
        'المتبقي اليوم بعد العملية (ج.م)',
        'المتبقي الشهري بعد العملية (ج.م)',
        'رقم العملية',
      ]
    : [
        'التاريخ والوقت',
        'من أرسل',
        'هاتف المرسل',
        'رقم المحفظة',
        'الوسيلة',
        'المبلغ (ج.م)',
        'المتبقي اليوم بعد العملية (ج.م)',
        'المتبقي الشهري بعد العملية (ج.م)',
        'رقم العملية',
        'المسجل',
      ];

  const buildExportRows = () =>
    visibleEntries.map((e) =>
      isSend
        ? [
            e.txDateCairo,
            e.counterpartyName || 'غير محدد',
            e.counterpartyPhone || '—',
            e.operatorUsername,
            e.walletNumberDisplay,
            CHANNEL_LABELS[e.channel],
            formatPiasters(e.amountPiasters, false),
            e.dailyRemainingAfterPiasters === null ? 'مفتوح (بلا حد)' : formatPiasters(e.dailyRemainingAfterPiasters, false),
            e.monthlyRemainingAfterPiasters === null ? 'مفتوح (بلا حد)' : formatPiasters(e.monthlyRemainingAfterPiasters, false),
            e.txCode,
          ]
        : [
            e.txDateCairo,
            e.counterpartyName || 'غير محدد',
            e.counterpartyPhone || '—',
            e.walletNumberDisplay,
            CHANNEL_LABELS[e.channel],
            formatPiasters(e.amountPiasters, false),
            e.dailyRemainingAfterPiasters === null ? 'مفتوح (بلا حد)' : formatPiasters(e.dailyRemainingAfterPiasters, false),
            e.monthlyRemainingAfterPiasters === null ? 'مفتوح (بلا حد)' : formatPiasters(e.monthlyRemainingAfterPiasters, false),
            e.txCode,
            e.operatorUsername,
          ]
    );

  const renderDirectionBox = (
    dir: LimitDirection,
    report: ReturnType<typeof computeDirectionLimitReport>
  ) => {
    const active = direction === dir;
    const isSendBox = dir === 'send';
    const Icon = isSendBox ? ArrowUpRight : ArrowDownLeft;
    const activeBorder = isSendBox ? 'border-rose-600 ring-1 ring-rose-600/15' : 'border-emerald-600 ring-1 ring-emerald-600/15';
    const iconBg = active
      ? isSendBox
        ? 'bg-rose-600 text-white'
        : 'bg-emerald-600 text-white'
      : 'bg-slate-100 text-slate-700';
    const accentText = isSendBox ? 'text-rose-700' : 'text-emerald-700';
    const activeTag = isSendBox ? 'text-rose-700' : 'text-emerald-700';

    const hasCapped = report.cappedWalletCount > 0;
    const hasUnlimited = report.unlimitedWalletCount > 0;
    const onlyUnlimited = !hasCapped && hasUnlimited;
    const dailyPct = report.totalDailyPercent ?? 0;
    const monthlyPct = report.totalMonthlyPercent ?? 0;

    const metaParts: string[] = [];
    if (report.totalWalletCount === 0) {
      metaParts.push('لا توجد أرقام محافظ مرتبطة بعد');
    } else {
      if (report.vodafoneCount > 0) metaParts.push(`${report.vodafoneCount} فودافون كاش`);
      if (report.instapayCount > 0) {
        metaParts.push(isSendBox ? `${report.instapayCount} إنستاباي` : `${report.instapayCount} إنستاباي (مفتوح)`);
      }
      metaParts.push(`${report.todayTxCount} عملية اليوم`);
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
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 transition-colors ${iconBg}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight">
                {isSendBox ? 'حد الإرسال' : 'حد الاستقبال'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSendBox ? 'التحويلات الصادرة المعتمدة' : 'التحويلات الواردة المعتمدة · إنستاباي مفتوح'}
              </p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-2 shrink-0">
            <span className={`text-xs font-semibold ${active ? activeTag : 'text-slate-400'}`}>
              {active ? 'معروض الآن' : 'اضغط للعرض'}
            </span>
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <ChannelBrandIcon channel="vodafone_cash" size="sm" framed />
              <ChannelBrandIcon channel="instapay" size="sm" framed />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5 pt-4 border-t border-slate-100">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">{isToday ? 'المتبقي اليوم' : `المتبقي (${report.targetDate})`}</span>
              {hasCapped && report.totalDailyPercent !== null && (
                <span className="font-mono-num text-slate-500">{report.totalDailyPercent}%</span>
              )}
              {onlyUnlimited && <span className="text-teal-700 font-medium">بلا حد</span>}
            </div>
            <div
              className={`font-mono-num text-lg sm:text-xl font-bold ${
                onlyUnlimited
                  ? 'text-teal-700'
                  : !hasCapped
                  ? 'text-slate-400'
                  : report.totalDailyRemainingPiasters < 0
                  ? 'text-rose-700'
                  : accentText
              }`}
            >
              {onlyUnlimited ? 'مفتوح' : hasCapped ? formatPiasters(report.totalDailyRemainingPiasters) : '—'}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              {onlyUnlimited ? (
                <div className="h-full w-full rounded-full bg-teal-100" />
              ) : (
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(dailyPct)}`}
                  style={{ width: clampBarWidth(hasCapped ? dailyPct : 0) }}
                />
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono-num">
              {onlyUnlimited
                ? `المستقبَل اليوم: ${formatPiasters(report.unlimitedDailyUsedPiasters)}`
                : hasCapped
                ? `المستخدم${hasUnlimited ? ' (ذات حد)' : ''}: ${formatPiasters(report.cappedDailyUsedPiasters)} من ${formatPiasters(report.totalDailyLimitPiasters)}`
                : 'يُحسب لكل رقم محفظة'}
              {hasCapped && hasUnlimited && report.unlimitedDailyUsedPiasters > 0 && (
                <span className="block text-teal-700 mt-0.5">
                  + إنستاباي (مفتوح): {formatPiasters(report.unlimitedDailyUsedPiasters)}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">المتبقي هذا الشهر</span>
              {hasCapped && report.totalMonthlyPercent !== null && (
                <span className="font-mono-num text-slate-500">{report.totalMonthlyPercent}%</span>
              )}
              {onlyUnlimited && <span className="text-teal-700 font-medium">بلا حد</span>}
            </div>
            <div
              className={`font-mono-num text-lg sm:text-xl font-bold ${
                onlyUnlimited
                  ? 'text-teal-700'
                  : !hasCapped
                  ? 'text-slate-400'
                  : report.totalMonthlyRemainingPiasters < 0
                  ? 'text-rose-700'
                  : 'text-slate-900'
              }`}
            >
              {onlyUnlimited ? 'مفتوح' : hasCapped ? formatPiasters(report.totalMonthlyRemainingPiasters) : '—'}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              {onlyUnlimited ? (
                <div className="h-full w-full rounded-full bg-teal-100" />
              ) : (
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(monthlyPct)}`}
                  style={{ width: clampBarWidth(hasCapped ? monthlyPct : 0) }}
                />
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono-num">
              {onlyUnlimited
                ? `المستقبَل هذا الشهر: ${formatPiasters(report.unlimitedMonthlyUsedPiasters)}`
                : hasCapped
                ? `المستخدم${hasUnlimited ? ' (ذات حد)' : ''}: ${formatPiasters(report.cappedMonthlyUsedPiasters)} من ${formatPiasters(report.totalMonthlyLimitPiasters)}`
                : isSendBox
                ? 'فودافون كاش وإنستاباي'
                : 'فودافون كاش (محدود) · إنستاباي (مفتوح)'}
              {hasCapped && hasUnlimited && report.unlimitedMonthlyUsedPiasters > 0 && (
                <span className="block text-teal-700 mt-0.5">
                  + إنستاباي (مفتوح): {formatPiasters(report.unlimitedMonthlyUsedPiasters)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">
          <span>
            {metaParts.join(' · ')}
            {report.cappedWalletCount > 1 && !hasUnlimited
              ? ` (إجمالي ${report.cappedWalletCount} محافظ)`
              : report.cappedWalletCount > 0 && hasUnlimited
              ? ` (المتبقي يشمل ${report.cappedWalletCount} محدودة فقط)`
              : ''}
          </span>
          <div className="flex items-center gap-2.5">
            {report.exceededCount > 0 && (
              <span className="text-rose-700 font-semibold">{report.exceededCount} تجاوزت الحد</span>
            )}
            {report.exceededCount === 0 && report.warningCount > 0 && (
              <span className="text-amber-700 font-semibold">{report.warningCount} قريبة من الحد</span>
            )}
            {report.unassignedApprovedCount > 0 && (
              <span className="text-amber-700">{report.unassignedApprovedCount} بدون رقم محفظة</span>
            )}
          </div>
        </div>
      </button>
    );
  };

  const renderWalletCard = (w: WalletLimitSummary) => {
    const isSelected = selectedWalletKey === w.key;
    const statusInfo = statusTextInfo(w.status);
    const walletBalance = w.linkedWallet?.bookBalancePiasters ?? 0;
    const maxCap = w.rule.maxWalletBalancePiasters;
    const capRemaining = maxCap !== null ? maxCap - walletBalance : null;

    return (
      <button
        key={w.key}
        type="button"
        onClick={() => setSelectedWalletKey(isSelected ? null : w.key)}
        aria-pressed={isSelected}
        className={`w-full text-right rounded-xl border bg-white p-4 sm:p-5 space-y-4 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25 ${
          isSelected
            ? 'border-slate-900 ring-1 ring-slate-900/15'
            : w.status === 'exceeded'
            ? 'border-rose-200 hover:border-rose-300'
            : w.channel === 'vodafone_cash'
            ? 'border-slate-200 hover:border-red-300/80'
            : 'border-slate-200 hover:border-purple-300/80'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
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
                    <span className="truncate max-w-[220px]">{w.linkedWalletNames.join('، ')}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>
                  {w.todayCount} {isToday ? 'اليوم' : 'في التاريخ'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{w.monthCount} هذا الشهر</span>
              </div>
            </div>
          </div>
          <div className="text-left shrink-0">
            <div className={`text-xs ${statusInfo.className}`}>{statusInfo.label}</div>
            {isSelected && <div className="text-[11px] text-slate-500 mt-0.5">محددة للعرض</div>}
          </div>
        </div>

        {w.isUnlimited ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg bg-slate-50 border border-slate-200/80 p-3">
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">{isToday ? 'إجمالي المستقبَل اليوم' : `المستقبَل (${activeReport.targetDate})`}</div>
              <div className="font-mono-num text-base font-bold text-slate-900">
                {formatPiasters(w.dailyUsedPiasters)}
              </div>
              <div className="text-[11px] text-teal-700 font-medium">الحد اليومي: مفتوح (بلا حد)</div>
            </div>
            <div className="space-y-0.5 sm:border-r sm:border-slate-200 sm:pr-3">
              <div className="text-[11px] text-slate-500">إجمالي المستقبَل هذا الشهر</div>
              <div className="font-mono-num text-base font-bold text-slate-900">
                {formatPiasters(w.monthlyUsedPiasters)}
              </div>
              <div className="text-[11px] text-teal-700 font-medium">الحد الشهري: مفتوح (بلا حد)</div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="text-slate-600 font-medium">
                  الحد اليومي (
                  <span className="font-mono-num">
                    {w.dailyLimitPiasters !== null ? formatPiasters(w.dailyLimitPiasters) : 'مفتوح'}
                  </span>
                  )
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    w.dailyRemainingPiasters === null
                      ? 'text-teal-700'
                      : w.dailyRemainingPiasters < 0
                      ? 'text-rose-700'
                      : (w.dailyPercent ?? 0) >= 80
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {w.dailyRemainingPiasters === null
                    ? 'مفتوح'
                    : w.dailyRemainingPiasters < 0
                    ? `تجاوز بمقدار ${formatPiasters(Math.abs(w.dailyRemainingPiasters))}`
                    : `المتبقي: ${formatPiasters(w.dailyRemainingPiasters)}`}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(w.dailyPercent ?? 0)}`}
                  style={{ width: clampBarWidth(w.dailyPercent ?? 0) }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                <span>المستخدم: {formatPiasters(w.dailyUsedPiasters)}</span>
                <span>{w.dailyPercent !== null ? `${w.dailyPercent}%` : 'مفتوح'}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="text-slate-600 font-medium">
                  الحد الشهري (
                  <span className="font-mono-num">
                    {w.monthlyLimitPiasters !== null ? formatPiasters(w.monthlyLimitPiasters) : 'مفتوح'}
                  </span>
                  )
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    w.monthlyRemainingPiasters === null
                      ? 'text-teal-700'
                      : w.monthlyRemainingPiasters < 0
                      ? 'text-rose-700'
                      : (w.monthlyPercent ?? 0) >= 80
                      ? 'text-amber-700'
                      : 'text-slate-900'
                  }`}
                >
                  {w.monthlyRemainingPiasters === null
                    ? 'مفتوح'
                    : w.monthlyRemainingPiasters < 0
                    ? `تجاوز بمقدار ${formatPiasters(Math.abs(w.monthlyRemainingPiasters))}`
                    : `المتبقي: ${formatPiasters(w.monthlyRemainingPiasters)}`}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barFillClass(w.monthlyPercent ?? 0)}`}
                  style={{ width: clampBarWidth(w.monthlyPercent ?? 0) }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                <span>المستخدم: {formatPiasters(w.monthlyUsedPiasters)}</span>
                <span>{w.monthlyPercent !== null ? `${w.monthlyPercent}%` : 'مفتوح'}</span>
              </div>
            </div>
          </div>
        )}

        {(w.canShowBalanceCap && maxCap !== null && capRemaining !== null) || w.latestEntry ? (
          <div className="pt-3 border-t border-slate-100 space-y-1 text-xs text-slate-500">
            {w.canShowBalanceCap && maxCap !== null && capRemaining !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>أقصى رصيد للمحفظة ({formatPiasters(maxCap)}):</span>
                <span className={`font-mono-num font-medium ${capRemaining < 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                  الرصيد الحالي {formatPiasters(walletBalance)}
                  {' · '}
                  {capRemaining < 0
                    ? `يتجاوز السقف بـ ${formatPiasters(Math.abs(capRemaining))}`
                    : `متاح ${formatPiasters(capRemaining)}`}
                </span>
              </div>
            )}
            {w.latestEntry && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate max-w-[60%]">
                  آخر حركة: <strong className="text-slate-700 font-medium">{w.latestEntry.counterpartyName || 'غير محدد'}</strong>
                </span>
                <span className="font-mono-num">
                  {formatPiasters(w.latestEntry.amountPiasters)} · {w.latestEntry.txDateCairo}
                </span>
              </div>
            )}
          </div>
        ) : null}
      </button>
    );
  };

  const vfRule = CHANNEL_LIMIT_RULES.vodafone_cash;
  const ipRule = CHANNEL_LIMIT_RULES.instapay;

  return (
    <div className="space-y-5">
      {/* Top Two Primary Direction Boxes: Sending & Receiving Limits */}
      <div className={`grid grid-cols-1 ${sendReport && receiveReport ? 'md:grid-cols-2' : ''} gap-4`}>
        {sendReport && renderDirectionBox('send', sendReport)}
        {receiveReport && renderDirectionBox('receive', receiveReport)}
      </div>

      {/* Controls & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="تصفية حسب الوسيلة">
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
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer min-h-[34px] inline-flex items-center gap-1.5 ${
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

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <label htmlFor="limits-target-date" className="text-xs text-slate-600 whitespace-nowrap">
                التاريخ (القاهرة):
              </label>
              <input
                id="limits-target-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value || todayCairo)}
                className="px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg bg-white min-h-[36px]"
              />
              {!isToday && (
                <button
                  type="button"
                  onClick={() => setTargetDate(todayCairo)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer min-h-[36px]"
                >
                  اليوم
                </button>
              )}
            </div>

            {canExport && visibleEntries.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportToExcel(
                      directionTitle,
                      `tahweelat_limits_${direction}_${activeReport.targetDate}`,
                      exportHeaders,
                      buildExportRows()
                    )
                  }
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPrintReport({
                      title: `تقرير ${directionTitle} — فودافون كاش وإنستاباي`,
                      subtitle: `التاريخ: ${activeReport.targetDate} · الشهر: ${activeReport.targetMonth}${
                        selectedWallet ? ` · المحفظة: ${selectedWallet.walletNumberDisplay}` : ''
                      }`,
                      generatedAt: new Date().toLocaleString('ar-EG'),
                      summaryPairs: activeReport.isFullyUnlimited
                        ? [
                            { label: 'عدد الحسابات النشطة', value: String(activeReport.totalWalletCount) },
                            { label: 'إجمالي المستقبَل اليوم', value: formatPiasters(activeReport.totalDailyUsedPiasters) },
                            { label: 'الحد اليومي', value: 'مفتوح (بلا حد)' },
                            { label: 'إجمالي المستقبَل الشهري', value: formatPiasters(activeReport.totalMonthlyUsedPiasters) },
                            { label: 'الحد الشهري', value: 'مفتوح (بلا حد)' },
                          ]
                        : [
                            { label: 'عدد المحافظ النشطة', value: String(activeReport.totalWalletCount) },
                            {
                              label: activeReport.unlimitedWalletCount > 0 ? 'المستخدم اليوم (ذات حد)' : 'المستخدم اليوم',
                              value: formatPiasters(activeReport.cappedDailyUsedPiasters),
                            },
                            {
                              label: activeReport.unlimitedWalletCount > 0 ? 'المتبقي اليوم (ذات حد)' : 'المتبقي اليوم',
                              value: formatPiasters(activeReport.totalDailyRemainingPiasters),
                            },
                            {
                              label: activeReport.unlimitedWalletCount > 0 ? 'المستخدم الشهري (ذات حد)' : 'المستخدم الشهري',
                              value: formatPiasters(activeReport.cappedMonthlyUsedPiasters),
                            },
                            {
                              label: activeReport.unlimitedWalletCount > 0 ? 'المتبقي الشهري (ذات حد)' : 'المتبقي الشهري',
                              value: formatPiasters(activeReport.totalMonthlyRemainingPiasters),
                            },
                            ...(activeReport.unlimitedWalletCount > 0
                              ? [
                                  {
                                    label: 'إنستاباي المستقبَل (مفتوح - شهري)',
                                    value: formatPiasters(activeReport.unlimitedMonthlyUsedPiasters),
                                  },
                                ]
                              : []),
                          ],
                      headers: exportHeaders,
                      rows: buildExportRows(),
                    })
                  }
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة / PDF</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="relative">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isSend
                ? 'بحث برقم المحفظة، اسم المستلم، من أرسل، أو رقم العملية...'
                : 'بحث برقم المحفظة، اسم المرسل، رقم الهاتف، أو رقم العملية...'
            }
            className="w-full pr-10 pl-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          />
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
        </div>
      </div>

      {/* Reference Channel Limits Strip */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200">
          <div className="px-4 py-3.5 text-xs flex items-start gap-3">
            <ChannelBrandIcon channel="vodafone_cash" variant="logo" size="md" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">حدود {vfRule.label} المعتمدة</span>
                <span className="text-slate-500">إرسال واستقبال · لكل رقم محفظة</span>
              </div>
              <div className="text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-relaxed">
                {vfRule.minPerTxPiasters !== null && (
                  <>
                    <span>
                      أدنى مبلغ: <strong className="font-mono-num text-slate-900">{formatPiasters(vfRule.minPerTxPiasters)}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {vfRule.maxSendPerTxPiasters !== null && (
                  <>
                    <span>
                      للعملية: <strong className="font-mono-num text-slate-900">{formatPiasters(vfRule.maxSendPerTxPiasters)}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {vfRule.dailySendPiasters !== null && (
                  <>
                    <span>
                      يومي: <strong className="font-mono-num text-slate-900">{formatPiasters(vfRule.dailySendPiasters)}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {vfRule.monthlySendPiasters !== null && (
                  <span>
                    شهري: <strong className="font-mono-num text-slate-900">{formatPiasters(vfRule.monthlySendPiasters)}</strong>
                  </span>
                )}
                {vfRule.maxWalletBalancePiasters !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      أقصى رصيد: <strong className="font-mono-num text-slate-900">{formatPiasters(vfRule.maxWalletBalancePiasters)}</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="px-4 py-3.5 text-xs flex items-start gap-3">
            <ChannelBrandIcon channel="instapay" variant="logo" size="md" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">حدود {ipRule.label} المعتمدة</span>
                <span className="text-teal-700 font-medium">{ipRule.note}</span>
              </div>
              <div className="text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-relaxed">
                <span className="font-medium text-slate-700">الإرسال:</span>
                {ipRule.maxSendPerTxPiasters !== null && (
                  <>
                    <span>
                      للعملية: <strong className="font-mono-num text-slate-900">{formatPiasters(ipRule.maxSendPerTxPiasters)}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {ipRule.dailySendPiasters !== null && (
                  <>
                    <span>
                      يومي: <strong className="font-mono-num text-slate-900">{formatPiasters(ipRule.dailySendPiasters)}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {ipRule.monthlySendPiasters !== null && (
                  <span>
                    شهري: <strong className="font-mono-num text-slate-900">{formatPiasters(ipRule.monthlySendPiasters)}</strong>
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span>
                  الاستقبال: <strong className="text-teal-700">مفتوح</strong>
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="px-4 py-2 border-t border-slate-100 text-[11px] text-slate-500">
          تُحتسب الإحصائيات من العمليات المعتمدة غير المعكوسة حتى تاريخ{' '}
          <span className="font-mono-num text-slate-700">{activeReport.targetDate}</span> (الشهر{' '}
          <span className="font-mono-num text-slate-700">{activeReport.targetMonth}</span>). اضغط على أي محفظة لتصفية سجل حركاتها بالأسفل.
        </div>
      </div>

      {/* Per-Wallet Limit Cards */}
      <section className="space-y-3" aria-label={`محافظ ${directionTitle}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            {directionTitle} حسب رقم المحفظة
            <span className="text-xs font-normal text-slate-500 mr-2 font-mono-num">
              ({filteredWallets.length})
            </span>
          </h3>
          {selectedWallet && (
            <button
              type="button"
              onClick={() => setSelectedWalletKey(null)}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
            >
              عرض جميع المحافظ
            </button>
          )}
        </div>

        {filteredWallets.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
            <div className="flex items-center justify-center gap-2.5 mb-1" aria-hidden="true">
              {channelFilter !== 'instapay' && <ChannelBrandIcon channel="vodafone_cash" size="md" framed />}
              {channelFilter !== 'vodafone_cash' && <ChannelBrandIcon channel="instapay" size="md" framed />}
            </div>
            <div className="text-sm font-semibold text-slate-800">
              {normalizedQuery
                ? 'لا توجد محافظ مطابقة لنتيجة البحث'
                : `لا توجد أرقام محافظ مرتبطة في ${directionTitle} بعد`}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              عند تسجيل أو تعديل أي عملية {isSend ? 'صادر' : 'وارد'} عبر فودافون كاش أو إنستاباي، أدخل رقم المحفظة في الحقل المخصص (أو أضفه من قائمة العمليات غير المرتبطة بالأسفل) لتظهر حدودها اليومية والشهرية والمتبقي فوراً.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredWallets.map((w) => renderWalletCard(w))}
          </div>
        )}
      </section>

      {/* Who Sent / Received & Running Remaining Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden" aria-label="سجل الحركات والمتبقي">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {isSend ? 'من أرسل وما المتبقي — تفاصيل الصادر' : 'من أرسل وما المتبقي — تفاصيل الوارد'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {selectedWallet ? (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <ChannelBrandIcon channel={selectedWallet.channel} size="xs" />
                  <span>المحفظة المحددة:</span>
                  <span dir="ltr" className="font-mono-num font-semibold text-slate-700">
                    {selectedWallet.walletNumberDisplay}
                  </span>
                  <span>· {selectedWallet.rule.shortLabel}</span>
                </span>
              ) : (
                `جميع محافظ فودافون كاش وإنستاباي (${visibleEntries.length} عملية)`
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setPeriodFilter('day')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  periodFilter === 'day' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isToday ? 'اليوم فقط' : activeReport.targetDate}
              </button>
              <button
                type="button"
                onClick={() => setPeriodFilter('month')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  periodFilter === 'month' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                كل الشهر
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setLedgerTab('entries')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  ledgerTab === 'entries' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                سجل الحركات والمتبقي
              </button>
              <button
                type="button"
                onClick={() => setLedgerTab('people')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  ledgerTab === 'people' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ملخص حسب الشخص
              </button>
            </div>
          </div>
        </div>

        {ledgerTab === 'entries' ? (
          visibleEntries.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs sm:text-sm text-slate-500">
              لا توجد عمليات معتمدة مرتبطة برقم محفظة خلال هذه الفترة.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-right font-medium px-3 py-3">التاريخ والوقت</th>
                      <th className="text-right font-medium px-3 py-3">{isSend ? 'المستلم' : 'من أرسل'}</th>
                      {isSend && <th className="text-right font-medium px-3 py-3">من أرسل (المسجل)</th>}
                      <th className="text-right font-medium px-3 py-3">رقم المحفظة</th>
                      <th className="text-right font-medium px-3 py-3">الوسيلة</th>
                      <th className="text-right font-medium px-3 py-3">المبلغ</th>
                      <th className="text-right font-medium px-3 py-3">المتبقي اليوم</th>
                      <th className="text-right font-medium px-3 py-3">المتبقي الشهري</th>
                      <th className="text-right font-medium px-3 py-3">رقم العملية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleEntries.map((e) => (
                      <tr
                        key={`${e.direction}-${e.id}`}
                        onClick={() => handleOpenTransaction(e.direction, e.id)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{e.txDateCairo}</td>
                        <td className="px-3 py-3 text-slate-900">
                          <div className="font-medium">{e.counterpartyName || 'غير محدد'}</div>
                          {e.counterpartyPhone && (
                            <div dir="ltr" className="text-xs text-slate-500 font-mono-num inline-block">
                              {e.counterpartyPhone}
                            </div>
                          )}
                        </td>
                        {isSend && <td className="px-3 py-3 text-xs text-slate-700">{e.operatorUsername}</td>}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div dir="ltr" className="font-mono-num text-xs font-semibold text-slate-800 inline-block">
                            {e.walletNumberDisplay}
                          </div>
                          {e.walletNumberSource === 'wallet' && (
                            <div className="text-[11px] text-slate-400">من المحفظة</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <ChannelBrandIcon channel={e.channel} size="xs" />
                            <span>{CHANNEL_LIMIT_RULES[e.channel].shortLabel}</span>
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className={`font-mono-num font-bold ${isSend ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {formatPiasters(e.amountPiasters)}
                          </div>
                          {e.exceedsMaxPerTx && (
                            <div className="text-[11px] text-amber-700">تجاوز حد العملية</div>
                          )}
                          {e.belowMinPerTx && (
                            <div className="text-[11px] text-amber-700">أقل من الحد الأدنى</div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3 font-mono-num font-semibold whitespace-nowrap ${
                            e.dailyRemainingAfterPiasters === null
                              ? 'text-teal-700'
                              : e.dailyRemainingAfterPiasters < 0
                              ? 'text-rose-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {e.dailyRemainingAfterPiasters === null ? 'مفتوح' : formatPiasters(e.dailyRemainingAfterPiasters)}
                        </td>
                        <td
                          className={`px-3 py-3 font-mono-num font-semibold whitespace-nowrap ${
                            e.monthlyRemainingAfterPiasters === null
                              ? 'text-teal-700'
                              : e.monthlyRemainingAfterPiasters < 0
                              ? 'text-rose-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {e.monthlyRemainingAfterPiasters === null ? 'مفتوح' : formatPiasters(e.monthlyRemainingAfterPiasters)}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="font-mono-num text-xs font-semibold text-slate-800">{e.txCode}</div>
                          {!isSend && <div className="text-[11px] text-slate-400">{e.operatorUsername}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked List */}
              <div className="md:hidden divide-y divide-slate-100">
                {visibleEntries.map((e) => (
                  <button
                    key={`${e.direction}-${e.id}`}
                    type="button"
                    onClick={() => handleOpenTransaction(e.direction, e.id)}
                    className="w-full text-right p-4 space-y-2 hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{e.counterpartyName || 'غير محدد'}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                          {e.txCode} · {e.txDateCairo}
                        </div>
                      </div>
                      <div className={`font-mono-num text-sm font-bold shrink-0 ${isSend ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {formatPiasters(e.amountPiasters)}
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="inline-flex items-center gap-1">
                        <ChannelBrandIcon channel={e.channel} size="xs" />
                        <span>{CHANNEL_LIMIT_RULES[e.channel].shortLabel}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-num">
                        {e.walletNumberDisplay}
                      </span>
                      {isSend && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>بواسطة {e.operatorUsername}</span>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100 text-xs">
                      <div>
                        <span className="text-slate-500 block text-[11px]">المتبقي اليوم بعد العملية</span>
                        <span
                          className={`font-mono-num font-bold ${
                            e.dailyRemainingAfterPiasters === null
                              ? 'text-teal-700'
                              : e.dailyRemainingAfterPiasters < 0
                              ? 'text-rose-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {e.dailyRemainingAfterPiasters === null ? 'مفتوح' : formatPiasters(e.dailyRemainingAfterPiasters)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">المتبقي الشهري بعد العملية</span>
                        <span
                          className={`font-mono-num font-bold ${
                            e.monthlyRemainingAfterPiasters === null
                              ? 'text-teal-700'
                              : e.monthlyRemainingAfterPiasters < 0
                              ? 'text-rose-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {e.monthlyRemainingAfterPiasters === null ? 'مفتوح' : formatPiasters(e.monthlyRemainingAfterPiasters)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )
        ) : visiblePeople.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs sm:text-sm text-slate-500">
            لا توجد بيانات أشخاص مطابقة خلال هذه الفترة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-right font-medium px-3 py-3">{isSend ? 'المستلم' : 'من أرسل'}</th>
                  <th className="text-right font-medium px-3 py-3">عدد العمليات</th>
                  <th className="text-right font-medium px-3 py-3">
                    {periodFilter === 'day' ? 'إجمالي اليوم' : 'إجمالي الشهر'}
                  </th>
                  <th className="text-right font-medium px-3 py-3">المحافظ المستخدمة</th>
                  <th className="text-right font-medium px-3 py-3">آخر متبقي يومي (المحفظة)</th>
                  <th className="text-right font-medium px-3 py-3">آخر متبقي شهري (المحفظة)</th>
                  <th className="text-right font-medium px-3 py-3">آخر حركة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visiblePeople.map((p) => (
                  <tr key={p.key} className="hover:bg-slate-50">
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      {p.phone && (
                        <div dir="ltr" className="text-xs text-slate-500 font-mono-num inline-block">
                          {p.phone}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-slate-700">{p.count}</td>
                    <td className={`px-3 py-3 font-mono-num font-bold whitespace-nowrap ${isSend ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {formatPiasters(p.totalPiasters)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700">
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono-num" dir="ltr">
                        {p.walletNumbers.join(', ')}
                      </div>
                    </td>
                    <td
                      className={`px-3 py-3 font-mono-num font-semibold whitespace-nowrap ${
                        p.latestDailyRemaining === null
                          ? 'text-teal-700'
                          : p.latestDailyRemaining < 0
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {p.latestDailyRemaining === null ? 'مفتوح' : formatPiasters(p.latestDailyRemaining)}
                    </td>
                    <td
                      className={`px-3 py-3 font-mono-num font-semibold whitespace-nowrap ${
                        p.latestMonthlyRemaining === null
                          ? 'text-teal-700'
                          : p.latestMonthlyRemaining < 0
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {p.latestMonthlyRemaining === null ? 'مفتوح' : formatPiasters(p.latestMonthlyRemaining)}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                      {p.latestDateCairo}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Unassigned Existing Transactions Quick-Tag Helper */}
      {activeReport.unassigned.length > 0 && (
        <section className="bg-white border border-amber-200 rounded-xl overflow-hidden" aria-label="عمليات بدون رقم محفظة">
          <button
            type="button"
            onClick={() => setUnassignedExpanded((v) => !v)}
            className="w-full px-4 sm:px-5 py-3.5 bg-amber-50/60 hover:bg-amber-50 flex flex-wrap items-center justify-between gap-3 text-right cursor-pointer transition-colors"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  عمليات {isSend ? 'صادر' : 'وارد'} بدون رقم محفظة ({activeReport.unassigned.length})
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  هذه العمليات عبر فودافون كاش أو إنستاباي غير مُدرجة في إحصائيات الحدود أعلاه بعد — أضف رقم المحفظة لاحتسابها فوراً.
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold text-amber-900 flex items-center gap-1 shrink-0">
              <span>{unassignedExpanded ? 'إخفاء القائمة' : 'عرض وربط العمليات'}</span>
              {unassignedExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>

          {unassignedExpanded && (
            <div className="divide-y divide-slate-100">
              {assignError && (
                <div className="px-4 py-2.5 bg-rose-50 text-rose-700 text-xs border-b border-rose-200">
                  {assignError}
                </div>
              )}

              {knownVodafoneSuggestions.length > 0 && (
                <datalist id="limits-quick-vf-suggestions">
                  {knownVodafoneSuggestions.map((s) => (
                    <option key={s.normalized} value={s.number}>
                      {s.label}
                    </option>
                  ))}
                </datalist>
              )}
              {knownInstapaySuggestions.length > 0 && (
                <datalist id="limits-quick-ip-suggestions">
                  {knownInstapaySuggestions.map((s) => (
                    <option key={s.normalized} value={s.number}>
                      {s.label}
                    </option>
                  ))}
                </datalist>
              )}

              {activeReport.unassigned.map((item) => {
                const rowKey = `${item.direction}-${item.id}`;
                const editable = canEditUnassigned(item);
                const isSaving = savingKey === rowKey;
                const listId =
                  item.channel === 'vodafone_cash'
                    ? 'limits-quick-vf-suggestions'
                    : 'limits-quick-ip-suggestions';

                return (
                  <div
                    key={rowKey}
                    className="px-4 sm:px-5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                        <button
                          type="button"
                          onClick={() => handleOpenTransaction(item.direction, item.id)}
                          className="font-mono-num font-bold text-slate-900 hover:underline cursor-pointer"
                        >
                          {item.txCode}
                        </button>
                        <span className="font-medium text-slate-800">{item.counterpartyName || 'غير محدد'}</span>
                        <span className={`font-mono-num font-bold ${isSend ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {formatPiasters(item.amountPiasters)}
                        </span>
                        {item.status === 'pending' && (
                          <span className="text-[11px] text-amber-700 font-medium">· معلقة</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                        <span className="inline-flex items-center gap-1">
                          <ChannelBrandIcon channel={item.channel} size="xs" />
                          <span>
                            {CHANNEL_LIMIT_RULES[item.channel].shortLabel}
                            {item.channel === 'instapay' && item.direction === 'receive' ? ' · استقبال مفتوح' : ''}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.walletName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{item.txDateCairo}</span>
                      </div>
                    </div>

                    {editable ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="text"
                          maxLength={64}
                          dir="ltr"
                          list={listId}
                          value={draftNumbers[rowKey] ?? ''}
                          onChange={(e) =>
                            setDraftNumbers((prev) => ({
                              ...prev,
                              [rowKey]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveUnassigned(item);
                            }
                          }}
                          placeholder={item.channel === 'vodafone_cash' ? '01012345678' : 'name@instapay أو 010...'}
                          aria-label={`رقم المحفظة للعملية ${item.txCode}`}
                          className="w-full sm:w-52 px-3 py-1.5 text-xs font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 min-h-[36px]"
                        />
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveUnassigned(item)}
                          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap cursor-pointer min-h-[36px]"
                        >
                          {isSaving ? 'جارٍ الحفظ...' : 'حفظ'}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 shrink-0">يتطلب صلاحية التعديل</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Detail Modals opened from ledger rows */}
      {openedIncoming && (
        <IncomingDetailModal
          tx={openedIncoming}
          allIncoming={incoming}
          wallets={wallets}
          user={user}
          onClose={() => setOpenedIncoming(null)}
          onUpdated={onRefresh}
        />
      )}

      {openedOutgoing && (
        <OutgoingDetailModal
          tx={openedOutgoing}
          allOutgoing={outgoing}
          wallets={wallets}
          user={user}
          onClose={() => setOpenedOutgoing(null)}
          onUpdated={onRefresh}
        />
      )}
    </div>
  );
};
