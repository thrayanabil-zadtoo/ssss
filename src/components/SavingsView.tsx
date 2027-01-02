import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  Pencil,
  PiggyBank,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import {
  formatPercentFromThousandths,
  formatPiasters,
  getCairoNow,
  parseEgpToPiasters,
  parsePercentToThousandths,
} from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import { PaginationBar, usePagination } from './Pagination.tsx';
import {
  SAVINGS_AUTO_MODE_LABELS,
  SAVINGS_AUTO_SCHEDULE_LABELS,
  SAVINGS_CATEGORY_LABELS,
  SAVINGS_SOURCE_LABELS,
  type AuthUser,
  type DashboardSummary,
  type SavingsAutoMode,
  type SavingsAutoSchedule,
  type SavingsBox,
  type SavingsBoxCategory,
  type SavingsMovement,
  type SavingsMovementKind,
  type SavingsMovementType,
  type SavingsSourceType,
  type WalletRecord,
} from '../shared/types.ts';

interface SavingsViewProps {
  user: AuthUser;
  boxes: SavingsBox[];
  movements: SavingsMovement[];
  wallets: WalletRecord[];
  summary: DashboardSummary;
  canViewProfitTotals: boolean;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

const MOVEMENT_KIND_LABELS: Record<SavingsMovementKind, string> = {
  normal: 'يدوي',
  auto_deposit: 'تلقائي',
  retroactive: 'أثر رجعي',
  reversal: 'عكسي',
};

function piastersToInput(piasters: number): string {
  if (!piasters) return '';
  return piasters % 100 === 0 ? String(piasters / 100) : (piasters / 100).toFixed(2);
}

function percentThousandthsToInput(thousandths: number): string {
  if (!thousandths) return '';
  const whole = Math.floor(thousandths / 1000);
  const rem = thousandths % 1000;
  if (rem === 0) return String(whole);
  return `${whole}.${String(rem).padStart(3, '0').replace(/0+$/, '')}`;
}

function daysBetweenDates(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = toYmd.slice(0, 10).split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  return Math.round((end - start) / 86400000);
}

function addMonthsLabel(monthsAhead: number): string {
  const now = new Date();
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsAhead, 1));
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function resolveAutoMode(box: SavingsBox): SavingsAutoMode {
  if (box.autoMode) return box.autoMode;
  return box.autoPercentThousandths > 0 ? 'percent' : 'none';
}

function resolveAutoSchedule(box: SavingsBox): SavingsAutoSchedule {
  return box.autoSchedule || 'per_deposit';
}

function isBoxAutoEnabled(box: SavingsBox): boolean {
  const mode = resolveAutoMode(box);
  if (mode === 'none') return false;
  return box.autoEnabled !== undefined ? box.autoEnabled : true;
}

function getCashBoxLabel(boxName: string): string {
  const clean = boxName.trim();
  const stripped = clean.replace(/^(توفير|أرباح|ارباح)\s+/, '').trim();
  return stripped ? `توفير نقدي ${stripped}` : `توفير نقدي ${clean}`;
}

export const SavingsView: React.FC<SavingsViewProps> = ({
  user,
  boxes,
  movements,
  wallets,
  summary,
  canViewProfitTotals,
  onRefresh,
  onPrintReport,
}) => {
  const [showArchived, setShowArchived] = useState(false);
  const [filterBoxId, setFilterBoxId] = useState('all');
  const [filterType, setFilterType] = useState<'all' | SavingsMovementType>('all');
  const [filterSource, setFilterSource] = useState<'all' | SavingsSourceType>('all');
  const [filterDeduct, setFilterDeduct] = useState<'all' | 'deducted' | 'not_deducted'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyLockId, setBusyLockId] = useState<number | null>(null);
  const [busyReclassifyId, setBusyReclassifyId] = useState<number | null>(null);
  const [busySync, setBusySync] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [expandedEndedBoxIds, setExpandedEndedBoxIds] = useState<Record<number, boolean>>({});
  const [showEndedArchive, setShowEndedArchive] = useState(false);
  const [endedStatusFilter, setEndedStatusFilter] = useState<'all' | 'completed' | 'incomplete' | 'no_plan'>('all');

  const [boxModal, setBoxModal] = useState<{ mode: 'create' | 'edit'; box?: SavingsBox } | null>(null);
  const [movementModal, setMovementModal] = useState<{
    mode: 'create' | 'edit';
    defaultBoxId?: number;
    defaultType?: SavingsMovementType;
    defaultSourceType?: SavingsSourceType;
    defaultDeductFromProfit?: boolean;
    defaultAmountPiasters?: number;
    defaultNotes?: string;
    movement?: SavingsMovement;
  } | null>(null);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [cashModal, setCashModal] = useState<{
    defaultBoxId?: number;
    defaultType?: SavingsMovementType;
  } | null>(null);
  const [deletingBox, setDeletingBox] = useState<SavingsBox | null>(null);
  const [deletingMovement, setDeletingMovement] = useState<SavingsMovement | null>(null);

  const canManageSavings =
    user.isSuperAdmin ||
    Boolean(user.isBranchOwner) ||
    userHasPermission(user, 'op.profit.collect') ||
    userHasPermission(user, 'fin.tx.correct') ||
    userHasPermission(user, 'fin.wallets.manage');

  const todayCairo = getCairoNow().cairoDate;
  const currentMonthKey = todayCairo.slice(0, 7);

  const boxStatsMap = useMemo(() => {
    const map = new Map<
      number,
      {
        balance: number;
        appBalance: number;
        cashBalance: number;
        totalDeposits: number;
        totalWithdrawals: number;
        monthDeposits: number;
        monthAppDeposits: number;
        monthWithdrawals: number;
        profitDeposits: number;
        autoAllocatedFromProfit: number;
        deductedFromProfitNet: number;
        movementCount: number;
        cashMovementCount: number;
        distinctDepositMonths: number;
        avgMonthlyDeposit: number;
      }
    >();

    const depositMonthsMap = new Map<number, Set<string>>();

    for (const b of boxes) {
      map.set(b.id, {
        balance: 0,
        appBalance: 0,
        cashBalance: 0,
        totalDeposits: 0,
        totalWithdrawals: 0,
        monthDeposits: 0,
        monthAppDeposits: 0,
        monthWithdrawals: 0,
        profitDeposits: 0,
        autoAllocatedFromProfit: 0,
        deductedFromProfitNet: 0,
        movementCount: 0,
        cashMovementCount: 0,
        distinctDepositMonths: 0,
        avgMonthlyDeposit: 0,
      });
      depositMonthsMap.set(b.id, new Set());
    }

    for (const m of movements) {
      let entry = map.get(m.boxId);
      if (!entry) {
        entry = {
          balance: 0,
          appBalance: 0,
          cashBalance: 0,
          totalDeposits: 0,
          totalWithdrawals: 0,
          monthDeposits: 0,
          monthAppDeposits: 0,
          monthWithdrawals: 0,
          profitDeposits: 0,
          autoAllocatedFromProfit: 0,
          deductedFromProfitNet: 0,
          movementCount: 0,
          cashMovementCount: 0,
          distinctDepositMonths: 0,
          avgMonthlyDeposit: 0,
        };
        map.set(m.boxId, entry);
        depositMonthsMap.set(m.boxId, new Set());
      }
      entry.movementCount += 1;
      const monthKey = (m.movementDateCairo || '').slice(0, 7);
      const signed = m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters;
      const isCashBucket = m.sourceType === 'cash' && !m.deductFromProfit;
      entry.balance += signed;
      if (isCashBucket) {
        entry.cashBalance += signed;
        entry.cashMovementCount += 1;
      } else {
        entry.appBalance += signed;
      }
      if (m.deductFromProfit) {
        entry.deductedFromProfitNet += signed;
        if (m.entryKind === 'auto_deposit' || m.entryKind === 'retroactive' || m.entryKind === 'reversal') {
          entry.autoAllocatedFromProfit += signed;
        }
      }
      if (m.type === 'deposit') {
        entry.totalDeposits += m.amountPiasters;
        if (monthKey === currentMonthKey) {
          entry.monthDeposits += m.amountPiasters;
          if (!isCashBucket) entry.monthAppDeposits += m.amountPiasters;
        }
        if (m.sourceType === 'profit') entry.profitDeposits += m.amountPiasters;
        if (monthKey) depositMonthsMap.get(m.boxId)?.add(monthKey);
      } else {
        entry.totalWithdrawals += m.amountPiasters;
        if (monthKey === currentMonthKey) entry.monthWithdrawals += m.amountPiasters;
      }
    }

    for (const [boxId, entry] of map.entries()) {
      const monthCount = depositMonthsMap.get(boxId)?.size || 0;
      entry.distinctDepositMonths = monthCount;
      entry.avgMonthlyDeposit = monthCount > 0 ? Math.round(entry.totalDeposits / monthCount) : 0;
    }

    return map;
  }, [boxes, movements, currentMonthKey]);

  // Dynamic monthly rollover classification for ended months (monthKey < currentMonthKey).
  // Strictly derived from existing movements so totals are NEVER double-counted and always stay
  // inside each box's overall balance & total target progress.
  const endedMonthlyRollovers = useMemo(() => {
    const boxMap = new Map<number, SavingsBox>();
    for (const b of boxes) boxMap.set(b.id, b);

    const bucket = new Map<
      string,
      {
        boxId: number;
        boxName: string;
        monthKey: string;
        deposits: number;
        withdrawals: number;
        appDeposits: number;
        cashDeposits: number;
        movementCount: number;
        monthlyPlanPiasters: number;
        targetAmountPiasters: number;
        status: 'completed' | 'incomplete' | 'no_plan';
        planPercent: number;
        shortfallPiasters: number;
        netSaved: number;
        shareOfTargetPercent: number | null;
      }
    >();

    for (const m of movements) {
      const mk = (m.movementDateCairo || '').slice(0, 7);
      if (!mk || mk.length !== 7 || mk >= currentMonthKey) continue;
      const key = `${m.boxId}__${mk}`;
      let row = bucket.get(key);
      if (!row) {
        const box = boxMap.get(m.boxId);
        row = {
          boxId: m.boxId,
          boxName: box?.name || m.boxName,
          monthKey: mk,
          deposits: 0,
          withdrawals: 0,
          appDeposits: 0,
          cashDeposits: 0,
          movementCount: 0,
          monthlyPlanPiasters: box?.monthlyPlanPiasters || 0,
          targetAmountPiasters: box?.targetAmountPiasters || 0,
          status: 'no_plan',
          planPercent: 0,
          shortfallPiasters: 0,
          netSaved: 0,
          shareOfTargetPercent: null,
        };
        bucket.set(key, row);
      }
      row.movementCount += 1;
      if (m.type === 'deposit') {
        row.deposits += m.amountPiasters;
        if (m.sourceType === 'cash' && !m.deductFromProfit) {
          row.cashDeposits += m.amountPiasters;
        } else {
          row.appDeposits += m.amountPiasters;
        }
      } else {
        row.withdrawals += m.amountPiasters;
      }
    }

    const list = Array.from(bucket.values()).map((row) => {
      row.netSaved = row.deposits - row.withdrawals;
      if (row.monthlyPlanPiasters > 0) {
        row.planPercent = Math.round((row.deposits / row.monthlyPlanPiasters) * 100);
        if (row.deposits >= row.monthlyPlanPiasters) {
          row.status = 'completed';
          row.shortfallPiasters = 0;
        } else {
          row.status = 'incomplete';
          row.shortfallPiasters = row.monthlyPlanPiasters - row.deposits;
        }
      } else {
        row.status = 'no_plan';
        row.planPercent = 0;
        row.shortfallPiasters = 0;
      }
      row.shareOfTargetPercent =
        row.targetAmountPiasters > 0
          ? Math.min(100, Math.max(0, Math.round((Math.max(row.netSaved, 0) / row.targetAmountPiasters) * 100)))
          : null;
      return row;
    });

    list.sort((a, b) => (b.monthKey !== a.monthKey ? b.monthKey.localeCompare(a.monthKey) : a.boxName.localeCompare(b.boxName, 'ar')));
    return list;
  }, [boxes, movements, currentMonthKey]);

  const endedByBoxMap = useMemo(() => {
    const m = new Map<number, typeof endedMonthlyRollovers>();
    for (const r of endedMonthlyRollovers) {
      const arr = m.get(r.boxId) || [];
      arr.push(r);
      m.set(r.boxId, arr);
    }
    return m;
  }, [endedMonthlyRollovers]);

  const filteredEndedRollovers = useMemo(() => {
    return endedMonthlyRollovers.filter((r) => {
      if (filterBoxId !== 'all' && String(r.boxId) !== filterBoxId) return false;
      if (endedStatusFilter !== 'all' && r.status !== endedStatusFilter) return false;
      return true;
    });
  }, [endedMonthlyRollovers, filterBoxId, endedStatusFilter]);

  const endedArchiveTotals = useMemo(() => {
    let totalNet = 0;
    let totalDeposits = 0;
    let completedCount = 0;
    let incompleteCount = 0;
    for (const r of endedMonthlyRollovers) {
      totalNet += r.netSaved;
      totalDeposits += r.deposits;
      if (r.status === 'completed') completedCount += 1;
      else if (r.status === 'incomplete') incompleteCount += 1;
    }
    return {
      totalNet,
      totalDeposits,
      completedCount,
      incompleteCount,
      count: endedMonthlyRollovers.length,
    };
  }, [endedMonthlyRollovers]);

  const activeBoxes = useMemo(() => boxes.filter((b) => b.isActive), [boxes]);
  const archivedCount = useMemo(() => boxes.filter((b) => !b.isActive).length, [boxes]);
  const visibleBoxes = useMemo(
    () => (showArchived ? boxes : activeBoxes),
    [showArchived, boxes, activeBoxes]
  );

  const hasScheduledBoxes = useMemo(
    () =>
      activeBoxes.some((b) => {
        const mode = resolveAutoMode(b);
        const sched = resolveAutoSchedule(b);
        return mode !== 'none' && isBoxAutoEnabled(b) && (sched === 'daily' || sched === 'weekly');
      }),
    [activeBoxes]
  );

  const cashDisplayBoxes = useMemo(
    () =>
      boxes.filter((b) => {
        if (b.isActive) return true;
        const st = boxStatsMap.get(b.id);
        return Boolean(st && (st.cashBalance !== 0 || st.cashMovementCount > 0));
      }),
    [boxes, boxStatsMap]
  );

  const totals = useMemo(() => {
    let totalBalance = 0;
    let totalAppBalance = 0;
    let totalCashBalance = 0;
    let totalMonthDeposits = 0;
    let totalMonthAppDeposits = 0;
    let totalMonthlyPlan = 0;
    let totalTargets = 0;
    let totalProgressTowardsTargets = 0;
    let totalDeductedFromMovements = 0;

    for (const b of boxes) {
      const st = boxStatsMap.get(b.id);
      const bal = st?.balance || 0;
      const appBal = st?.appBalance || 0;
      totalBalance += bal;
      totalAppBalance += appBal;
      totalCashBalance += st?.cashBalance || 0;
      totalDeductedFromMovements += st?.deductedFromProfitNet || 0;
      if (b.isActive) {
        totalMonthDeposits += st?.monthDeposits || 0;
        totalMonthAppDeposits += st?.monthAppDeposits || 0;
        totalMonthlyPlan += b.monthlyPlanPiasters || 0;
        if (b.targetAmountPiasters > 0) {
          totalTargets += b.targetAmountPiasters;
          totalProgressTowardsTargets += Math.min(Math.max(appBal, 0), b.targetAmountPiasters);
        }
      }
    }

    const overallTargetPercent =
      totalTargets > 0 ? Math.min(100, Math.round((totalProgressTowardsTargets / totalTargets) * 100)) : 0;
    const monthlyPlanPercent =
      totalMonthlyPlan > 0 ? Math.min(100, Math.round((totalMonthAppDeposits / totalMonthlyPlan) * 100)) : 0;

    return {
      totalBalance,
      totalAppBalance,
      totalCashBalance,
      totalMonthDeposits,
      totalMonthAppDeposits,
      totalMonthlyPlan,
      monthlyPlanPercent,
      totalTargets,
      overallTargetPercent,
      totalDeductedFromMovements,
    };
  }, [boxes, boxStatsMap]);

  const totalDeductedDisplayed = canViewProfitTotals
    ? Number(summary.totalSavingsDeductedFromProfitPiasters ?? totals.totalDeductedFromMovements)
    : totals.totalDeductedFromMovements;

  const originalProfitAfterBankFeesPiasters = useMemo(
    () =>
      Math.max(
        0,
        summary.grossProfitDuePiasters -
          summary.totalIncomingBankFeesPiasters -
          summary.totalOutgoingBankFeesFromProfitPiasters
      ),
    [
      summary.grossProfitDuePiasters,
      summary.totalIncomingBankFeesPiasters,
      summary.totalOutgoingBankFeesFromProfitPiasters,
    ]
  );

  const filteredMovements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return movements.filter((m) => {
      if (filterBoxId !== 'all' && String(m.boxId) !== filterBoxId) return false;
      if (filterType !== 'all' && m.type !== filterType) return false;
      if (filterSource !== 'all' && m.sourceType !== filterSource) return false;
      if (filterDeduct === 'deducted' && !m.deductFromProfit) return false;
      if (filterDeduct === 'not_deducted' && m.deductFromProfit) return false;
      if (q) {
        const hay = `${m.movementCode} ${m.boxName} ${m.walletName} ${m.notes} ${m.createdByUsername}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [movements, filterBoxId, filterType, filterSource, filterDeduct, searchQuery]);

  const movementsPaging = usePagination(filteredMovements, 25);

  const handleToggleLock = async (box: SavingsBox) => {
    setActionError(null);
    setActionSuccess(null);
    setBusyLockId(box.id);
    try {
      await api.updateSavingsBox(box.id, { isLocked: !box.isLocked });
      onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'تعذر تحديث حالة قفل الصندوق.');
    } finally {
      setBusyLockId(null);
    }
  };

  const handleSyncScheduled = async () => {
    setActionError(null);
    setActionSuccess(null);
    setBusySync(true);
    try {
      const res = await api.syncScheduledSavings();
      if (res.createdCount > 0) {
        setActionSuccess(
          `تمت مزامنة الاستقطاع التلقائي: أُضيفت ${res.createdCount} حركة بإجمالي ${formatPiasters(res.totalAddedPiasters)}.`
        );
      } else {
        setActionSuccess('لا توجد استقطاعات يومية أو أسبوعية مستحقة جديدة حالياً.');
      }
      onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'تعذر مزامنة الاستقطاعات اليومية والأسبوعية.');
    } finally {
      setBusySync(false);
    }
  };

  const handleReclassifyMovement = async (m: SavingsMovement, toCash: boolean) => {
    setActionError(null);
    setActionSuccess(null);
    setBusyReclassifyId(m.id);
    try {
      await api.updateSavingsMovement(m.id, {
        boxId: m.boxId,
        type: m.type,
        sourceType: toCash ? 'cash' : 'profit',
        walletId: null,
        amountPiasters: m.amountPiasters,
        movementDateCairo: m.movementDateCairo,
        notes: m.notes || '',
        deductFromProfit: !toCash,
      });
      setActionSuccess(
        toCash
          ? `تم تصنيف الحركة ${m.movementCode} (${formatPiasters(m.amountPiasters)}) ضمن «توفير نقدي».`
          : `تم تصنيف الحركة ${m.movementCode} (${formatPiasters(m.amountPiasters)}) ضمن «توفير من البرنامج».`
      );
      onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'تعذر تغيير تصنيف الحركة.');
    } finally {
      setBusyReclassifyId(null);
    }
  };

  const exportHeaders = [
    'رقم الحركة',
    'التاريخ',
    'الصندوق',
    'النوع',
    'طريقة التسجيل',
    'خصم من الربح',
    'المصدر',
    'المحفظة',
    'المبلغ (ج.م)',
    'الملاحظات',
    'بواسطة',
  ];
  const buildExportRows = () =>
    filteredMovements.map((m) => [
      m.movementCode,
      m.movementDateCairo,
      m.boxName,
      m.type === 'deposit' ? 'إيداع' : 'سحب',
      MOVEMENT_KIND_LABELS[m.entryKind || 'normal'],
      m.deductFromProfit ? 'نعم' : 'لا',
      SAVINGS_SOURCE_LABELS[m.sourceType],
      m.walletName || '—',
      formatPiasters(m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters, false),
      m.notes || '—',
      m.createdByUsername,
    ]);

  return (
    <div className="space-y-5">
      {actionError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 flex items-center justify-between gap-3">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="p-1 hover:bg-rose-100 rounded cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="p-1 hover:bg-emerald-100 rounded cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">إجمالي توفير البرنامج</span>
            <PiggyBank className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold font-mono-num text-emerald-700 mt-2 privacy-mask">
            {formatPiasters(totals.totalAppBalance)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            منفصل بالكامل عن التوفير النقدي
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            موزّع على <strong className="font-mono-num text-slate-700">{activeBoxes.length}</strong> صناديق نشطة
            {archivedCount > 0 ? ` · ${archivedCount} مؤرشف` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">مودَع البرنامج هذا الشهر</span>
            <TrendingUp className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-bold font-mono-num text-indigo-700 mt-2 privacy-mask">
            {formatPiasters(totals.totalMonthAppDeposits)}
          </div>
          {totals.totalMonthlyPlan > 0 ? (
            <div className="mt-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>من خطة {formatPiasters(totals.totalMonthlyPlan)}</span>
                <span className="font-mono-num font-semibold text-indigo-700">{totals.monthlyPlanPercent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 rounded-full transition-all"
                  style={{ width: `${totals.monthlyPlanPercent}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 mt-2">شهر {currentMonthKey} (لا يشمل النقدي المنفصل)</div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">المخصوم للتوفير من الأرباح</span>
            <Sparkles className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold font-mono-num text-amber-700 mt-2 privacy-mask">
            {formatPiasters(totalDeductedDisplayed)}
          </div>
          <div className="text-[11px] text-slate-500 mt-2 font-mono-num">
            {canViewProfitTotals
              ? `من الربح بعد عمولات البنك وقبل السحب: ${formatPiasters(originalProfitAfterBankFeesPiasters)}`
              : 'مجموع الحركات المخصومة من الأرباح'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">إجمالي الأهداف</span>
            <Target className="w-4 h-4 text-slate-700" />
          </div>
          <div className="text-2xl font-bold font-mono-num text-slate-900 mt-2 privacy-mask">
            {totals.totalTargets > 0 ? formatPiasters(totals.totalTargets) : '—'}
          </div>
          {totals.totalTargets > 0 ? (
            <div className="mt-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>نسبة الإنجاز الكلية</span>
                <span className="font-mono-num font-semibold text-emerald-700">{totals.overallTargetPercent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all"
                  style={{ width: `${totals.overallTargetPercent}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 mt-2">أضف أهدافاً مالية لمتابعة نسبة الإنجاز</div>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {canManageSavings && (
            <>
              <button
                type="button"
                onClick={() => setBoxModal({ mode: 'create' })}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>صندوق جديد</span>
              </button>
              <button
                type="button"
                disabled={activeBoxes.length === 0}
                onClick={() =>
                  setMovementModal({
                    mode: 'create',
                    defaultBoxId: activeBoxes[0]?.id,
                    defaultType: 'deposit',
                    defaultSourceType: 'profit',
                    defaultDeductFromProfit: true,
                    defaultNotes: 'خصم يدوي من الأرباح لصندوق التوفير',
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>خصم مبلغ من الأرباح</span>
              </button>
              <button
                type="button"
                disabled={activeBoxes.length === 0}
                onClick={() =>
                  setCashModal({
                    defaultBoxId: activeBoxes[0]?.id,
                    defaultType: 'deposit',
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Banknote className="w-3.5 h-3.5" />
                <span>صندوق التوفير النقدي</span>
              </button>
              <button
                type="button"
                disabled={activeBoxes.length === 0}
                onClick={() =>
                  setMovementModal({
                    mode: 'create',
                    defaultBoxId: activeBoxes[0]?.id,
                    defaultType: 'deposit',
                    defaultSourceType: 'profit',
                    defaultDeductFromProfit: false,
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>إيداع / سحب</span>
              </button>
              {activeBoxes.length >= 2 && (
                <button
                  type="button"
                  onClick={() => setShowTransferModal(true)}
                  className="px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>تحويل بين الصناديق</span>
                </button>
              )}
              {hasScheduledBoxes && (
                <button
                  type="button"
                  disabled={busySync}
                  onClick={handleSyncScheduled}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busySync ? 'animate-spin' : ''}`} />
                  <span>مزامنة اليومي / الأسبوعي</span>
                </button>
              )}
            </>
          )}
          {archivedCount > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600 px-2 py-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span>إظهار المؤرشف ({archivedCount})</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportToExcel('صندوق التوفير', 'tahweelat_savings', exportHeaders, buildExportRows())}
            className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onPrintReport({
                title: 'تقرير صندوق التوفير والأهداف',
                subtitle: `إجمالي الصناديق: ${activeBoxes.length} نشط · المخصوم من الأرباح: ${formatPiasters(totalDeductedDisplayed)}`,
                generatedAt: new Date().toLocaleString('ar-EG'),
                summaryPairs: [
                  { label: 'إجمالي توفير البرنامج', value: formatPiasters(totals.totalAppBalance) },
                  { label: 'التوفير النقدي المنفصل', value: formatPiasters(totals.totalCashBalance) },
                  { label: 'مودَع البرنامج هذا الشهر', value: formatPiasters(totals.totalMonthAppDeposits) },
                  { label: 'المخصوم من الأرباح', value: formatPiasters(totalDeductedDisplayed) },
                  { label: 'إجمالي الأهداف', value: totals.totalTargets > 0 ? formatPiasters(totals.totalTargets) : '—' },
                ],
                headers: exportHeaders,
                rows: buildExportRows(),
              })
            }
            className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة / PDF</span>
          </button>
        </div>
      </div>

      {/* Savings Boxes Grid */}
      {visibleBoxes.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
            <PiggyBank className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900">لا توجد صناديق توفير بعد</h3>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            أنشئ صناديق مخصصة مع استقطاع تلقائي من الأرباح (نسبة مئوية أو مبلغ ثابت)، يومياً أو أسبوعياً أو فوراً مع كل
            عملية وارد معتمدة حسب النسبة المحددة لكل صندوق (والباقي لربح الموقع).
          </p>
          {canManageSavings && (
            <button
              type="button"
              onClick={() => setBoxModal({ mode: 'create' })}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء أول صندوق توفير</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleBoxes.map((box) => {
            const st = boxStatsMap.get(box.id) || {
              balance: 0,
              appBalance: 0,
              cashBalance: 0,
              totalDeposits: 0,
              totalWithdrawals: 0,
              monthDeposits: 0,
              monthAppDeposits: 0,
              monthWithdrawals: 0,
              profitDeposits: 0,
              autoAllocatedFromProfit: 0,
              deductedFromProfitNet: 0,
              movementCount: 0,
              cashMovementCount: 0,
              distinctDepositMonths: 0,
              avgMonthlyDeposit: 0,
            };
            const hasTarget = box.targetAmountPiasters > 0;
            const progressPct = hasTarget
              ? Math.min(100, Math.max(0, Math.round((st.appBalance / box.targetAmountPiasters) * 100)))
              : 0;
            const remainingToTarget = hasTarget ? Math.max(0, box.targetAmountPiasters - st.appBalance) : 0;
            const reachedTarget = hasTarget && st.appBalance >= box.targetAmountPiasters;

            const daysLeft = box.targetDate ? daysBetweenDates(todayCairo, box.targetDate) : null;
            const requiredMonthlyPace =
              remainingToTarget > 0 && daysLeft !== null && daysLeft > 0
                ? Math.ceil(remainingToTarget / Math.max(daysLeft / 30, 1))
                : null;
            const estMonthsRemaining =
              remainingToTarget > 0 && st.avgMonthlyDeposit > 0
                ? Math.ceil(remainingToTarget / st.avgMonthlyDeposit)
                : null;
            const monthlyPlanPct =
              box.monthlyPlanPiasters > 0
                ? Math.min(100, Math.round((st.monthAppDeposits / box.monthlyPlanPiasters) * 100))
                : 0;

            const autoMode = resolveAutoMode(box);
            const autoSchedule = resolveAutoSchedule(box);
            const autoEnabled = isBoxAutoEnabled(box);
            const hasPercentRule = autoMode === 'percent' && box.autoPercentThousandths > 0;
            const hasFixedRule = autoMode === 'fixed' && Number(box.autoFixedPiasters || 0) > 0;
            const hasAnyAutoRule = hasPercentRule || hasFixedRule;

            return (
              <div
                key={box.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                  !box.isActive
                    ? 'border-slate-200 opacity-75'
                    : box.isLocked
                    ? 'border-amber-300/80'
                    : reachedTarget
                    ? 'border-emerald-300'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="space-y-3">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-500">
                        {SAVINGS_CATEGORY_LABELS[box.category]}
                        {!box.isActive ? ' · مؤرشف' : ''}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 truncate mt-0.5">{box.name}</h3>
                    </div>
                    {canManageSavings ? (
                      <button
                        type="button"
                        disabled={busyLockId === box.id}
                        onClick={() => handleToggleLock(box)}
                        title={box.isLocked ? 'فك قفل السحب' : 'قفل الصندوق ضد السحب'}
                        aria-label={box.isLocked ? `فك قفل ${box.name}` : `قفل ${box.name}`}
                        className={`px-2 py-1 text-[11px] font-medium rounded-lg border flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                          box.isLocked
                            ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {box.isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        <span>{box.isLocked ? 'مقفل' : 'مفتوح'}</span>
                      </button>
                    ) : box.isLocked ? (
                      <span className="text-[11px] font-medium text-amber-700 flex items-center gap-1 shrink-0">
                        <Lock className="w-3 h-3" />
                        مقفل
                      </span>
                    ) : null}
                  </div>

                  {/* Program Savings Balance (Strictly Separated from Cash Savings) */}
                  <div className="space-y-2">
                    <div className="rounded-lg bg-indigo-50/70 border border-indigo-100 px-3 py-2.5">
                      <div className="text-[11px] font-medium text-indigo-700">توفير من البرنامج</div>
                      <div className="text-2xl font-bold font-mono-num text-indigo-950 mt-0.5">
                        {formatPiasters(st.appBalance)}
                      </div>
                    </div>
                    {st.deductedFromProfitNet !== 0 && (
                      <div className="text-[11px] text-amber-700 font-mono-num">
                        مخصوم من الأرباح: {formatPiasters(st.deductedFromProfitNet)}
                      </div>
                    )}
                  </div>

                  {/* Target Progress */}
                  {hasTarget && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">
                          الهدف:{' '}
                          <strong className="font-mono-num text-slate-900">
                            {formatPiasters(box.targetAmountPiasters)}
                          </strong>
                        </span>
                        <span
                          className={`font-mono-num font-bold ${reachedTarget ? 'text-emerald-700' : 'text-indigo-700'}`}
                        >
                          {progressPct}%
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            reachedTarget ? 'bg-emerald-600' : 'bg-indigo-600'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        {reachedTarget ? (
                          <span className="text-emerald-700 font-semibold">تم الوصول إلى الهدف بنجاح</span>
                        ) : (
                          <span>
                            المتبقي:{' '}
                            <strong className="font-mono-num text-slate-700">
                              {formatPiasters(remainingToTarget)}
                            </strong>
                          </span>
                        )}
                        {estMonthsRemaining !== null && !reachedTarget && (
                          <span className="font-mono-num">
                            متوقع: {estMonthsRemaining} شهر ({addMonthsLabel(estMonthsRemaining)})
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Extra Meta: Target Date, Monthly Plan, Auto Profit Rule */}
                  {(box.targetDate || box.monthlyPlanPiasters > 0 || hasAnyAutoRule) && (
                    <div className="pt-2.5 border-t border-slate-100 space-y-2 text-[11px] text-slate-600">
                      {hasAnyAutoRule && (
                        <div className="p-2.5 rounded-lg bg-amber-50/60 border border-amber-200/70 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-amber-950">
                              استقطاع تلقائي من الربح:{' '}
                              <span className="font-mono-num text-amber-700">
                                {hasPercentRule
                                  ? formatPercentFromThousandths(box.autoPercentThousandths)
                                  : formatPiasters(Number(box.autoFixedPiasters || 0))}
                              </span>
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                autoEnabled ? 'text-emerald-700' : 'text-slate-500'
                              }`}
                            >
                              {autoEnabled ? 'مفعّل' : 'متوقف مؤقتاً'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-amber-900/80">
                            <span>{SAVINGS_AUTO_SCHEDULE_LABELS[autoSchedule]}</span>
                            {box.autoRetroAppliedAtCairo && (
                              <span className="font-mono-num text-[10px]">
                                آخر أثر رجعي: {box.autoRetroAppliedAtCairo.slice(0, 10)}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {box.targetDate && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1 text-slate-500">
                            <Calendar className="w-3.5 h-3.5" />
                            موعد الهدف: <span className="font-mono-num text-slate-700">{box.targetDate}</span>
                          </span>
                          {daysLeft !== null && !reachedTarget && (
                            <span
                              className={`font-mono-num font-medium ${
                                daysLeft < 0 ? 'text-rose-700' : daysLeft <= 30 ? 'text-amber-700' : 'text-slate-700'
                              }`}
                            >
                              {daysLeft < 0
                                ? `تجاوز ${Math.abs(daysLeft)} يوم`
                                : daysLeft === 0
                                ? 'اليوم'
                                : `${daysLeft} يوم`}
                            </span>
                          )}
                        </div>
                      )}
                      {requiredMonthlyPace !== null && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500">الوتيرة المطلوبة للوصول في الموعد:</span>
                          <span className="font-mono-num font-semibold text-indigo-700">
                            {formatPiasters(requiredMonthlyPace)} / شهر
                          </span>
                        </div>
                      )}
                      {box.monthlyPlanPiasters > 0 && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500">
                              خطة الشهر:{' '}
                              <span className="font-mono-num text-slate-700">
                                {formatPiasters(box.monthlyPlanPiasters)}
                              </span>
                            </span>
                            <span className="font-mono-num font-semibold text-slate-700">
                              {formatPiasters(st.monthAppDeposits)} ({monthlyPlanPct}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${monthlyPlanPct >= 100 ? 'bg-emerald-500' : 'bg-slate-600'}`}
                              style={{ width: `${monthlyPlanPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {box.notes && <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">{box.notes}</p>}

                  {/* Ended Monthly Rollovers (توفير شهري منتهي) */}
                  {(() => {
                    const endedList = endedByBoxMap.get(box.id) || [];
                    if (endedList.length === 0) return null;
                    const endedTotalNet = endedList.reduce((acc, r) => acc + r.netSaved, 0);
                    const isExpanded = Boolean(expandedEndedBoxIds[box.id]);
                    return (
                      <div className="pt-2.5 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedEndedBoxIds((prev) => ({ ...prev, [box.id]: !prev[box.id] }))
                          }
                          className="w-full flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700 hover:text-indigo-700 bg-slate-50 hover:bg-indigo-50/60 border border-slate-200/80 rounded-lg px-2.5 py-2 cursor-pointer transition-colors"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Archive className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span className="truncate">
                              توفير شهري منتهي ({endedList.length})
                            </span>
                          </span>
                          <span className="flex items-center gap-1 font-mono-num shrink-0">
                            <span>{formatPiasters(endedTotalNet)}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                            )}
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="mt-2 space-y-1.5">
                            {endedList.map((r) => (
                              <div
                                key={`${r.boxId}_${r.monthKey}`}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-num font-bold text-slate-800">{r.monthKey}</span>
                                  <span
                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                      r.status === 'completed'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : r.status === 'incomplete'
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    {r.status === 'completed'
                                      ? 'توفير شهري منتهي · مكتمل'
                                      : r.status === 'incomplete'
                                      ? 'توفير شهري منتهي · غير مكتمل'
                                      : 'توفير شهري منتهي'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 font-mono-num">
                                  <span className="text-slate-600">
                                    الصافي المُرحّل:{' '}
                                    <strong className="text-slate-900">{formatPiasters(r.netSaved)}</strong>
                                  </span>
                                  {r.monthlyPlanPiasters > 0 && (
                                    <span className="text-slate-500">
                                      من {formatPiasters(r.monthlyPlanPiasters)} ({Math.min(999, r.planPercent)}%)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-emerald-700">
                                  مُحتسب بالكامل ضمن إجمالي التوفير والهدف الكلي
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Card Actions */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {canManageSavings && box.isActive && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setMovementModal({
                              mode: 'create',
                              defaultBoxId: box.id,
                              defaultType: 'deposit',
                              defaultSourceType: 'profit',
                              defaultDeductFromProfit: true,
                            })
                          }
                          title="خصم مبلغ من الأرباح وإيداعه في هذا الصندوق"
                          className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>من الربح</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMovementModal({
                              mode: 'create',
                              defaultBoxId: box.id,
                              defaultType: 'deposit',
                              defaultSourceType: 'profit',
                              defaultDeductFromProfit: false,
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          <span>إيداع</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMovementModal({
                              mode: 'create',
                              defaultBoxId: box.id,
                              defaultType: 'withdrawal',
                              defaultSourceType: 'profit',
                              defaultDeductFromProfit: false,
                            })
                          }
                          className={`px-2.5 py-1.5 text-xs font-semibold border rounded-lg flex items-center gap-1 cursor-pointer ${
                            box.isLocked
                              ? 'text-slate-500 bg-slate-50 border-slate-200 hover:bg-amber-50 hover:text-amber-800 hover:border-amber-200'
                              : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200'
                          }`}
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          <span>سحب</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setFilterBoxId(String(box.id))}
                      className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      السجل ({st.movementCount})
                    </button>
                  </div>

                  {canManageSavings && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setBoxModal({ mode: 'edit', box })}
                        title="تعديل الصندوق"
                        aria-label={`تعديل الصندوق ${box.name}`}
                        className="p-1.5 text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingBox(box)}
                        title="حذف الصندوق"
                        aria-label={`حذف الصندوق ${box.name}`}
                        className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ended Monthly Rollovers Summary Panel */}
      {endedMonthlyRollovers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowEndedArchive((v) => !v)}
            className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-right hover:bg-slate-50/80 cursor-pointer transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <Archive className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  التوفير الشهري المنتهي المُرحّل ({endedArchiveTotals.count})
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                  المبالغ المُرحّلة بعد نهاية كل شهر (مكتملة أو غير مكتملة) — محتسبة بالكامل ضمن إجمالي التوفير والهدف الكلي دون تكرار.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="text-left">
                <div className="text-sm font-bold font-mono-num text-indigo-700">
                  {formatPiasters(endedArchiveTotals.totalNet)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {endedArchiveTotals.completedCount > 0 ? `${endedArchiveTotals.completedCount} مكتمل` : ''}
                  {endedArchiveTotals.completedCount > 0 && endedArchiveTotals.incompleteCount > 0 ? ' · ' : ''}
                  {endedArchiveTotals.incompleteCount > 0 ? `${endedArchiveTotals.incompleteCount} غير مكتمل` : ''}
                  {endedArchiveTotals.completedCount === 0 && endedArchiveTotals.incompleteCount === 0
                    ? `${endedArchiveTotals.count} شهر مُرحّل`
                    : ''}
                </div>
              </div>
              {showEndedArchive ? (
                <ChevronUp className="w-4 h-4 text-slate-500" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500" />
              )}
            </div>
          </button>

          {showEndedArchive && (
            <div className="border-t border-slate-200">
              <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'الكل'],
                      ['completed', 'مكتمل'],
                      ['incomplete', 'غير مكتمل'],
                      ['no_plan', 'بدون خطة شهرية'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setEndedStatusFilter(val)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer ${
                        endedStatusFilter === val
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] font-medium text-emerald-700">
                  ضمن إجمالي التوفير الحالي ({formatPiasters(totals.totalBalance)})
                </span>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-right font-medium px-4 py-2.5">الشهر المنتهي</th>
                      <th className="text-right font-medium px-4 py-2.5">الصندوق</th>
                      <th className="text-right font-medium px-4 py-2.5">التصنيف والحالة</th>
                      <th className="text-right font-medium px-4 py-2.5">المودَع (برنامج / نقدي)</th>
                      <th className="text-right font-medium px-4 py-2.5">الخطة الشهرية</th>
                      <th className="text-right font-medium px-4 py-2.5">الصافي المُرحّل</th>
                      <th className="text-right font-medium px-4 py-2.5">ضمن الهدف الكلي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEndedRollovers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          لا توجد أشهر منتهية مطابقة للفلتر.
                        </td>
                      </tr>
                    ) : (
                      filteredEndedRollovers.map((r) => (
                        <tr key={`${r.boxId}_${r.monthKey}`} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono-num font-bold text-slate-900 whitespace-nowrap">
                            {r.monthKey}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                            {r.boxName}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                                r.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : r.status === 'incomplete'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {r.status === 'completed'
                                ? 'توفير شهري منتهي · مكتمل'
                                : r.status === 'incomplete'
                                ? 'توفير شهري منتهي · غير مكتمل'
                                : 'توفير شهري منتهي'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono-num text-slate-700 whitespace-nowrap">
                            <div>{formatPiasters(r.deposits)}</div>
                            <div className="text-[10px] text-slate-500">
                              برنامج: {formatPiasters(r.appDeposits)} · نقدي: {formatPiasters(r.cashDeposits)}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono-num text-slate-700 whitespace-nowrap">
                            {r.monthlyPlanPiasters > 0 ? (
                              <div>
                                <div>{formatPiasters(r.monthlyPlanPiasters)}</div>
                                <div
                                  className={`text-[10px] font-semibold ${
                                    r.status === 'completed' ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  {r.status === 'completed'
                                    ? `إنجاز ${r.planPercent}%`
                                    : `متبقٍ ${formatPiasters(r.shortfallPiasters)} (${r.planPercent}%)`}
                                </div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num font-bold text-indigo-800 whitespace-nowrap">
                            {formatPiasters(r.netSaved)}
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-emerald-700 whitespace-nowrap">
                            {r.shareOfTargetPercent !== null
                              ? `${r.shareOfTargetPercent}% من الهدف الكلي`
                              : 'محتسب في الإجمالي الكلي'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredEndedRollovers.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    لا توجد أشهر منتهية مطابقة للفلتر.
                  </div>
                ) : (
                  filteredEndedRollovers.map((r) => (
                    <div key={`${r.boxId}_${r.monthKey}`} className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold text-slate-900">
                          {r.boxName} <span className="font-mono-num text-slate-500">({r.monthKey})</span>
                        </div>
                        <span className="font-mono-num font-bold text-indigo-800">
                          {formatPiasters(r.netSaved)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            r.status === 'completed'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : r.status === 'incomplete'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {r.status === 'completed'
                            ? 'توفير شهري منتهي · مكتمل'
                            : r.status === 'incomplete'
                            ? 'توفير شهري منتهي · غير مكتمل'
                            : 'توفير شهري منتهي'}
                        </span>
                        {r.monthlyPlanPiasters > 0 && (
                          <span className="font-mono-num text-[11px] text-slate-600">
                            {formatPiasters(r.deposits)} / {formatPiasters(r.monthlyPlanPiasters)} ({r.planPercent}%)
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-emerald-700">
                        {r.shareOfTargetPercent !== null
                          ? `يمثّل ${r.shareOfTargetPercent}% ومحتسب بالكامل ضمن الهدف الكلي`
                          : 'محتسب بالكامل ضمن إجمالي التوفير والهدف الكلي'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Independent Cash Savings Box Section (صندوق التوفير النقدي) */}
      <div className="bg-teal-50/40 border border-teal-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0">
                <Banknote className="w-4 h-4" />
              </div>
              <h2 className="text-base font-bold text-teal-950">صندوق التوفير النقدي</h2>
            </div>
            <p className="text-xs text-teal-900/80 leading-relaxed max-w-2xl">
              منفصل بالكامل عن حسابات البرنامج والأرباح والتوفير التلقائي — لا تُضاف أي أموال نقدية مسجَّلة هنا إلى
              أرصدة البرنامج أو المحافظ أو الأرباح نهائياً.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="bg-white border border-teal-200 rounded-lg px-3.5 py-2 text-right">
              <div className="text-[10px] font-medium text-teal-700">إجمالي النقدي المنفصل</div>
              <div className="text-lg font-bold font-mono-num text-teal-950 privacy-mask">
                {formatPiasters(totals.totalCashBalance)}
              </div>
            </div>
            {canManageSavings && activeBoxes.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setCashModal({
                    defaultBoxId: activeBoxes[0]?.id,
                    defaultType: 'deposit',
                  })
                }
                className="px-4 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة مبلغ نقدي</span>
              </button>
            )}
          </div>
        </div>

        {cashDisplayBoxes.length === 0 ? (
          <div className="bg-white border border-teal-200/70 rounded-lg p-6 text-center text-xs text-slate-600">
            أنشئ حساب شخص أو صندوق أولاً لإضافة مبالغ نقدية مستقلة باسمه.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {cashDisplayBoxes.map((box) => {
              const st = boxStatsMap.get(box.id);
              const cashBal = st?.cashBalance || 0;
              const cashMovCount = st?.cashMovementCount || 0;
              const cashLabel = getCashBoxLabel(box.name);
              return (
                <div
                  key={`cash-${box.id}`}
                  className={`bg-white border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                    !box.isActive ? 'border-slate-200 opacity-80' : 'border-teal-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-teal-950 truncate">{cashLabel}</h3>
                      {!box.isActive && (
                        <span className="text-[10px] font-medium text-slate-500">مؤرشف</span>
                      )}
                    </div>
                    <div className="text-2xl font-bold font-mono-num text-teal-800 mt-1.5">
                      {formatPiasters(cashBal)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      منفصل عن حسابات البرنامج · {cashMovCount} حركة نقدية
                    </div>
                  </div>
                  <div className="pt-2.5 border-t border-teal-100 flex flex-wrap items-center gap-1.5">
                    {canManageSavings && box.isActive && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setCashModal({
                              defaultBoxId: box.id,
                              defaultType: 'deposit',
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          <span>إضافة نقدي</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCashModal({
                              defaultBoxId: box.id,
                              defaultType: 'withdrawal',
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          <span>سحب نقدي</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFilterBoxId(String(box.id));
                        setFilterSource('cash');
                        setFilterDeduct('not_deducted');
                      }}
                      className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-teal-800 hover:bg-teal-50 rounded-lg cursor-pointer"
                    >
                      السجل ({cashMovCount})
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Movements Ledger */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">سجل حركات صندوق التوفير</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              الحركات المعلَّمة بـ «خصم من الربح» تُخصم مباشرة من الأرباح المستحقة ويمكن تعديلها أو حذفها في أي وقت.
            </p>
          </div>
          <span className="text-xs font-mono-num text-slate-500">{filteredMovements.length} حركة</span>
        </div>

        {/* Filters */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث برقم الحركة أو الملاحظات..."
              className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <select
            value={filterBoxId}
            onChange={(e) => setFilterBoxId(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">كل الصناديق</option>
            {boxes.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | SavingsMovementType)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">إيداع وسحب</option>
            <option value="deposit">إيداع فقط</option>
            <option value="withdrawal">سحب فقط</option>
          </select>
          <select
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value as 'all' | SavingsSourceType)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">كل المصادر</option>
            {(Object.keys(SAVINGS_SOURCE_LABELS) as SavingsSourceType[]).map((src) => (
              <option key={src} value={src}>
                {SAVINGS_SOURCE_LABELS[src]}
              </option>
            ))}
          </select>
          <select
            value={filterDeduct}
            onChange={(e) => setFilterDeduct(e.target.value as 'all' | 'deducted' | 'not_deducted')}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">كل الحركات (الأثر على الربح)</option>
            <option value="deducted">مخصوم من الأرباح فقط</option>
            <option value="not_deducted">غير مخصوم من الأرباح</option>
          </select>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-4 py-3">رقم الحركة</th>
                <th className="text-right font-medium px-4 py-3">التاريخ</th>
                <th className="text-right font-medium px-4 py-3">الصندوق</th>
                <th className="text-right font-medium px-4 py-3">النوع / الآلية</th>
                <th className="text-right font-medium px-4 py-3">المصدر / الأثر</th>
                <th className="text-right font-medium px-4 py-3">المبلغ</th>
                <th className="text-right font-medium px-4 py-3">الملاحظات</th>
                <th className="text-right font-medium px-4 py-3">المستخدم</th>
                {canManageSavings && <th className="text-right font-medium px-4 py-3">إجراءات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMovements.length === 0 ? (
                <tr>
                  <td colSpan={canManageSavings ? 9 : 8} className="px-4 py-12 text-center text-slate-500">
                    لا توجد حركات توفير مطابقة للفلتر الحالي.
                  </td>
                </tr>
              ) : (
                movementsPaging.pagedItems.map((m) => {
                  const kindLabel = MOVEMENT_KIND_LABELS[m.entryKind || 'normal'];
                  return (
                    <tr
                      key={m.id}
                      className={`hover:bg-slate-50 ${m.entryKind === 'reversal' ? 'bg-rose-50/30' : ''}`}
                    >
                      <td className="px-4 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {m.movementCode}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        <div>{m.movementDateCairo}</div>
                        {(m.movementDateCairo || '').slice(0, 7) < currentMonthKey && (
                          <div dir="rtl" className="text-[10px] font-medium text-indigo-700 mt-0.5">
                            توفير شهري منتهي
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{m.boxName}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div
                          className={`text-xs font-semibold ${
                            m.type === 'deposit' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {m.type === 'deposit' ? 'إيداع' : 'سحب'}
                        </div>
                        {m.entryKind && m.entryKind !== 'normal' && (
                          <div className="text-[10px] text-indigo-700 font-medium mt-0.5">{kindLabel}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>{SAVINGS_SOURCE_LABELS[m.sourceType]}</div>
                        <div
                          className={`text-[10px] font-semibold mt-0.5 ${
                            m.sourceType === 'cash' && !m.deductFromProfit ? 'text-teal-700' : 'text-indigo-700'
                          }`}
                        >
                          {m.sourceType === 'cash' && !m.deductFromProfit ? 'توفير نقدي' : 'من البرنامج'}
                          {m.deductFromProfit ? ' · خصم من الربح' : ''}
                        </div>
                        {m.walletName && <div className="text-slate-500 mt-0.5">{m.walletName}</div>}
                      </td>
                      <td
                        className={`px-4 py-3 font-mono-num font-bold whitespace-nowrap ${
                          m.type === 'deposit' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {m.type === 'deposit' ? '+' : '-'}
                        {formatPiasters(m.amountPiasters)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate" title={m.notes || ''}>
                        {m.notes || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{m.createdByUsername}</td>
                      {canManageSavings && (
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {(!m.entryKind || m.entryKind === 'normal') && (
                              <button
                                type="button"
                                disabled={busyReclassifyId === m.id}
                                onClick={() =>
                                  handleReclassifyMovement(m, !(m.sourceType === 'cash' && !m.deductFromProfit))
                                }
                                className={`px-2 py-1 text-[10px] font-semibold rounded-md border whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                                  m.sourceType === 'cash' && !m.deductFromProfit
                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                    : 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100'
                                }`}
                              >
                                {busyReclassifyId === m.id
                                  ? '...'
                                  : m.sourceType === 'cash' && !m.deductFromProfit
                                  ? 'لـ البرنامج'
                                  : 'تحويل لنقدي'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setMovementModal({ mode: 'edit', movement: m })}
                              title="تعديل الحركة"
                              aria-label={`تعديل الحركة ${m.movementCode}`}
                              className="p-1.5 text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingMovement(m)}
                              title="حذف الحركة"
                              aria-label={`حذف الحركة ${m.movementCode}`}
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredMovements.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              لا توجد حركات توفير مطابقة للفلتر الحالي.
            </div>
          ) : (
            movementsPaging.pagedItems.map((m) => (
              <div key={m.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-mono-num font-bold text-slate-900">{m.movementCode}</div>
                    <div className="text-xs font-medium text-slate-700 mt-0.5">{m.boxName}</div>
                  </div>
                  <div
                    className={`text-sm font-mono-num font-bold whitespace-nowrap ${
                      m.type === 'deposit' ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {m.type === 'deposit' ? '+' : '-'}
                    {formatPiasters(m.amountPiasters)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {m.type === 'deposit' ? 'إيداع' : 'سحب'}
                    {m.entryKind && m.entryKind !== 'normal' ? ` (${MOVEMENT_KIND_LABELS[m.entryKind]})` : ''} ·{' '}
                    <strong
                      className={
                        m.sourceType === 'cash' && !m.deductFromProfit ? 'text-teal-700' : 'text-indigo-700'
                      }
                    >
                      {m.sourceType === 'cash' && !m.deductFromProfit ? 'توفير نقدي' : 'من البرنامج'}
                    </strong>
                    {m.deductFromProfit ? ' · خصم من الربح' : ''}
                    {m.walletName ? ` (${m.walletName})` : ''}
                  </span>
                  <span className="font-mono-num">
                    {m.movementDateCairo}
                    {(m.movementDateCairo || '').slice(0, 7) < currentMonthKey && (
                      <span className="mr-1.5 text-[10px] font-semibold text-indigo-700">· توفير شهري منتهي</span>
                    )}
                  </span>
                </div>
                {m.notes && <div className="text-xs text-slate-600">{m.notes}</div>}
                {canManageSavings && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {(!m.entryKind || m.entryKind === 'normal') && (
                      <button
                        type="button"
                        disabled={busyReclassifyId === m.id}
                        onClick={() =>
                          handleReclassifyMovement(m, !(m.sourceType === 'cash' && !m.deductFromProfit))
                        }
                        className={`px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 ${
                          m.sourceType === 'cash' && !m.deductFromProfit
                            ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                            : 'text-teal-700 bg-teal-50 border-teal-200'
                        }`}
                      >
                        {busyReclassifyId === m.id
                          ? 'جارٍ التحويل...'
                          : m.sourceType === 'cash' && !m.deductFromProfit
                          ? 'تحويل للبرنامج'
                          : 'تحويل لنقدي'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMovementModal({ mode: 'edit', movement: m })}
                      className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg cursor-pointer"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingMovement(m)}
                      className="px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 rounded-lg cursor-pointer"
                    >
                      حذف
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <PaginationBar
          currentPage={movementsPaging.page}
          totalItems={movementsPaging.totalItems}
          pageSize={movementsPaging.pageSize}
          onPageChange={movementsPaging.setPage}
          onPageSizeChange={movementsPaging.setPageSize}
          itemLabel="حركة توفير"
        />
      </div>

      {/* Modals */}
      {boxModal && (
        <BoxFormModal
          mode={boxModal.mode}
          box={boxModal.box}
          grossProfitDuePiasters={originalProfitAfterBankFeesPiasters}
          canViewProfitTotals={canViewProfitTotals}
          onClose={() => setBoxModal(null)}
          onSaved={(msg) => {
            setBoxModal(null);
            if (msg) {
              setActionError(null);
              setActionSuccess(msg);
            }
            onRefresh();
          }}
        />
      )}

      {movementModal && (
        <MovementFormModal
          mode={movementModal.mode}
          boxes={boxes}
          wallets={wallets}
          boxStatsMap={boxStatsMap}
          movement={movementModal.movement}
          defaultBoxId={movementModal.defaultBoxId}
          defaultType={movementModal.defaultType}
          defaultSourceType={movementModal.defaultSourceType}
          defaultDeductFromProfit={movementModal.defaultDeductFromProfit}
          defaultAmountPiasters={movementModal.defaultAmountPiasters}
          defaultNotes={movementModal.defaultNotes}
          onClose={() => setMovementModal(null)}
          onSaved={() => {
            setMovementModal(null);
            onRefresh();
          }}
        />
      )}

      {showTransferModal && (
        <TransferBoxesModal
          boxes={activeBoxes}
          boxStatsMap={boxStatsMap}
          onClose={() => setShowTransferModal(false)}
          onTransferred={() => {
            setShowTransferModal(false);
            onRefresh();
          }}
        />
      )}

      {deletingBox && (
        <DeleteBoxModal
          box={deletingBox}
          movementCount={boxStatsMap.get(deletingBox.id)?.movementCount || 0}
          balance={boxStatsMap.get(deletingBox.id)?.balance || 0}
          onClose={() => setDeletingBox(null)}
          onDeleted={() => {
            if (filterBoxId === String(deletingBox.id)) setFilterBoxId('all');
            setDeletingBox(null);
            onRefresh();
          }}
        />
      )}

      {cashModal && (
        <CashSavingsModal
          boxes={activeBoxes}
          boxStatsMap={boxStatsMap}
          defaultBoxId={cashModal.defaultBoxId}
          defaultType={cashModal.defaultType}
          onClose={() => setCashModal(null)}
          onSaved={(msg) => {
            setCashModal(null);
            setActionError(null);
            setActionSuccess(msg);
            onRefresh();
          }}
        />
      )}

      {deletingMovement && (
        <DeleteMovementModal
          movement={deletingMovement}
          onClose={() => setDeletingMovement(null)}
          onDeleted={() => {
            setDeletingMovement(null);
            onRefresh();
          }}
        />
      )}
    </div>
  );
};

/* ---------------- Independent Cash Savings Modal ---------------- */

interface CashSavingsModalProps {
  boxes: SavingsBox[];
  boxStatsMap: Map<number, { cashBalance: number }>;
  defaultBoxId?: number;
  defaultType?: SavingsMovementType;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const CashSavingsModal: React.FC<CashSavingsModalProps> = ({
  boxes,
  boxStatsMap,
  defaultBoxId,
  defaultType = 'deposit',
  onClose,
  onSaved,
}) => {
  const [boxId, setBoxId] = useState<number>(defaultBoxId || boxes[0]?.id || 0);
  const [type, setType] = useState<SavingsMovementType>(defaultType);
  const [amountStr, setAmountStr] = useState('');
  const [movementDate, setMovementDate] = useState(getCairoNow().cairoDisplay.slice(0, 16));
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBox = boxes.find((b) => b.id === boxId);
  const currentCashBalance = selectedBox ? boxStatsMap.get(selectedBox.id)?.cashBalance || 0 : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedBox) {
      setError('يرجى اختيار الشخص / الصندوق الذي سيُضاف إليه المبلغ النقدي.');
      return;
    }
    const amountPiasters = parseEgpToPiasters(amountStr);
    if (!Number.isFinite(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (type === 'withdrawal') {
      if (selectedBox.isLocked) {
        setError('هذا الصندوق مقفل حالياً — قم بفك القفل أولاً قبل السحب.');
        return;
      }
      if (amountPiasters > currentCashBalance) {
        setError(`المبلغ المطلوب سحبه أكبر من رصيد ${getCashBoxLabel(selectedBox.name)} (${formatPiasters(currentCashBalance)}).`);
        return;
      }
    }
    setSaving(true);
    try {
      await api.createSavingsMovement({
        boxId: selectedBox.id,
        type,
        sourceType: 'cash',
        walletId: null,
        deductFromProfit: false,
        amountPiasters,
        movementDateCairo: movementDate.trim() || undefined,
        notes:
          notes.trim() ||
          (type === 'deposit'
            ? `توفير نقدي مستقل خارج البرنامج (${getCashBoxLabel(selectedBox.name)})`
            : `سحب من ${getCashBoxLabel(selectedBox.name)}`),
      });
      onSaved(
        type === 'deposit'
          ? `تمت إضافة ${formatPiasters(amountPiasters)} إلى «${getCashBoxLabel(selectedBox.name)}» بشكل منفصل تماماً عن حسابات البرنامج.`
          : `تم سحب ${formatPiasters(amountPiasters)} من «${getCashBoxLabel(selectedBox.name)}».`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ الحركة النقدية.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" dir="rtl">
      <div className="bg-white rounded-2xl border border-teal-200 shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 bg-teal-50 border-b border-teal-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Banknote className="w-5 h-5 text-teal-700" />
            <h3 className="text-base font-bold text-teal-950">صندوق التوفير النقدي</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-teal-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs text-teal-900 leading-relaxed">
            هذا المبلغ <strong>منفصل بالكامل</strong> عن حسابات البرنامج، ولا يُضاف نهائياً إلى الأرباح أو المحافظ
            أو رصيد توفير البرنامج.
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setType('deposit')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                type === 'deposit'
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              إضافة مبلغ نقدي
            </button>
            <button
              type="button"
              onClick={() => setType('withdrawal')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                type === 'withdrawal'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              سحب مبلغ نقدي
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              {type === 'deposit' ? 'لمن سيُضاف المبلغ النقدي؟' : 'من أي حساب نقدي سيتم السحب؟'}
            </label>
            <select
              value={boxId}
              onChange={(e) => setBoxId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              {boxes.map((b) => (
                <option key={b.id} value={b.id}>
                  {getCashBoxLabel(b.name)} — المتاح: {formatPiasters(boxStatsMap.get(b.id)?.cashBalance || 0)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">المبلغ النقدي (ج.م)</label>
            <input
              type="text"
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="مثال: 500"
              className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">التاريخ والوقت (بتوقيت القاهرة)</label>
            <input
              type="text"
              value={movementDate}
              onChange={(e) => setMovementDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono-num bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">ملاحظة (اختياري)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: مبلغ نقدي محفوظ بالمنزل"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          {selectedBox && (
            <div className="text-[11px] text-teal-800 bg-teal-50/50 border border-teal-100 rounded-lg px-3 py-2">
              سيُسجَّل ضمن مربع <strong>«{getCashBoxLabel(selectedBox.name)}»</strong> منفصلاً عن توفير البرنامج.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || boxes.length === 0}
              className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                type === 'deposit' ? 'bg-teal-600 hover:bg-teal-700' : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {saving ? 'جاري الحفظ...' : type === 'deposit' ? 'حفظ المبلغ النقدي' : 'تأكيد السحب النقدي'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Box Create/Edit Modal ---------------- */

interface BoxFormModalProps {
  mode: 'create' | 'edit';
  box?: SavingsBox;
  grossProfitDuePiasters: number;
  canViewProfitTotals: boolean;
  onClose: () => void;
  onSaved: (message?: string) => void;
}

const BoxFormModal: React.FC<BoxFormModalProps> = ({
  mode,
  box,
  grossProfitDuePiasters,
  canViewProfitTotals,
  onClose,
  onSaved,
}) => {
  const initialAutoMode: SavingsAutoMode = box ? resolveAutoMode(box) : 'none';
  const [name, setName] = useState(box?.name || '');
  const [category, setCategory] = useState<SavingsBoxCategory>(box?.category || 'goal');
  const [targetStr, setTargetStr] = useState(box ? piastersToInput(box.targetAmountPiasters) : '');
  const [targetDate, setTargetDate] = useState(box?.targetDate || '');
  const [monthlyPlanStr, setMonthlyPlanStr] = useState(box ? piastersToInput(box.monthlyPlanPiasters) : '');
  const [autoMode, setAutoMode] = useState<SavingsAutoMode>(initialAutoMode);
  const [autoPercentStr, setAutoPercentStr] = useState(box ? percentThousandthsToInput(box.autoPercentThousandths) : '');
  const [autoFixedStr, setAutoFixedStr] = useState(box ? piastersToInput(Number(box.autoFixedPiasters || 0)) : '');
  const [autoSchedule, setAutoSchedule] = useState<SavingsAutoSchedule>(box ? resolveAutoSchedule(box) : 'per_deposit');
  const [autoEnabled, setAutoEnabled] = useState(box ? isBoxAutoEnabled(box) : true);
  const [isLocked, setIsLocked] = useState(Boolean(box?.isLocked));
  const [isActive, setIsActive] = useState(box ? box.isActive : true);
  const [notes, setNotes] = useState(box?.notes || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('يرجى إدخال اسم صندوق التوفير.');
      return;
    }
    const targetAmountPiasters = targetStr.trim() ? parseEgpToPiasters(targetStr) : 0;
    if (!Number.isFinite(targetAmountPiasters) || targetAmountPiasters < 0) {
      setError('يرجى إدخال قيمة هدف صحيحة.');
      return;
    }
    const monthlyPlanPiasters = monthlyPlanStr.trim() ? parseEgpToPiasters(monthlyPlanStr) : 0;
    if (!Number.isFinite(monthlyPlanPiasters) || monthlyPlanPiasters < 0) {
      setError('يرجى إدخال قيمة خطة شهرية صحيحة.');
      return;
    }

    let autoPercentThousandths = 0;
    let autoFixedPiasters = 0;
    if (autoMode === 'percent') {
      autoPercentThousandths = autoPercentStr.trim() ? parsePercentToThousandths(autoPercentStr) : 0;
      if (!Number.isFinite(autoPercentThousandths) || autoPercentThousandths <= 0 || autoPercentThousandths > 100000) {
        setError('يرجى إدخال نسبة استقطاع صحيحة أكبر من 0 وحتى 100%.');
        return;
      }
    } else if (autoMode === 'fixed') {
      autoFixedPiasters = autoFixedStr.trim() ? parseEgpToPiasters(autoFixedStr) : 0;
      if (!Number.isFinite(autoFixedPiasters) || autoFixedPiasters <= 0) {
        setError('يرجى إدخال مبلغ استقطاع ثابت صحيح أكبر من صفر.');
        return;
      }
    }

    setSaving(true);
    try {
      if (mode === 'create') {
        await api.createSavingsBox({
          name: name.trim(),
          category,
          targetAmountPiasters,
          targetDate: targetDate.trim(),
          monthlyPlanPiasters,
          autoMode,
          autoPercentThousandths,
          autoFixedPiasters,
          autoSchedule,
          autoEnabled: autoMode !== 'none' ? autoEnabled : false,
          applyRetroactively: false,
          isLocked,
          notes: notes.trim(),
        });
        onSaved();
      } else if (box) {
        await api.updateSavingsBox(box.id, {
          name: name.trim(),
          category,
          targetAmountPiasters,
          targetDate: targetDate.trim(),
          monthlyPlanPiasters,
          autoMode,
          autoPercentThousandths,
          autoFixedPiasters,
          autoSchedule,
          autoEnabled: autoMode !== 'none' ? autoEnabled : false,
          applyRetroactively: false,
          isLocked,
          isActive,
          notes: notes.trim(),
        });
        onSaved();
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ بيانات صندوق التوفير.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">
            {mode === 'create' ? 'إنشاء صندوق توفير جديد' : 'تعديل صندوق التوفير'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">اسم الصندوق *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: صندوق الطوارئ"
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">التصنيف</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SavingsBoxCategory)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(Object.keys(SAVINGS_CATEGORY_LABELS) as SavingsBoxCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {SAVINGS_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ الإجمالي الكلي / الهدف (ج.م — اختياري)</label>
              <input
                type="text"
                inputMode="decimal"
                value={targetStr}
                onChange={(e) => setTargetStr(e.target.value)}
                placeholder="مثال: 50000"
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ الهدف (اختياري)</label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ الشهري المستهدف (ج.م — اختياري)</label>
            <input
              type="text"
              inputMode="decimal"
              value={monthlyPlanStr}
              onChange={(e) => setMonthlyPlanStr(e.target.value)}
              placeholder="مثال: 3000"
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
            />
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
              عند اكتمال المبلغ الشهري أو الهدف الكلي يظهر احتفال داخل البرنامج، وبعد انتهاء الشهر يُرحّل المبلغ كتصنيف «توفير شهري منتهي» (مكتمل أو غير مكتمل) ويظل ضمن المبلغ الإجمالي الكلي.
            </p>
          </div>

          {/* Automatic Profit Deduction Rules */}
          <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-200 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
              <span>الاستقطاع التلقائي من الأرباح</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">نوع الاستقطاع</label>
                <select
                  value={autoMode}
                  onChange={(e) => {
                    const next = e.target.value as SavingsAutoMode;
                    setAutoMode(next);
                    if (next !== 'none') setAutoEnabled(true);
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {(Object.keys(SAVINGS_AUTO_MODE_LABELS) as SavingsAutoMode[]).map((m) => (
                    <option key={m} value={m}>
                      {SAVINGS_AUTO_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>

              {autoMode === 'percent' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">النسبة من الأرباح (%)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={autoPercentStr}
                    onChange={(e) => setAutoPercentStr(e.target.value)}
                    placeholder="مثال: 10"
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              )}

              {autoMode === 'fixed' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">المبلغ الثابت (ج.م)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={autoFixedStr}
                    onChange={(e) => setAutoFixedStr(e.target.value)}
                    placeholder="مثال: 50"
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              )}
            </div>

            {autoMode !== 'none' && (
              <div className="space-y-2.5 pt-1">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">موعد التفعيل / التكرار</label>
                  <select
                    value={autoSchedule}
                    onChange={(e) => setAutoSchedule(e.target.value as SavingsAutoSchedule)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {(Object.keys(SAVINGS_AUTO_SCHEDULE_LABELS) as SavingsAutoSchedule[]).map((s) => (
                      <option key={s} value={s}>
                        {SAVINGS_AUTO_SCHEDULE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoEnabled}
                    onChange={(e) => setAutoEnabled(e.target.checked)}
                  />
                  <span>تفعيل الاستقطاع التلقائي لهذا الصندوق</span>
                </label>

                {autoSchedule === 'per_deposit' && (
                  <p className="text-[11px] text-amber-900/90 leading-relaxed">
                    عند تفعيل هذا الخيار، يُخصم {autoMode === 'percent' ? 'تلك النسبة' : 'هذا المبلغ'} تلقائياً من ربح
                    كل عملية وارد معتمدة فوراً حسب النسبة المحددة لكل صندوق (والباقي لربح الموقع)، بينما تُخصم عمولات البنك من مبلغ الوارد الأساسي.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isLocked}
                onChange={(e) => setIsLocked(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-xs text-slate-800 leading-relaxed">
                <strong>قفل الصندوق ضد السحب:</strong> يمنع السحب أو التحويل من هذا الصندوق لحين فك القفل يدوياً.
              </span>
            </label>

            {mode === 'edit' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 px-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>الصندوق نشط (إلغاء التحديد يؤرشف الصندوق ويحفظ سجله)</span>
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {saving ? 'جارٍ الحفظ...' : mode === 'create' ? 'إنشاء الصندوق' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Movement Create/Edit Modal ---------------- */

interface MovementFormModalProps {
  mode: 'create' | 'edit';
  boxes: SavingsBox[];
  wallets: WalletRecord[];
  boxStatsMap: Map<number, { balance: number; appBalance: number; cashBalance: number }>;
  movement?: SavingsMovement;
  defaultBoxId?: number;
  defaultType?: SavingsMovementType;
  defaultSourceType?: SavingsSourceType;
  defaultDeductFromProfit?: boolean;
  defaultAmountPiasters?: number;
  defaultNotes?: string;
  onClose: () => void;
  onSaved: () => void;
}

const MovementFormModal: React.FC<MovementFormModalProps> = ({
  mode,
  boxes,
  wallets,
  boxStatsMap,
  movement,
  defaultBoxId,
  defaultType,
  defaultSourceType,
  defaultDeductFromProfit,
  defaultAmountPiasters,
  defaultNotes,
  onClose,
  onSaved,
}) => {
  const selectableBoxes = useMemo(
    () => boxes.filter((b) => b.isActive || b.id === movement?.boxId || b.id === defaultBoxId),
    [boxes, movement, defaultBoxId]
  );

  const initialSource: SavingsSourceType = movement?.sourceType ?? defaultSourceType ?? 'cash';
  const initialType: SavingsMovementType = movement?.type ?? defaultType ?? 'deposit';

  const [boxId, setBoxId] = useState(
    String(movement?.boxId ?? defaultBoxId ?? selectableBoxes[0]?.id ?? '')
  );
  const [type, setType] = useState<SavingsMovementType>(initialType);
  const [sourceType, setSourceType] = useState<SavingsSourceType>(initialSource);
  const [deductFromProfit, setDeductFromProfit] = useState<boolean>(
    movement
      ? Boolean(movement.deductFromProfit)
      : defaultDeductFromProfit !== undefined
      ? defaultDeductFromProfit
      : initialSource === 'profit' && initialType === 'deposit'
  );
  const [walletId, setWalletId] = useState(
    movement?.walletId ? String(movement.walletId) : wallets[0] ? String(wallets[0].id) : ''
  );
  const [amountStr, setAmountStr] = useState(
    movement
      ? piastersToInput(movement.amountPiasters)
      : defaultAmountPiasters
      ? piastersToInput(defaultAmountPiasters)
      : ''
  );
  const [movementDateCairo, setMovementDateCairo] = useState(
    movement?.movementDateCairo || getCairoNow().cairoDisplay
  );
  const [notes, setNotes] = useState(movement?.notes ?? defaultNotes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBox = boxes.find((b) => String(b.id) === boxId);
  const selectedStats = selectedBox
    ? boxStatsMap.get(selectedBox.id) || { balance: 0, appBalance: 0, cashBalance: 0 }
    : { balance: 0, appBalance: 0, cashBalance: 0 };
  const selectedBalance = selectedStats.balance;
  const isCashBucket = sourceType === 'cash' && !deductFromProfit;
  const activeBucketBalance = isCashBucket ? selectedStats.cashBalance : selectedStats.appBalance;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedBoxId = Number(boxId);
    if (!Number.isInteger(parsedBoxId) || parsedBoxId <= 0) {
      setError('يرجى اختيار الصندوق.');
      return;
    }
    const amountPiasters = parseEgpToPiasters(amountStr);
    if (!Number.isFinite(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (sourceType === 'wallet' && (!walletId || Number(walletId) <= 0)) {
      setError('يرجى اختيار المحفظة أو الحساب.');
      return;
    }
    if (mode === 'create' && type === 'withdrawal' && selectedBox?.isLocked) {
      setError('هذا الصندوق مقفل للحماية ضد السحب. يرجى فك القفل أولاً.');
      return;
    }
    if (mode === 'create' && type === 'withdrawal' && amountPiasters > selectedBalance) {
      setError(`إجمالي رصيد الصندوق غير كافٍ. المتاح حالياً: ${formatPiasters(selectedBalance)}.`);
      return;
    }
    if (mode === 'create' && type === 'withdrawal' && amountPiasters > activeBucketBalance) {
      setError(
        isCashBucket
          ? `رصيد التوفير النقدي غير كافٍ. المتاح حالياً: ${formatPiasters(selectedStats.cashBalance)}.`
          : `رصيد التوفير من البرنامج غير كافٍ. المتاح حالياً: ${formatPiasters(selectedStats.appBalance)}.`
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        boxId: parsedBoxId,
        type,
        sourceType,
        walletId: sourceType === 'wallet' ? Number(walletId) : null,
        amountPiasters,
        movementDateCairo: movementDateCairo.trim() || getCairoNow().cairoDisplay,
        notes: notes.trim(),
        deductFromProfit,
      };
      if (mode === 'create') {
        await api.createSavingsMovement(payload);
      } else if (movement) {
        await api.updateSavingsMovement(movement.id, payload);
      }
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ حركة التوفير.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {mode === 'create' ? 'تسجيل حركة توفير' : 'تعديل حركة توفير'}
            </h3>
            {movement && <p className="text-xs font-mono-num text-slate-500 mt-0.5">{movement.movementCode}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          {/* Type toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setType('deposit')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                type === 'deposit' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              إيداع في الصندوق
            </button>
            <button
              type="button"
              onClick={() => {
                setType('withdrawal');
                if (mode === 'create' && defaultDeductFromProfit === undefined) {
                  setDeductFromProfit(false);
                }
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                type === 'withdrawal' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              سحب من الصندوق
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">الصندوق *</label>
            <select
              value={boxId}
              onChange={(e) => setBoxId(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {selectableBoxes.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({formatPiasters(boxStatsMap.get(b.id)?.balance || 0)})
                  {b.isLocked ? ' · مقفل' : ''}
                </option>
              ))}
            </select>
            {selectedBox && type === 'withdrawal' && selectedBox.isLocked && (
              <p className="text-[11px] text-amber-700 mt-1 flex items-center gap-1">
                <Lock className="w-3 h-3 shrink-0" />
                هذا الصندوق مقفل ضد السحب — فك القفل من بطاقة الصندوق أولاً.
              </p>
            )}
          </div>

          {type === 'withdrawal' && selectedBox && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">السحب من:</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('profit');
                    setDeductFromProfit(true);
                  }}
                  className={`rounded-lg border p-2.5 text-right transition-colors cursor-pointer ${
                    !isCashBucket
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                      : 'bg-white border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-indigo-800">توفير من البرنامج</div>
                  <div className="text-sm font-bold font-mono-num text-indigo-950 mt-0.5">
                    {formatPiasters(selectedStats.appBalance)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('cash');
                    setDeductFromProfit(false);
                  }}
                  className={`rounded-lg border p-2.5 text-right transition-colors cursor-pointer ${
                    isCashBucket
                      ? 'bg-teal-50 border-teal-400 ring-1 ring-teal-300'
                      : 'bg-white border-slate-200 hover:border-teal-300'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-teal-800">توفير نقدي</div>
                  <div className="text-sm font-bold font-mono-num text-teal-950 mt-0.5">
                    {formatPiasters(selectedStats.cashBalance)}
                  </div>
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ (ج.م) *</label>
              <input
                type="text"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="0"
                required
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المصدر / الوسيلة</label>
              <select
                value={sourceType}
                onChange={(e) => {
                  const nextSrc = e.target.value as SavingsSourceType;
                  setSourceType(nextSrc);
                  if (nextSrc === 'profit' && type === 'deposit') {
                    setDeductFromProfit(true);
                  } else if (nextSrc !== 'profit' && mode === 'create') {
                    setDeductFromProfit(false);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(Object.keys(SAVINGS_SOURCE_LABELS) as SavingsSourceType[]).map((src) => (
                  <option key={src} value={src}>
                    {SAVINGS_SOURCE_LABELS[src]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Deduct from Profit Toggle */}
          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50/70 border border-amber-200 cursor-pointer">
            <input
              type="checkbox"
              checked={deductFromProfit}
              onChange={(e) => setDeductFromProfit(e.target.checked)}
              className="mt-0.5"
            />
            <span className="text-xs text-amber-950 leading-relaxed">
              <strong>{type === 'deposit' ? 'خصم هذا المبلغ من الأرباح' : 'إرجاع هذا المبلغ إلى الأرباح'}</strong>
              <span className="block text-[11px] text-amber-900/90 mt-0.5">
                {type === 'deposit'
                  ? 'سيُخصم هذا المبلغ من صندوق الربح بعد خصم عمولات البنك ودون النظر لعمليات السحب (يمكن إضافته أكثر من مرة يومياً وتعديله أو حذفه لاحقاً).'
                  : 'سيُعاد هذا المبلغ إلى الأرباح المستحقة عند سحبه من الصندوق.'}
              </span>
            </span>
          </label>

          {sourceType === 'wallet' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المحفظة أو الحساب (للتوثيق فقط) *</label>
              <select
                value={walletId}
                onChange={(e) => setWalletId(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">التاريخ والوقت (توقيت القاهرة)</label>
            <input
              type="text"
              value={movementDateCairo}
              onChange={(e) => setMovementDateCairo(e.target.value)}
              placeholder="YYYY-MM-DD HH:MM:SS"
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer ${
                type === 'deposit' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {saving ? 'جارٍ الحفظ...' : mode === 'create' ? 'حفظ الحركة' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Transfer Between Boxes Modal ---------------- */

interface TransferBoxesModalProps {
  boxes: SavingsBox[];
  boxStatsMap: Map<number, { balance: number }>;
  onClose: () => void;
  onTransferred: () => void;
}

const TransferBoxesModal: React.FC<TransferBoxesModalProps> = ({
  boxes,
  boxStatsMap,
  onClose,
  onTransferred,
}) => {
  const [fromBoxId, setFromBoxId] = useState(String(boxes[0]?.id ?? ''));
  const [toBoxId, setToBoxId] = useState(String(boxes[1]?.id ?? ''));
  const [amountStr, setAmountStr] = useState('');
  const [movementDateCairo, setMovementDateCairo] = useState(getCairoNow().cairoDisplay);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromBox = boxes.find((b) => String(b.id) === fromBoxId);
  const fromBalance = fromBox ? boxStatsMap.get(fromBox.id)?.balance || 0 : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fromBoxId || !toBoxId || fromBoxId === toBoxId) {
      setError('يرجى اختيار صندوقين مختلفين للتحويل.');
      return;
    }
    const amountPiasters = parseEgpToPiasters(amountStr);
    if (!Number.isFinite(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ تحويل صحيح أكبر من صفر.');
      return;
    }
    if (fromBox?.isLocked) {
      setError('الصندوق المحوَّل منه مقفل ضد السحب. يرجى فك القفل أولاً.');
      return;
    }
    if (amountPiasters > fromBalance) {
      setError(`رصيد الصندوق المحوَّل منه غير كافٍ. المتاح: ${formatPiasters(fromBalance)}.`);
      return;
    }

    setSaving(true);
    try {
      await api.transferBetweenSavingsBoxes({
        fromBoxId: Number(fromBoxId),
        toBoxId: Number(toBoxId),
        amountPiasters,
        movementDateCairo: movementDateCairo.trim() || getCairoNow().cairoDisplay,
        notes: notes.trim(),
      });
      onTransferred();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنفيذ التحويل بين الصناديق.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-indigo-700">
            <ArrowLeftRight className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-bold text-slate-900">تحويل بين صناديق التوفير</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">من صندوق *</label>
            <select
              value={fromBoxId}
              onChange={(e) => setFromBoxId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {boxes.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({formatPiasters(boxStatsMap.get(b.id)?.balance || 0)})
                  {b.isLocked ? ' · مقفل' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">إلى صندوق *</label>
            <select
              value={toBoxId}
              onChange={(e) => setToBoxId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {boxes.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({formatPiasters(boxStatsMap.get(b.id)?.balance || 0)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ (ج.م) *</label>
            <input
              type="text"
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">التاريخ والوقت</label>
            <input
              type="text"
              value={movementDateCairo}
              onChange={(e) => setMovementDateCairo(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: إعادة توزيع الادخار"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {saving ? 'جارٍ التحويل...' : 'تنفيذ التحويل'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Delete Box Modal ---------------- */

interface DeleteBoxModalProps {
  box: SavingsBox;
  movementCount: number;
  balance: number;
  onClose: () => void;
  onDeleted: () => void;
}

const DeleteBoxModal: React.FC<DeleteBoxModalProps> = ({
  box,
  movementCount,
  balance,
  onClose,
  onDeleted,
}) => {
  const [deleteMovements, setDeleteMovements] = useState(movementCount > 0);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    setError(null);
    setDeleting(true);
    try {
      await api.deleteSavingsBox(box.id, deleteMovements);
      onDeleted();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف الصندوق.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-700">
            <Trash2 className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-bold">تأكيد حذف صندوق التوفير</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">اسم الصندوق:</span>
              <span className="font-bold text-slate-900">{box.name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">الرصيد الحالي:</span>
              <span className="font-mono-num font-bold text-emerald-700">{formatPiasters(balance)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">عدد الحركات:</span>
              <span className="font-mono-num text-slate-800">{movementCount}</span>
            </div>
          </div>

          {movementCount > 0 && (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteMovements}
                onChange={(e) => setDeleteMovements(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-xs text-amber-950 leading-relaxed">
                حذف جميع الحركات المرتبطة بهذا الصندوق ({movementCount} حركة) نهائياً وإعادة احتساب الأرباح.
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              تراجع
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Delete Movement Modal ---------------- */

interface DeleteMovementModalProps {
  movement: SavingsMovement;
  onClose: () => void;
  onDeleted: () => void;
}

const DeleteMovementModal: React.FC<DeleteMovementModalProps> = ({ movement, onClose, onDeleted }) => {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    setError(null);
    setDeleting(true);
    try {
      await api.deleteSavingsMovement(movement.id);
      onDeleted();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف حركة التوفير.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-700">
            <Trash2 className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-bold">تأكيد حذف حركة التوفير</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">رقم الحركة:</span>
              <span className="font-mono-num font-bold text-slate-900">{movement.movementCode}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">الصندوق:</span>
              <span className="font-medium text-slate-800">{movement.boxName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">النوع والمبلغ:</span>
              <span
                className={`font-mono-num font-bold ${
                  movement.type === 'deposit' ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {movement.type === 'deposit' ? 'إيداع +' : 'سحب -'}
                {formatPiasters(movement.amountPiasters)}
              </span>
            </div>
            {movement.deductFromProfit && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">الأثر على الأرباح:</span>
                <span className="font-semibold text-amber-700">سيُعاد المبلغ للأرباح المستحقة</span>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            سيُعاد احتساب رصيد صندوق التوفير ونسب الإنجاز {movement.deductFromProfit ? 'وصافي الأرباح ' : ''}تلقائياً
            بعد حذف هذه الحركة.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              تراجع
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
