import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Coins,
  FileSearch,
  FileText,
  Gauge,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  NotebookPen,
  Pencil,
  PiggyBank,
  Plus,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuditLogView, SettingsAndBackupView } from './components/AuditAndSettingsView.tsx';
import { DashboardView, type NavTarget } from './components/DashboardView.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';
import { IncomingView } from './components/IncomingView.tsx';
import { LimitsView } from './components/LimitsView.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { MagdyStatementView } from './components/MagdyStatementView.tsx';
import { MonthlyProfitsView } from './components/MonthlyProfitsView.tsx';
import { OutgoingView } from './components/OutgoingView.tsx';
import { PersonalNotebookView } from './components/PersonalNotebookView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { ProfitsView } from './components/ProfitsView.tsx';
import { ReconciliationView } from './components/ReconciliationView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SavingsCelebrationOverlay, detectNewSavingsCelebrations, markCelebratedKeys, type SavingsCelebrationEvent } from './components/SavingsCelebrationOverlay.tsx';
import { SavingsView } from './components/SavingsView.tsx';
import { SupervisorsView } from './components/SupervisorsView.tsx';
import { CollectProfitModal, NewIncomingModal, NewOutgoingModal } from './components/TransactionModals.tsx';
import { LoginLogsModal, ProfileEditModal } from './components/UserAccountModals.tsx';
import { WalletsView } from './components/WalletsView.tsx';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { api, setActiveWorkspaceId, setAuthToken } from './lib/api.ts';
import { runDailyBackupIfDue } from './lib/autoDailyBackup.ts';
import { auth, db } from './lib/firebase.ts';
import type { PrintableReportData } from './lib/exportUtils.ts';
import { computeDirectionLimitReport } from './shared/limits.ts';
import { formatPiasters, getCairoNow } from './shared/money.ts';
import { ALL_PERMISSION_KEYS, type PermissionKey } from './shared/permissions.ts';
import { userHasPermission } from './shared/permissions_client.ts';
import type {
  AppSettings,
  AuthUser,
  DashboardSummary,
  IncomingTransaction,
  OutgoingTransaction,
  ProfitCollection,
  RecipientRecord,
  ReconciliationAdjustment,
  SavingsBox,
  SavingsMovement,
  WalletRecord,
} from './shared/types.ts';

const EMPTY_SUMMARY: DashboardSummary = {
  totalOpeningBalancePiasters: 0,
  totalIncomingPiasters: 0,
  totalOutgoingPiasters: 0,
  totalOutgoingBankFeesPiasters: 0,
  totalOutgoingBankFeesFromBalancePiasters: 0,
  totalOutgoingBankFeesFromProfitPiasters: 0,
  totalAdjustmentsPiasters: 0,
  availableBookBalancePiasters: 0,
  netAvailableAfterProfitPiasters: 0,
  grossProfitDuePiasters: 0,
  totalProfitDuePiasters: 0,
  totalIncomingBankFeesPiasters: 0,
  totalBankFeesPiasters: 0,
  netProfitAfterBankFeesPiasters: 0,
  totalProfitCollectedPiasters: 0,
  totalSavingsDeductedFromProfitPiasters: 0,
  uncollectedProfitPiasters: 0,
  overCollectedWarning: false,
  incomingCount: 0,
  outgoingCount: 0,
  pendingIncomingCount: 0,
  pendingOutgoingCount: 0,
  pendingAdjustmentsCount: 0,
  profitStats: {
    todayProfitPiasters: 0,
    monthProfitPiasters: 0,
    yearProfitPiasters: 0,
    percentageCount: 0,
    fixedCount: 0,
    noneCount: 0,
  },
};

const PAGE_ORDER: NavTarget['page'][] = [
  'dashboard',
  'incoming',
  'outgoing',
  'profits',
  'monthly_profits',
  'savings',
  'wallets',
  'limits',
  'reconciliation',
  'reports',
  'magdy_statement',
  'notebook',
  'supervisors',
  'audit',
  'settings',
];

const VALID_PERM_SET = new Set<string>(ALL_PERMISSION_KEYS);

function isMagdyOnlyUser(u: AuthUser | null | undefined): boolean {
  if (!u || u.isSuperAdmin || u.isBranchOwner) return false;
  return u.permissions.length > 0 && u.permissions.every((p) => p === 'view.magdy_statement');
}

function isPageVisibleForUser(u: AuthUser, page: NavTarget['page']): boolean {
  switch (page) {
    case 'dashboard':
      return userHasPermission(u, 'view.dashboard');
    case 'incoming':
      return userHasPermission(u, 'view.incoming');
    case 'outgoing':
      return userHasPermission(u, 'view.outgoing');
    case 'profits':
      return userHasPermission(u, 'view.profits');
    case 'monthly_profits':
      return userHasPermission(u, 'view.profits') && userHasPermission(u, 'fin.profits.view_totals');
    case 'savings':
      return (
        u.isSuperAdmin ||
        Boolean(u.isBranchOwner) ||
        userHasPermission(u, 'view.profits') ||
        userHasPermission(u, 'view.dashboard') ||
        userHasPermission(u, 'view.wallets')
      );
    case 'wallets':
      return userHasPermission(u, 'view.wallets');
    case 'limits':
      return userHasPermission(u, 'view.incoming') || userHasPermission(u, 'view.outgoing');
    case 'reconciliation':
      return (
        userHasPermission(u, 'view.reconciliation') ||
        userHasPermission(u, 'fin.reversal.create') ||
        userHasPermission(u, 'fin.adjustment.approve')
      );
    case 'reports':
      return userHasPermission(u, 'view.reports');
    case 'magdy_statement':
      return (
        userHasPermission(u, 'view.magdy_statement') ||
        userHasPermission(u, 'view.incoming') ||
        userHasPermission(u, 'view.outgoing')
      );
    case 'notebook':
      return !isMagdyOnlyUser(u);
    case 'supervisors':
      return (u.isSuperAdmin && u.accountScope === 'shared_main') || Boolean(u.isBranchOwner);
    case 'audit':
      return userHasPermission(u, 'view.audit');
    case 'settings':
      return u.isSuperAdmin && u.accountScope === 'shared_main';
    default:
      return false;
  }
}

function getDefaultNavForUser(u: AuthUser): NavTarget {
  const firstVisible = PAGE_ORDER.find((page) => isPageVisibleForUser(u, page));
  return { page: firstVisible ?? 'dashboard' } as NavTarget;
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authConnectionError, setAuthConnectionError] = useState<string | null>(null);
  const [authRetryTick, setAuthRetryTick] = useState(0);
  const [fbUid, setFbUid] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [nav, setNav] = useState<NavTarget>({ page: 'dashboard' });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [summary, setSummary] = useState<DashboardSummary>(EMPTY_SUMMARY);
  const [canViewProfitTotals, setCanViewProfitTotals] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({
    defaultProfitPercentThousandths: 2500,
    dualApprovalEnabled: false,
    roundingRuleDoc: '',
  });
  const [wallets, setWallets] = useState<WalletRecord[]>([]);
  const [incoming, setIncoming] = useState<IncomingTransaction[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingTransaction[]>([]);
  const [collections, setCollections] = useState<ProfitCollection[]>([]);
  const [recipients, setRecipients] = useState<RecipientRecord[]>([]);
  const [adjustments, setAdjustments] = useState<ReconciliationAdjustment[]>([]);
  const [savingsBoxes, setSavingsBoxes] = useState<SavingsBox[]>([]);
  const [savingsMovements, setSavingsMovements] = useState<SavingsMovement[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [showNewIncoming, setShowNewIncoming] = useState(false);
  const [showNewOutgoing, setShowNewOutgoing] = useState(false);
  const [showCollectProfit, setShowCollectProfit] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showLoginLogsModal, setShowLoginLogsModal] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [printReport, setPrintReport] = useState<PrintableReportData | null>(null);
  const [inspectedBranch, setInspectedBranch] = useState<AuthUser | null>(null);
  const [celebrationQueue, setCelebrationQueue] = useState<SavingsCelebrationEvent[]>([]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setAuthConnectionError(null);
        setActiveWorkspaceId(null);
        setInspectedBranch(null);
        setAuthToken(null);
        setFbUid(null);
        setUser(null);
        setAuthChecking(false);
        return;
      }
      try {
        setAuthConnectionError(null);
        setActiveWorkspaceId(null);
        setInspectedBranch(null);
        setAuthToken(fbUser.uid);
        const res = await api.me();
        if (!active) return;
        setFbUid(fbUser.uid);
        setUser(res.user);
        setNav(getDefaultNavForUser(res.user));
      } catch (err: any) {
        if (!active) return;
        const errCode = String(err?.code || '').toLowerCase();
        const errMsg = String(err?.message || '').toLowerCase();
        const isOffline =
          errCode === 'unavailable' ||
          errCode === 'auth/network-request-failed' ||
          err?.status === 503 ||
          errMsg.includes('offline') ||
          errMsg.includes('unavailable') ||
          errMsg.includes('network-request-failed') ||
          errMsg.includes('fetching auth token failed') ||
          errMsg.includes('could not reach cloud firestore');
        if (isOffline) {
          setAuthConnectionError(
            err?.message || 'تعذر الاتصال بقاعدة البيانات السحابية حالياً. يرجى التحقق من اتصال الإنترنت ثم إعادة المحاولة.'
          );
        } else {
          setAuthToken(null);
          setFbUid(null);
          setUser(null);
        }
      } finally {
        if (active) setAuthChecking(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [authRetryTick]);

  // Live-sync current user's permissions and active status when updated by the Super Admin
  useEffect(() => {
    if (!fbUid) return;
    const userRef = doc(db, 'users', fbUid);
    const unsubscribe = onSnapshot(
      userRef,
      (snap) => {
        if (!snap.exists()) {
          void signOut(auth).catch(() => {});
          setActiveWorkspaceId(null);
          setInspectedBranch(null);
          setAuthToken(null);
          setFbUid(null);
          setUser(null);
          return;
        }
        const d = snap.data() as Record<string, unknown>;
        const isActive = Boolean(d.isActive);
        if (!isActive) {
          void signOut(auth).catch(() => {});
          setActiveWorkspaceId(null);
          setInspectedBranch(null);
          setAuthToken(null);
          setFbUid(null);
          setUser(null);
          return;
        }
        const isSuperAdmin = Boolean(d.isSuperAdmin);
        const nextPerms: PermissionKey[] = isSuperAdmin
          ? [...ALL_PERMISSION_KEYS]
          : Array.isArray(d.permissions)
          ? (d.permissions.filter((p): p is PermissionKey => typeof p === 'string' && VALID_PERM_SET.has(p)))
          : [];
        const nextMustChange = Boolean(d.mustChangePassword);
        const nextFullName = String(d.fullName || '');
        const nextScope = d.accountScope === 'isolated_branch' ? 'isolated_branch' : 'shared_main';

        setUser((prev) => {
          if (!prev) return prev;
          const prevKey = JSON.stringify([prev.isSuperAdmin, prev.mustChangePassword, prev.fullName, prev.accountScope, [...prev.permissions].sort()]);
          const nextKey = JSON.stringify([isSuperAdmin, nextMustChange, nextFullName, nextScope, [...nextPerms].sort()]);
          if (prevKey === nextKey) return prev;
          return {
            ...prev,
            isSuperAdmin,
            mustChangePassword: nextMustChange,
            fullName: nextFullName,
            accountScope: nextScope,
            permissions: nextPerms,
          };
        });
      },
      () => {
        // Ignore transient snapshot errors; explicit API calls still enforce permissions
      }
    );
    return () => unsubscribe();
  }, [fbUid]);

  const loadWorkspaceData = useCallback(async (activeUser: AuthUser) => {
    if (activeUser.mustChangePassword) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const tasks: Promise<void>[] = [];

      const magdyOnly = isMagdyOnlyUser(activeUser);
      if (!magdyOnly) {
        tasks.push(
          api.getSettings().then((r) => setSettings(r.settings)).catch(() => {})
        );
      }

      const canFetchDashboard = userHasPermission(activeUser, 'view.dashboard');
      const canFetchMagdy = userHasPermission(activeUser, 'view.magdy_statement');
      const canFetchWallets =
        userHasPermission(activeUser, 'view.wallets') ||
        userHasPermission(activeUser, 'view.reconciliation') ||
        userHasPermission(activeUser, 'fin.reversal.create') ||
        userHasPermission(activeUser, 'fin.adjustment.approve') ||
        userHasPermission(activeUser, 'op.incoming.create') ||
        userHasPermission(activeUser, 'op.outgoing.create') ||
        userHasPermission(activeUser, 'op.profit.collect') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMagdy;
      const canFetchIncoming =
        userHasPermission(activeUser, 'view.incoming') ||
        userHasPermission(activeUser, 'view.profits') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMagdy;
      const canFetchOutgoing =
        userHasPermission(activeUser, 'view.outgoing') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMagdy;
      const canFetchProfits =
        userHasPermission(activeUser, 'view.profits') ||
        userHasPermission(activeUser, 'view.reports') ||
        userHasPermission(activeUser, 'fin.profits.view_totals');
      const canFetchRecipients =
        userHasPermission(activeUser, 'view.incoming') ||
        userHasPermission(activeUser, 'op.incoming.create') ||
        userHasPermission(activeUser, 'view.outgoing') ||
        userHasPermission(activeUser, 'op.outgoing.create') ||
        userHasPermission(activeUser, 'view.reports');
      const canFetchAdjustments =
        userHasPermission(activeUser, 'view.wallets') ||
        userHasPermission(activeUser, 'view.reconciliation') ||
        userHasPermission(activeUser, 'view.reports') ||
        userHasPermission(activeUser, 'fin.reversal.create') ||
        userHasPermission(activeUser, 'fin.adjustment.approve');

      if (canFetchDashboard) {
        tasks.push(
          api.dashboard().then((r) => {
            setSummary(r.summary);
            setCanViewProfitTotals(r.canViewProfitTotals);
            setSettings(r.settings);
          })
        );
      } else if (!canFetchProfits) {
        setSummary(EMPTY_SUMMARY);
        setCanViewProfitTotals(false);
      }

      if (canFetchWallets) {
        tasks.push(api.listWallets().then((r) => setWallets(r.wallets)));
      } else {
        setWallets([]);
      }

      if (canFetchIncoming) {
        tasks.push(api.listIncoming().then((r) => setIncoming(r.transactions)));
      } else {
        setIncoming([]);
      }

      if (canFetchOutgoing) {
        tasks.push(api.listOutgoing().then((r) => setOutgoing(r.transactions)));
      } else if (!canFetchProfits) {
        setOutgoing([]);
      }

      if (canFetchProfits) {
        tasks.push(
          api.listProfits().then((r) => {
            setOutgoing(r.outgoing);
            setCollections(r.collections);
            setSummary(r.summary);
            setCanViewProfitTotals(r.canViewTotals);
          })
        );
      } else {
        setCollections([]);
      }

      if (canFetchRecipients) {
        tasks.push(api.listRecipients().then((r) => setRecipients(r.recipients)));
      } else {
        setRecipients([]);
      }

      if (canFetchAdjustments) {
        tasks.push(api.listAdjustments().then((r) => setAdjustments(r.adjustments)));
      } else {
        setAdjustments([]);
      }

      if (isPageVisibleForUser(activeUser, 'savings')) {
        tasks.push(
          api.listSavings().then((r) => {
            setSavingsBoxes(r.boxes);
            setSavingsMovements(r.movements);
          })
        );
      } else {
        setSavingsBoxes([]);
        setSavingsMovements([]);
      }

      await Promise.all(tasks);
    } catch (err: any) {
      setDataError(err?.message || 'تعذر تحميل البيانات المحاسبية، يرجى إعادة المحاولة.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    if (!isPageVisibleForUser(user, nav.page)) {
      const fallback = getDefaultNavForUser(user);
      if (fallback.page !== nav.page) {
        setNav(fallback);
      }
    }
    if (!userHasPermission(user, 'op.incoming.create')) setShowNewIncoming(false);
    if (!userHasPermission(user, 'op.outgoing.create')) setShowNewOutgoing(false);
    if (!userHasPermission(user, 'op.profit.collect')) setShowCollectProfit(false);
  }, [user, nav.page]);

  useEffect(() => {
    if (user && !user.mustChangePassword) {
      loadWorkspaceData(user);
    }
  }, [user, loadWorkspaceData]);

  // Automatic rolling daily backup: runs once per Cairo day (at 12:00 AM Cairo rollover or on open)
  // and deletes/replaces the previous day's stored backup automatically.
  const activeWsIdForBackup = inspectedBranch ? inspectedBranch.workspaceId : user?.workspaceId ?? null;
  const canRunAutoDailyBackup = Boolean(
    user &&
      !user.mustChangePassword &&
      user.accountScope === 'shared_main' &&
      user.isSuperAdmin &&
      userHasPermission(user, 'admin.backups') &&
      activeWsIdForBackup !== null
  );

  useEffect(() => {
    if (!canRunAutoDailyBackup || activeWsIdForBackup === null) return;
    let cancelled = false;
    const triggerCheck = () => {
      if (cancelled) return;
      void runDailyBackupIfDue(activeWsIdForBackup, () => api.exportBackup());
    };
    const initialTimer = window.setTimeout(triggerCheck, 2500);
    const intervalId = window.setInterval(triggerCheck, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerCheck();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [canRunAutoDailyBackup, activeWsIdForBackup]);

  // Detect newly completed monthly or overall savings goals across the app
  const activeWsIdForSavings = inspectedBranch ? inspectedBranch.workspaceId : user?.workspaceId ?? null;
  useEffect(() => {
    if (!user || user.mustChangePassword || loadingData || activeWsIdForSavings === null) return;
    if (savingsBoxes.length === 0) return;
    const currentMonthKey = getCairoNow().cairoDate.slice(0, 7);
    const newlyAchieved = detectNewSavingsCelebrations(
      activeWsIdForSavings,
      savingsBoxes,
      savingsMovements,
      currentMonthKey
    );
    if (newlyAchieved.length > 0) {
      markCelebratedKeys(
        activeWsIdForSavings,
        newlyAchieved.map((e) => e.key)
      );
      setCelebrationQueue((prev) => {
        const existing = new Set(prev.map((p) => p.key));
        const additions = newlyAchieved.filter((e) => !existing.has(e.key));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    }
  }, [user, loadingData, activeWsIdForSavings, savingsBoxes, savingsMovements]);

  const handleAuthenticated = (loggedUser: AuthUser) => {
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
    setFbUid(auth.currentUser?.uid ?? null);
    setUser(loggedUser);
    if (!loggedUser.mustChangePassword) {
      setNav(getDefaultNavForUser(loggedUser));
    }
  };

  const handleInspectBranch = (branchUser: AuthUser) => {
    setActiveWorkspaceId(branchUser.workspaceId);
    setInspectedBranch(branchUser);
    setNav({ page: 'dashboard' });
    if (user) loadWorkspaceData(user);
  };

  const handleExitBranchInspection = () => {
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
    setNav({ page: 'dashboard' });
    if (user) loadWorkspaceData(user);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setShowProfileModal(false);
    setShowLoginLogsModal(false);
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
    setAuthToken(null);
    setFbUid(null);
    setUser(null);
    setWallets([]);
    setIncoming([]);
    setOutgoing([]);
    setCollections([]);
    setRecipients([]);
    setAdjustments([]);
    setSavingsBoxes([]);
    setSavingsMovements([]);
  };

  const handlePrintReport = (report: PrintableReportData) => {
    setPrintReport(report);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const todayCairoStr = getCairoNow().cairoDate;
  const limitAlertsBadge = useMemo(() => {
    if (!user) return { count: 0, hasExceeded: false };
    const canInc = userHasPermission(user, 'view.incoming');
    const canOut = userHasPermission(user, 'view.outgoing');
    if (!canInc && !canOut) return { count: 0, hasExceeded: false };
    let count = 0;
    let hasExceeded = false;
    if (canOut) {
      const r = computeDirectionLimitReport({
        direction: 'send',
        incoming,
        outgoing,
        wallets,
        targetDateCairo: todayCairoStr,
      });
      for (const w of r.wallets) {
        if (w.status === 'warning' || w.status === 'exceeded') {
          count += 1;
          if (w.status === 'exceeded') hasExceeded = true;
        }
      }
    }
    if (canInc) {
      const r = computeDirectionLimitReport({
        direction: 'receive',
        incoming,
        outgoing,
        wallets,
        targetDateCairo: todayCairoStr,
      });
      for (const w of r.wallets) {
        if (w.status === 'warning' || w.status === 'exceeded') {
          count += 1;
          if (w.status === 'exceeded') hasExceeded = true;
        }
      }
    }
    return { count, hasExceeded };
  }, [user, incoming, outgoing, wallets, todayCairoStr]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-600">
        جارٍ التحقق من الجلسة والاتصال بقاعدة البيانات...
      </div>
    );
  }

  if (authConnectionError && !user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-4 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-slate-900">تعذر الاتصال بقاعدة البيانات</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{authConnectionError}</p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setAuthConnectionError(null);
                setAuthChecking(true);
                setAuthRetryTick((n) => n + 1);
              }}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthConnectionError(null);
                void handleLogout();
              }}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
            >
              صفحة الدخول
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user || user.mustChangePassword) {
    return <LoginScreen onAuthenticated={handleAuthenticated} mustChangeUser={user?.mustChangePassword ? user : null} />;
  }

  const navItems: {
    page: NavTarget['page'];
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
    badgeCount?: number;
    badgeTone?: 'emerald' | 'rose' | 'amber';
  }[] = [
    { page: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, visible: isPageVisibleForUser(user, 'dashboard') },
    {
      page: 'incoming',
      label: 'تفاصيل الوارد',
      icon: ArrowDownLeft,
      visible: isPageVisibleForUser(user, 'incoming'),
      badgeCount: summary.pendingIncomingCount,
      badgeTone: 'emerald',
    },
    {
      page: 'outgoing',
      label: 'تفاصيل الصادر',
      icon: ArrowUpRight,
      visible: isPageVisibleForUser(user, 'outgoing'),
      badgeCount: summary.pendingOutgoingCount,
      badgeTone: 'rose',
    },
    {
      page: 'profits',
      label: 'الأرباح والتحصيل',
      icon: Coins,
      visible: isPageVisibleForUser(user, 'profits'),
      badgeCount: summary.overCollectedWarning ? 1 : 0,
      badgeTone: 'amber',
    },
    { page: 'monthly_profits', label: 'الأرباح الشهرية', icon: CalendarDays, visible: isPageVisibleForUser(user, 'monthly_profits') },
    { page: 'savings', label: 'صندوق التوفير', icon: PiggyBank, visible: isPageVisibleForUser(user, 'savings') },
    { page: 'wallets', label: 'المحافظ والحسابات', icon: Wallet, visible: isPageVisibleForUser(user, 'wallets') },
    {
      page: 'limits',
      label: 'الحدود',
      icon: Gauge,
      visible: isPageVisibleForUser(user, 'limits'),
      badgeCount: limitAlertsBadge.count,
      badgeTone: limitAlertsBadge.hasExceeded ? 'rose' : 'amber',
    },
    {
      page: 'reconciliation',
      label: 'المطابقة والتسويات',
      icon: Scale,
      visible: isPageVisibleForUser(user, 'reconciliation'),
      badgeCount: summary.pendingAdjustmentsCount,
      badgeTone: 'amber',
    },
    { page: 'reports', label: 'التقارير والتصدير', icon: BarChart3, visible: isPageVisibleForUser(user, 'reports') },
    { page: 'magdy_statement', label: 'بيان مجدي', icon: FileText, visible: isPageVisibleForUser(user, 'magdy_statement') },
    { page: 'notebook', label: 'مفكرتي', icon: NotebookPen, visible: isPageVisibleForUser(user, 'notebook') },
    { page: 'supervisors', label: 'إدارة المشرفين', icon: Users, visible: isPageVisibleForUser(user, 'supervisors') },
    { page: 'audit', label: 'سجل التدقيق', icon: FileSearch, visible: isPageVisibleForUser(user, 'audit') },
    { page: 'settings', label: 'الإعدادات والنسخ', icon: Settings, visible: isPageVisibleForUser(user, 'settings') },
  ];

  const visibleNavItems = navItems.filter((item) => item.visible);
  const totalSidebarAlerts = visibleNavItems.reduce((acc, item) => acc + (item.badgeCount || 0), 0);
  const getBadgeClasses = (tone: 'emerald' | 'rose' | 'amber' | undefined, active: boolean) => {
    if (active) return 'bg-white/20 text-white';
    if (tone === 'rose') return 'bg-rose-100 text-rose-700';
    if (tone === 'emerald') return 'bg-emerald-100 text-emerald-700';
    return 'bg-amber-100 text-amber-800';
  };
  const currentPageAllowed = isPageVisibleForUser(user, nav.page);
  const currentTitle = currentPageAllowed ? navItems.find((n) => n.page === nav.page)?.label || 'تحويلات' : 'تحويلات';

  const magdyOnly = isMagdyOnlyUser(user);
  const canAddIncoming = userHasPermission(user, 'op.incoming.create');
  const canAddOutgoing = userHasPermission(user, 'op.outgoing.create');
  const canCollectProfit = userHasPermission(user, 'op.profit.collect');
  const canOpenFullAudit = isPageVisibleForUser(user, 'audit');
  const displayName = (user.fullName || '').trim() || user.username;
  const monogram = Array.from(displayName)[0]?.toUpperCase() || 'م';
  const roleLabel = user.isSuperAdmin
    ? 'مرحباً بك · المدير العام'
    : user.isBranchOwner
    ? 'مرحباً بك · حساب فرعي مستقل'
    : 'مرحباً بك · مشرف فرعي';

  const navigateTo = (target: NavTarget) => {
    if (!isPageVisibleForUser(user, target.page)) return;
    setNav(target);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Main Screen UI (hidden when printing) */}
      <div className="no-print flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-white border-l border-slate-200 shrink-0">
          <div className="px-5 py-5 border-b border-slate-200 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-lg font-bold text-slate-900 leading-tight">{magdyOnly ? 'بيان مجدي' : 'تحويلات'}</div>
              <div className="text-xs text-slate-500">{magdyOnly ? 'عرض وتصدير فقط' : 'الإدارة المحاسبية'}</div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = nav.page === item.page;
              return (
                <button
                  key={item.page}
                  onClick={() => navigateTo({ page: item.page } as NavTarget)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badgeCount && item.badgeCount > 0 ? (
                    <span
                      className={`px-1.5 py-0.5 text-[11px] font-bold font-mono-num rounded-md leading-none shrink-0 ${getBadgeClasses(
                        item.badgeTone,
                        active
                      )}`}
                    >
                      {item.badgeCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200 space-y-3">
            {!magdyOnly && (
              <button
                type="button"
                onClick={() => setShowProfileModal(true)}
                title="تعديل الاسم الشخصي وكلمة المرور"
                className="w-full text-right text-xs rounded-lg px-2.5 py-2 border border-transparent hover:border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer group"
              >
                <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                  <span className="truncate">{displayName}</span>
                  <Pencil className="w-3 h-3 text-slate-400 group-hover:text-slate-700 shrink-0" />
                </div>
                <div className="text-slate-500 mt-0.5 truncate">
                  <span className="font-mono-num">{user.username}</span> ·{' '}
                  {user.isSuperAdmin
                    ? 'المدير العام'
                    : user.isBranchOwner
                    ? 'حساب فرعي مستقل'
                    : visibleNavItems.length === 0
                    ? 'لا توجد أقسام متاحة'
                    : `${visibleNavItems.length} أقسام متاحة`}
                </div>
              </button>
            )}
            <PWAInstallButton />
            <button
              onClick={handleLogout}
              className="w-full px-3 py-2 text-xs font-medium text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-lg flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-72 bg-white h-full flex flex-col z-10 shadow-xl">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <span className="text-lg font-bold text-slate-900">{magdyOnly ? 'بيان مجدي' : 'تحويلات'}</span>
                <button onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = nav.page === item.page;
                  return (
                    <button
                      key={item.page}
                      onClick={() => navigateTo({ page: item.page } as NavTarget)}
                      className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badgeCount && item.badgeCount > 0 ? (
                        <span
                          className={`px-1.5 py-0.5 text-[11px] font-bold font-mono-num rounded-md leading-none shrink-0 ${getBadgeClasses(
                            item.badgeTone,
                            active
                          )}`}
                        >
                          {item.badgeCount}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-slate-200 space-y-2.5">
                <PWAInstallButton />
                <button
                  onClick={handleLogout}
                  className="w-full px-3 py-2 text-xs font-medium text-rose-700 border border-rose-200 rounded-lg flex items-center justify-center gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>تسجيل الخروج</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="relative lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
                aria-label="القائمة"
              >
                <Menu className="w-5 h-5" />
                {totalSidebarAlerts > 0 && (
                  <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
                )}
              </button>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{currentTitle}</h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!magdyOnly && (
                <button
                  type="button"
                  onClick={() => setShowGlobalSearch(true)}
                  className="px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  title="بحث سريع في جميع العمليات والمحافظ والعملاء"
                  aria-label="بحث سريع"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">بحث سريع</span>
                </button>
              )}
              {canAddIncoming && (
                <button
                  onClick={() => setShowNewIncoming(true)}
                  className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>وارد جديد</span>
                </button>
              )}
              {canAddOutgoing && (
                <button
                  onClick={() => setShowNewOutgoing(true)}
                  className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>صادر جديد</span>
                </button>
              )}
              {canCollectProfit && (
                <button
                  onClick={() => setShowCollectProfit(true)}
                  className="hidden sm:flex px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Coins className="w-3.5 h-3.5" />
                  <span>تحصيل ربح</span>
                </button>
              )}
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
            {/* Top Executive Header Bar */}
            {magdyOnly ? (
              <section
                aria-label="بيان مجدي"
                className="relative overflow-hidden rounded-2xl bg-gradient-to-l from-slate-950 via-slate-900 to-slate-800 border border-slate-800 px-5 sm:px-7 py-4 sm:py-5 text-white shadow-sm"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-l from-transparent via-amber-400/75 to-transparent"
                />
                <div className="relative flex items-center justify-between gap-4">
                  <h2 className="font-display text-2xl sm:text-3xl font-black text-white leading-tight">
                    بيان مجدي
                  </h2>
                  <button
                    type="button"
                    onClick={handleLogout}
                    title="تسجيل الخروج"
                    aria-label="تسجيل الخروج"
                    className="min-w-[44px] min-h-[44px] p-2.5 text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-600 border border-rose-400/30 hover:border-rose-500 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                  >
                    <LogOut className="w-[18px] h-[18px]" />
                  </button>
                </div>
              </section>
            ) : (
              <section
                aria-label="حساب المستخدم الحالي"
                className="relative overflow-hidden rounded-2xl bg-gradient-to-l from-slate-950 via-slate-900 to-slate-800 border border-slate-800 px-4 sm:px-7 py-4 sm:py-5 text-white shadow-sm"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-l from-transparent via-amber-400/75 to-transparent"
                />
                <div className="relative flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-5">
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    title="اضغط لتعديل الاسم الشخصي وكلمة المرور"
                    className="group flex items-center gap-3.5 sm:gap-4 min-w-[200px] sm:min-w-0 flex-1 text-right rounded-xl -m-1.5 p-1.5 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 transition-colors cursor-pointer"
                  >
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-amber-400/15 border border-amber-300/35 group-hover:bg-amber-400/20 group-hover:border-amber-300/60 text-amber-200 font-display font-extrabold text-xl sm:text-2xl flex items-center justify-center shrink-0 transition-colors">
                      {monogram}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] sm:text-xs font-medium text-amber-200/90 leading-snug truncate">
                        {roleLabel}
                      </div>
                      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 mt-0.5">
                        <span className="font-display text-2xl sm:text-3xl lg:text-[34px] font-black text-white leading-tight truncate">
                          {displayName}
                        </span>
                        <Pencil className="w-4 h-4 text-slate-400 group-hover:text-amber-300 transition-colors shrink-0" />
                      </div>
                      <div className="text-[11px] sm:text-xs text-slate-400 group-hover:text-slate-300 transition-colors mt-0.5 truncate">
                        <span className="font-mono-num">@{user.username}</span> · اضغط لتعديل الاسم وكلمة المرور
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0 mr-auto">
                    {canViewProfitTotals && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isPageVisibleForUser(user, 'profits')) {
                            navigateTo({ page: 'profits', tab: 'ledger' });
                          }
                        }}
                        className={`min-h-[44px] px-3 sm:px-3.5 py-2 rounded-xl border font-mono-num text-sm sm:text-base font-extrabold whitespace-nowrap shrink-0 transition-colors ${
                          isPageVisibleForUser(user, 'profits') ? 'cursor-pointer hover:bg-amber-400/20' : 'cursor-default'
                        } ${
                          summary.uncollectedProfitPiasters < 0
                            ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                            : 'bg-amber-400/10 border-amber-300/30 text-emerald-300'
                        }`}
                      >
                        {formatPiasters(summary.uncollectedProfitPiasters)}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowLoginLogsModal(true)}
                      className="min-h-[44px] px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-slate-100 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
                    >
                      <History className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>سجلات الدخول</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      title="تسجيل الخروج"
                      aria-label="تسجيل الخروج"
                      className="min-w-[44px] min-h-[44px] p-2.5 text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-600 border border-rose-400/30 hover:border-rose-500 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                    >
                      <LogOut className="w-[18px] h-[18px]" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {inspectedBranch && (
              <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="text-indigo-950">
                  أنت تستعرض الآن الحساب الفرعي المستقل للمشرف:{' '}
                  <strong>
                    {inspectedBranch.fullName} ({inspectedBranch.username})
                  </strong>{' '}
                  — أرصدة وحركات هذا الحساب معزولة تماماً عن الحساب الأصلي للمدير العام.
                </div>
                <button
                  onClick={handleExitBranchInspection}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer"
                >
                  العودة للحساب الرئيسي للمدير العام
                </button>
              </div>
            )}

            {dataError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3 text-sm text-rose-800">
                <span>{dataError}</span>
                <button
                  onClick={() => loadWorkspaceData(user)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
                >
                  إعادة تحميل البيانات
                </button>
              </div>
            )}

            {loadingData && wallets.length === 0 && incoming.length === 0 && visibleNavItems.length > 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">جارٍ تحميل البيانات المحاسبية...</div>
            ) : visibleNavItems.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto my-8 space-y-3">
                <div className="w-11 h-11 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
                  <Lock className="w-5 h-5" />
                </div>
                <h2 className="text-base font-bold text-slate-900">لا توجد أقسام متاحة لحسابك حالياً</h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  {user.accountScope === 'isolated_branch' && !user.isBranchOwner
                    ? 'جميع الأقسام محجوبة عن هذا الحساب في الوقت الحالي. يرجى التواصل مع مدير الحساب لتفعيل صلاحيات المشاهدة أو التعديل المطلوبة.'
                    : 'جميع الأقسام محجوبة عن هذا الحساب في الوقت الحالي. يرجى التواصل مع المدير العام لتفعيل صلاحيات المشاهدة أو التعديل المطلوبة.'}
                </p>
              </div>
            ) : !currentPageAllowed ? (
              <div className="py-16 text-center text-sm text-slate-500">جارٍ التحويل إلى القسم المتاح...</div>
            ) : (
              <>
                {nav.page === 'dashboard' && (
                  <DashboardView
                    user={user}
                    summary={summary}
                    canViewProfitTotals={canViewProfitTotals}
                    wallets={wallets}
                    incoming={incoming}
                    outgoing={outgoing}
                    savingsBoxes={savingsBoxes}
                    savingsMovements={savingsMovements}
                    onNavigate={navigateTo}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'incoming' && (
                  <IncomingView
                    user={user}
                    transactions={incoming}
                    wallets={wallets}
                    initialStatusFilter={nav.statusFilter}
                    onOpenNewIncoming={() => setShowNewIncoming(true)}
                    onRefresh={() => loadWorkspaceData(user)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'outgoing' && (
                  <OutgoingView
                    user={user}
                    transactions={outgoing}
                    wallets={wallets}
                    initialStatusFilter={nav.statusFilter}
                    onOpenNewOutgoing={() => setShowNewOutgoing(true)}
                    onRefresh={() => loadWorkspaceData(user)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'profits' && (
                  <ProfitsView
                    user={user}
                    summary={summary}
                    incoming={incoming}
                    outgoing={outgoing}
                    collections={collections}
                    wallets={wallets}
                    canViewTotals={canViewProfitTotals}
                    initialTab={nav.tab}
                    onOpenCollectProfit={() => setShowCollectProfit(true)}
                    onRefresh={() => loadWorkspaceData(user)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'monthly_profits' && (
                  <MonthlyProfitsView
                    incoming={incoming}
                    outgoing={outgoing}
                    collections={collections}
                    savingsMovements={savingsMovements}
                    wallets={wallets}
                    canViewTotals={canViewProfitTotals}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'savings' && (
                  <SavingsView
                    user={user}
                    boxes={savingsBoxes}
                    movements={savingsMovements}
                    wallets={wallets}
                    summary={summary}
                    canViewProfitTotals={canViewProfitTotals}
                    onRefresh={() => loadWorkspaceData(user)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'wallets' && (
                  <WalletsView
                    user={user}
                    wallets={wallets}
                    incoming={incoming}
                    outgoing={outgoing}
                    adjustments={adjustments}
                    initialSelectedWalletId={nav.selectedWalletId}
                    onRefresh={() => loadWorkspaceData(user)}
                  />
                )}

                {nav.page === 'limits' && (
                  <LimitsView
                    user={user}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    canViewProfitTotals={canViewProfitTotals}
                    initialDirection={nav.direction}
                    onRefresh={() => loadWorkspaceData(user)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'reconciliation' && (
                  <ReconciliationView
                    user={user}
                    wallets={wallets}
                    adjustments={adjustments}
                    settings={settings}
                    onRefresh={() => loadWorkspaceData(user)}
                  />
                )}

                {nav.page === 'reports' && (
                  <ReportsView
                    incoming={incoming}
                    outgoing={outgoing}
                    collections={collections}
                    wallets={wallets}
                    recipients={recipients}
                    adjustments={adjustments}
                    savingsMovements={savingsMovements}
                    canViewProfitTotals={canViewProfitTotals}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'magdy_statement' && (
                  <MagdyStatementView
                    user={user}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'notebook' && (
                  <PersonalNotebookView onPrintReport={handlePrintReport} />
                )}

                {nav.page === 'supervisors' && (
                  <SupervisorsView currentUser={user} onInspectBranch={handleInspectBranch} />
                )}

                {nav.page === 'audit' && (
                  <AuditLogView
                    key={inspectedBranch?.workspaceId ?? user.workspaceId}
                    workspaceId={inspectedBranch?.workspaceId ?? user.workspaceId}
                    user={user}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    collections={collections}
                    adjustments={adjustments}
                    savingsBoxes={savingsBoxes}
                    savingsMovements={savingsMovements}
                    summary={summary}
                    canViewProfitTotals={canViewProfitTotals}
                    onRefresh={() => loadWorkspaceData(user)}
                    onNavigate={navigateTo}
                  />
                )}

                {nav.page === 'settings' && (
                  <SettingsAndBackupView
                    workspaceId={inspectedBranch ? inspectedBranch.workspaceId : user.workspaceId}
                    user={user}
                    settings={settings}
                    onRefresh={() => loadWorkspaceData(user)}
                    onUserRestored={(restored) => setUser(restored)}
                  />
                )}
              </>
            )}
          </main>
        </div>
      </div>

      {/* Transaction Modals */}
      {showNewIncoming && canAddIncoming && (
        <NewIncomingModal
          user={user}
          wallets={wallets}
          recipients={recipients}
          settings={settings}
          existingIncoming={incoming}
          existingOutgoing={outgoing}
          onClose={() => setShowNewIncoming(false)}
          onCreated={() => loadWorkspaceData(user)}
          onRecipientsUpdated={() => loadWorkspaceData(user)}
        />
      )}

      {showNewOutgoing && canAddOutgoing && (
        <NewOutgoingModal
          user={user}
          wallets={wallets}
          recipients={recipients}
          settings={settings}
          existingIncoming={incoming}
          existingOutgoing={outgoing}
          onClose={() => setShowNewOutgoing(false)}
          onCreated={() => loadWorkspaceData(user)}
          onRecipientsUpdated={() => loadWorkspaceData(user)}
        />
      )}

      {showCollectProfit && canCollectProfit && (
        <CollectProfitModal
          wallets={wallets}
          uncollectedProfitPiasters={summary.uncollectedProfitPiasters}
          onClose={() => setShowCollectProfit(false)}
          onCollected={() => loadWorkspaceData(user)}
        />
      )}

      {showProfileModal && (
        <ProfileEditModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => setUser(updated)}
        />
      )}

      {showLoginLogsModal && (
        <LoginLogsModal
          user={user}
          inspectedBranchName={inspectedBranch?.fullName || null}
          canOpenFullAudit={canOpenFullAudit}
          onOpenFullAudit={() => navigateTo({ page: 'audit' })}
          onClose={() => setShowLoginLogsModal(false)}
        />
      )}

      {showGlobalSearch && (
        <GlobalSearchModal
          user={user}
          canViewProfitTotals={canViewProfitTotals}
          incoming={incoming}
          outgoing={outgoing}
          wallets={wallets}
          recipients={recipients}
          savingsBoxes={savingsBoxes}
          savingsMovements={savingsMovements}
          onNavigate={navigateTo}
          onClose={() => setShowGlobalSearch(false)}
        />
      )}

      {/* Printable Arabic RTL Report Container (visible only during print/PDF) */}
      {printReport && (
        <div className="hidden print-only text-slate-900" dir="rtl">
          {printReport.pages && printReport.pages.length > 0 ? (
            printReport.pages.map((page, pageIdx) => {
              const isLast = pageIdx === printReport.pages!.length - 1;
              if (page.minimalBoxes && page.minimalBoxes.length > 0) {
                return (
                  <div
                    key={pageIdx}
                    className={`min-h-[220mm] flex flex-col items-center justify-center p-8 gap-6 ${
                      isLast ? '' : 'print-page-break'
                    }`}
                  >
                    <div className="w-full max-w-xl flex flex-col gap-5">
                      {page.minimalBoxes.map((box, bi) => {
                        if (box.isNotice) {
                          return (
                            <div
                              key={bi}
                              className="border-2 border-amber-300 bg-amber-50/70 rounded-2xl px-8 py-6 text-center print-avoid-break"
                            >
                              <div className="text-sm font-bold text-amber-800 mb-1.5">
                                {box.label}
                              </div>
                              {box.subtext && (
                                <div className="text-lg font-bold text-amber-950 leading-relaxed">
                                  {box.subtext}
                                </div>
                              )}
                              {box.value && (
                                <div className="mt-3 pt-3 border-t border-amber-200/80 text-base font-extrabold font-mono-num text-amber-950 text-center">
                                  {box.value}
                                </div>
                              )}
                            </div>
                          );
                        }
                        const toneClass =
                          box.tone === 'rose'
                            ? 'border-rose-300 bg-rose-50/50 text-rose-700'
                            : box.tone === 'emerald'
                            ? 'border-emerald-300 bg-emerald-50/50 text-emerald-700'
                            : box.tone === 'indigo'
                            ? 'border-indigo-300 bg-indigo-50/50 text-indigo-800'
                            : 'border-slate-300 bg-slate-50/50 text-slate-900';
                        return (
                          <div
                            key={bi}
                            className={`border-2 rounded-3xl px-10 py-9 text-center print-avoid-break ${toneClass}`}
                          >
                            <div className="text-xl font-bold text-slate-800 mb-3 leading-snug">
                              {box.label}
                            </div>
                            {box.value && (
                              <div className="text-5xl font-extrabold font-mono-num">
                                {box.value}
                              </div>
                            )}
                            {box.highlightText && (
                              <div className="text-2xl font-extrabold text-indigo-950 mt-3 text-center">
                                {box.highlightText}
                              </div>
                            )}
                            {box.subtext && (
                              <div className="text-xs font-medium text-slate-600 mt-3 font-mono-num">
                                {box.subtext}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }
              if (page.minimalCenter) {
                const toneClass =
                  page.minimalCenter.tone === 'rose'
                    ? 'text-rose-700 border-rose-300 bg-rose-50/40'
                    : page.minimalCenter.tone === 'emerald'
                    ? 'text-emerald-700 border-emerald-300 bg-emerald-50/40'
                    : 'text-slate-900 border-slate-300 bg-slate-50/40';
                return (
                  <div
                    key={pageIdx}
                    className={`min-h-[220mm] flex flex-col items-center justify-center text-center p-8 ${
                      isLast ? '' : 'print-page-break'
                    }`}
                  >
                    <div className={`border-2 rounded-3xl px-14 py-12 ${toneClass}`}>
                      <div className="text-3xl font-bold text-slate-800 mb-5">
                        {page.minimalCenter.label}
                      </div>
                      <div className="text-6xl font-extrabold font-mono-num">
                        {page.minimalCenter.value}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={pageIdx}
                  className={`p-4 text-slate-900 ${isLast ? '' : 'print-page-break'}`}
                >
                  <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-start justify-between gap-4">
                    <div>
                      <h1 className="text-2xl font-bold">{page.title}</h1>
                      {page.subtitle && (
                        <p className="text-xs text-slate-600 mt-1">{page.subtitle}</p>
                      )}
                    </div>
                    <div className="text-left text-xs text-slate-500 shrink-0">
                      <div>برنامج تحويلات</div>
                      {page.generatedAt && <div>تاريخ الطباعة: {page.generatedAt}</div>}
                      {page.pageLabel && <div className="font-semibold text-slate-700 mt-0.5">{page.pageLabel}</div>}
                    </div>
                  </div>

                  {page.summaryPairs && page.summaryPairs.length > 0 && (
                    <div
                      className={`grid gap-3 mb-4 ${
                        page.summaryPairs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                      }`}
                    >
                      {page.summaryPairs.map((p, i) => (
                        <div key={i} className="border border-slate-300 rounded-lg p-3 print-avoid-break">
                          <div className="text-xs text-slate-500">{p.label}</div>
                          <div className="text-lg font-bold font-mono-num mt-1">{p.value}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {page.headers && page.headers.length > 0 && (
                    page.rows && page.rows.length > 0 ? (
                      <table className="w-full text-[11px] border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            {page.headers.map((h, i) => (
                              <th key={i} className="border border-slate-300 px-2 py-2 text-right font-bold">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {page.rows.map((r, i) => (
                            <tr key={i} className={i % 2 === 1 ? 'bg-slate-50/60' : ''}>
                              {r.map((cell, ci) => (
                                <td key={ci} className="border border-slate-300 px-2 py-1.5 break-words">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
                        {page.emptyMessage || 'لا توجد عمليات مطابقة'}
                      </div>
                    )
                  )}
                </div>
              );
            })
          ) : (
            <div className="p-6 text-slate-900">
              <div className="border-b-2 border-slate-900 pb-4 mb-5 flex items-start justify-between">
                <div>
                  <h1 className="text-2xl font-bold">{printReport.title}</h1>
                  <p className="text-sm text-slate-600 mt-1">{printReport.subtitle}</p>
                </div>
                <div className="text-left text-xs text-slate-500">
                  <div>برنامج تحويلات</div>
                  <div>تاريخ الطباعة: {printReport.generatedAt}</div>
                </div>
              </div>

              {printReport.summaryPairs.length > 0 && (
                <div className="grid grid-cols-3 gap-3 mb-5">
                  {printReport.summaryPairs.map((p, i) => (
                    <div key={i} className="border border-slate-300 rounded-lg p-3">
                      <div className="text-xs text-slate-500">{p.label}</div>
                      <div className="text-base font-bold font-mono-num mt-1">{p.value}</div>
                    </div>
                  ))}
                </div>
              )}

              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100">
                    {printReport.headers.map((h, i) => (
                      <th key={i} className="border border-slate-300 px-2 py-2 text-right font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {printReport.rows.map((r, i) => (
                    <tr key={i}>
                      {r.map((cell, ci) => (
                        <td key={ci} className="border border-slate-300 px-2 py-1.5">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <SavingsCelebrationOverlay
        event={celebrationQueue[0] ?? null}
        onDismiss={() => setCelebrationQueue((q) => q.slice(1))}
      />
    </div>
  );
}
