import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Coins,
  Eye,
  EyeOff,
  FileSearch,
  FileText,
  Gauge,
  Globe,
  History,
  Landmark,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  NotebookPen,
  Pencil,
  PiggyBank,
  Plus,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Snowflake,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuditLogView, SettingsAndBackupView } from './components/AuditAndSettingsView.tsx';
import { DashboardView, type NavTarget } from './components/DashboardView.tsx';
import { FloatingChatWidget } from './components/FloatingChatWidget.tsx';
import { YearRollover2027Notice } from './components/YearRollover2027Notice.tsx';
import { FrozenFundsView } from './components/FrozenFundsView.tsx';
import { FrozenStatsPanel } from './components/FrozenStatsPanel.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';
import { IncomingView } from './components/IncomingView.tsx';
import { InternalTransferModal } from './components/InternalTransferModal.tsx';
import { LimitsView } from './components/LimitsView.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { MagdyStatementView } from './components/MagdyStatementView.tsx';
import { MonthlyProfitsView } from './components/MonthlyProfitsView.tsx';
import { MonthlyStatsView } from './components/MonthlyStatsView.tsx';
import { OutgoingView } from './components/OutgoingView.tsx';
import { PersonalNotebookView } from './components/PersonalNotebookView.tsx';
import { NotificationSettingsButton, PostInstallNotificationsBanner } from './components/AppNotificationsUI.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { ProfitsView } from './components/ProfitsView.tsx';
import { ReconciliationView } from './components/ReconciliationView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SavingsCelebrationOverlay, detectNewSavingsCelebrations, markCelebratedKeys, type SavingsCelebrationEvent } from './components/SavingsCelebrationOverlay.tsx';
import { SavingsView } from './components/SavingsView.tsx';
import { SupervisorsView } from './components/SupervisorsView.tsx';
import { CollectProfitModal, NewIncomingModal, NewOutgoingModal } from './components/TransactionModals.tsx';
import { LoginLogsModal, ProfileEditModal } from './components/UserAccountModals.tsx';
import { WalletsAndBanksView } from './components/WalletsAndBanksView.tsx';
import { WalletsView } from './components/WalletsView.tsx';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { api, setActiveWorkspaceId, setAuthToken } from './lib/api.ts';
import { showAppNotification } from './lib/appNotifications.ts';
import { runDailyBackupIfDue } from './lib/autoDailyBackup.ts';
import { canUseMainChat } from './lib/firestoreChat.ts';
import { auth, db } from './lib/firebase.ts';
import {
  applyPrivacyToDom,
  applyThemeToDom,
  loadPrivacyPref,
  loadThemePref,
  savePrivacyPref,
  saveThemePref,
  type AppTheme,
} from './lib/uiPreferences.ts';
import type { PrintableReportData } from './lib/exportUtils.ts';
import { isInternalTransfer } from './shared/internalTransfer.ts';
import { computeDirectionLimitReport } from './shared/limits.ts';
import { formatPiasters, getCairoNow } from './shared/money.ts';
import { ALL_PERMISSION_KEYS, FROZEN_STATS_PERMISSION_KEYS, type PermissionKey } from './shared/permissions.ts';
import { hasAnyFrozenStatsPermission, userHasPermission } from './shared/permissions_client.ts';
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
  'monthly_stats',
  'savings',
  'wallets',
  'wallets_banks',
  'frozen_funds',
  'frozen_stats',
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
const FROZEN_STATS_PERM_SET = new Set<string>(FROZEN_STATS_PERMISSION_KEYS);

function isMagdyOnlyUser(u: AuthUser | null | undefined): boolean {
  if (!u || u.isSuperAdmin || u.isBranchOwner) return false;
  if (!u.permissions.includes('view.magdy_statement')) return false;
  return u.permissions.every(
    (p) => p === 'view.magdy_statement' || FROZEN_STATS_PERM_SET.has(p)
  );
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
    case 'monthly_stats':
      return userHasPermission(u, 'view.monthly_stats');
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
    case 'wallets_banks':
      return userHasPermission(u, 'view.wallets_banks') || userHasPermission(u, 'fin.wallets_banks.manage');
    case 'frozen_funds':
      return userHasPermission(u, 'view.frozen_funds') || userHasPermission(u, 'fin.frozen_funds.manage');
    case 'frozen_stats':
      return !u.isSuperAdmin && hasAnyFrozenStatsPermission(u);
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
      return userHasPermission(u, 'view.notebook') || userHasPermission(u, 'op.notebook.manage');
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
  if (
    !u.isSuperAdmin &&
    !userHasPermission(u, 'view.dashboard') &&
    userHasPermission(u, 'view.magdy_statement')
  ) {
    return { page: 'magdy_statement' };
  }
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
  const [theme, setTheme] = useState<AppTheme>(() => loadThemePref(null));
  const [privacyHidden, setPrivacyHidden] = useState<boolean>(() => loadPrivacyPref(null));

  useEffect(() => {
    const uidKey = user?.id ?? null;
    const loadedTheme = loadThemePref(uidKey);
    const loadedPrivacy = loadPrivacyPref(uidKey);
    setTheme(loadedTheme);
    setPrivacyHidden(loadedPrivacy);
    applyThemeToDom(loadedTheme);
    applyPrivacyToDom(loadedPrivacy);
  }, [user?.id]);

  const handleToggleTheme = () => {
    const next: AppTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyThemeToDom(next);
    saveThemePref(next, user?.id ?? null);
  };

  const handleTogglePrivacy = () => {
    const next = !privacyHidden;
    setPrivacyHidden(next);
    applyPrivacyToDom(next);
    savePrivacyPref(next, user?.id ?? null);
  };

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
  const [showInternalTransfer, setShowInternalTransfer] = useState(false);
  const [previewRollover2027, setPreviewRollover2027] = useState(false);
  const [showCollectProfit, setShowCollectProfit] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showLoginLogsModal, setShowLoginLogsModal] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [printReport, setPrintReport] = useState<PrintableReportData | null>(null);
  const [inspectedBranch, setInspectedBranch] = useState<AuthUser | null>(null);
  const [previewSupervisor, setPreviewSupervisor] = useState<AuthUser | null>(null);
  const [previewPrevPage, setPreviewPrevPage] = useState<NavTarget['page']>('supervisors');
  const [celebrationQueue, setCelebrationQueue] = useState<SavingsCelebrationEvent[]>([]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setAuthConnectionError(null);
        setActiveWorkspaceId(null);
        setInspectedBranch(null);
        setPreviewSupervisor(null);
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
        setPreviewSupervisor(null);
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
          setPreviewSupervisor(null);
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
          setPreviewSupervisor(null);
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

  const loadWorkspaceData = useCallback(async (activeUser: AuthUser, forceLoad = false) => {
    if (activeUser.mustChangePassword && !forceLoad) return;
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
      const canFetchMonthlyStats = userHasPermission(activeUser, 'view.monthly_stats');
      const canFetchWallets =
        userHasPermission(activeUser, 'view.wallets') ||
        userHasPermission(activeUser, 'view.reconciliation') ||
        userHasPermission(activeUser, 'fin.reversal.create') ||
        userHasPermission(activeUser, 'fin.adjustment.approve') ||
        userHasPermission(activeUser, 'op.incoming.create') ||
        userHasPermission(activeUser, 'op.outgoing.create') ||
        userHasPermission(activeUser, 'op.profit.collect') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMonthlyStats ||
        canFetchMagdy;
      const canFetchIncoming =
        userHasPermission(activeUser, 'view.incoming') ||
        userHasPermission(activeUser, 'view.profits') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMonthlyStats ||
        canFetchMagdy;
      const canFetchOutgoing =
        userHasPermission(activeUser, 'view.outgoing') ||
        userHasPermission(activeUser, 'view.reports') ||
        canFetchMonthlyStats ||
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
        userHasPermission(activeUser, 'fin.adjustment.approve') ||
        canFetchMonthlyStats;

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

  const isPreviewing = Boolean(previewSupervisor && user);
  const viewUser = previewSupervisor ?? user;
  const effectiveCanViewProfitTotals = previewSupervisor
    ? userHasPermission(previewSupervisor, 'fin.profits.view_totals')
    : canViewProfitTotals;

  useEffect(() => {
    if (!viewUser || (!isPreviewing && viewUser.mustChangePassword)) return;
    if (!isPageVisibleForUser(viewUser, nav.page)) {
      const fallback = getDefaultNavForUser(viewUser);
      if (fallback.page !== nav.page) {
        setNav(fallback);
      }
    }
    if (isPreviewing || !userHasPermission(viewUser, 'op.incoming.create')) setShowNewIncoming(false);
    if (isPreviewing || !userHasPermission(viewUser, 'op.outgoing.create')) setShowNewOutgoing(false);
    if (isPreviewing || !userHasPermission(viewUser, 'op.profit.collect')) setShowCollectProfit(false);
  }, [viewUser, isPreviewing, nav.page]);

  useEffect(() => {
    if (viewUser && (isPreviewing || !viewUser.mustChangePassword)) {
      loadWorkspaceData(viewUser, isPreviewing);
    }
  }, [viewUser, isPreviewing, loadWorkspaceData]);

  // Automatic rolling daily backup: runs once per Cairo day (at 12:00 AM Cairo rollover or on open)
  // and deletes/replaces the previous day's stored backup automatically.
  const activeWsIdForBackup = inspectedBranch ? inspectedBranch.workspaceId : user?.workspaceId ?? null;
  const canRunAutoDailyBackup = Boolean(
    user &&
      !isPreviewing &&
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

  // Super Admin ONLY: real-time system notifications strictly for newly added approved incoming & outgoing
  // (NEVER pending incoming / notebook / withdrawals / internal transfers / reversals)
  useEffect(() => {
    if (!user || !user.isSuperAdmin || isPreviewing || inspectedBranch) return;
    if (user.workspaceId !== 1) return;

    const seenIncoming = new Set<number>();
    const seenOutgoing = new Set<number>();
    let incInitialized = false;
    let outInitialized = false;

    const incQ = query(
      collection(db, 'workspaces', 'ws_1', 'incomingTransactions'),
      orderBy('id', 'desc'),
      limit(15)
    );
    const outQ = query(
      collection(db, 'workspaces', 'ws_1', 'outgoingTransactions'),
      orderBy('id', 'desc'),
      limit(15)
    );

    const unsubInc = onSnapshot(
      incQ,
      (snap) => {
        if (!incInitialized) {
          incInitialized = true;
          for (const d of snap.docs) {
            const data = d.data() as Partial<IncomingTransaction>;
            if (typeof data.id === 'number') seenIncoming.add(data.id);
          }
          return;
        }
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const data = change.doc.data() as Partial<IncomingTransaction>;
          if (typeof data.id !== 'number' || seenIncoming.has(data.id)) continue;
          seenIncoming.add(data.id);
          if (data.status !== 'approved') continue;
          if (data.entryKind !== 'normal') continue;
          if (isInternalTransfer(data as { referenceNumber?: string; notes?: string })) continue;
          if (Number(data.createdByUserId) === user.id) continue;

          void showAppNotification({
            title: 'إضافة وارد جديد',
            body: `تم إضافة وارد بمبلغ ${formatPiasters(Number(data.amountPiasters || 0))} بواسطة ${data.createdByUsername || 'مشرف'}`,
            tag: `amwal-add-incoming-${data.id}`,
            url: '/',
          });
        }
      },
      () => {
        // Silently ignore listener permission errors if auth changes mid-session
      }
    );

    const unsubOut = onSnapshot(
      outQ,
      (snap) => {
        if (!outInitialized) {
          outInitialized = true;
          for (const d of snap.docs) {
            const data = d.data() as Partial<OutgoingTransaction>;
            if (typeof data.id === 'number') seenOutgoing.add(data.id);
          }
          return;
        }
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const data = change.doc.data() as Partial<OutgoingTransaction>;
          if (typeof data.id !== 'number' || seenOutgoing.has(data.id)) continue;
          seenOutgoing.add(data.id);
          if (data.status !== 'approved') continue;
          if (data.entryKind !== 'normal') continue;
          if (isInternalTransfer(data as { referenceNumber?: string; notes?: string })) continue;
          if (Number(data.createdByUserId) === user.id) continue;

          void showAppNotification({
            title: 'إضافة صادر جديد',
            body: `تم إضافة صادر بمبلغ ${formatPiasters(Number(data.amountPiasters || 0))} بواسطة ${data.createdByUsername || 'مشرف'}`,
            tag: `amwal-add-outgoing-${data.id}`,
            url: '/',
          });
        }
      },
      () => {
        // Silently ignore listener permission errors if auth changes mid-session
      }
    );

    return () => {
      unsubInc();
      unsubOut();
    };
  }, [user, isPreviewing, inspectedBranch]);

  // Detect newly completed monthly or overall savings goals across the app
  const activeWsIdForSavings = inspectedBranch ? inspectedBranch.workspaceId : user?.workspaceId ?? null;
  useEffect(() => {
    if (!user || isPreviewing || user.mustChangePassword || loadingData || activeWsIdForSavings === null) return;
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
    setPreviewSupervisor(null);
    setFbUid(auth.currentUser?.uid ?? null);
    setUser(loggedUser);
    if (!loggedUser.mustChangePassword) {
      setNav(getDefaultNavForUser(loggedUser));
    }
  };

  const handleInspectBranch = (branchUser: AuthUser) => {
    setPreviewSupervisor(null);
    setActiveWorkspaceId(branchUser.workspaceId);
    setInspectedBranch(branchUser);
    setNav({ page: 'dashboard' });
    if (user) loadWorkspaceData(user);
  };

  const handleExitBranchInspection = () => {
    setPreviewSupervisor(null);
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
    setNav({ page: 'dashboard' });
    if (user) loadWorkspaceData(user);
  };

  const handleStartPreviewSupervisor = (target: AuthUser) => {
    if (!user || target.id === user.id || target.isSuperAdmin) return;
    setShowNewIncoming(false);
    setShowNewOutgoing(false);
    setShowCollectProfit(false);
    setShowProfileModal(false);
    setShowLoginLogsModal(false);
    setShowGlobalSearch(false);
    setMobileMenuOpen(false);
    setPreviewPrevPage(nav.page);

    const currentActiveWsId = inspectedBranch?.workspaceId ?? user.workspaceId;
    if (target.workspaceId !== currentActiveWsId) {
      setActiveWorkspaceId(target.workspaceId);
    }
    setPreviewSupervisor(target);
    setNav(getDefaultNavForUser(target));
  };

  const handleExitPreviewSupervisor = () => {
    if (!user) return;
    setShowNewIncoming(false);
    setShowNewOutgoing(false);
    setShowCollectProfit(false);
    setShowProfileModal(false);
    setShowLoginLogsModal(false);
    setShowGlobalSearch(false);
    setMobileMenuOpen(false);
    setActiveWorkspaceId(inspectedBranch ? inspectedBranch.workspaceId : null);
    setPreviewSupervisor(null);
    const returnPage = isPageVisibleForUser(user, previewPrevPage) ? previewPrevPage : 'supervisors';
    setNav({ page: returnPage } as NavTarget);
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
    setPreviewSupervisor(null);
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
    setSummary(EMPTY_SUMMARY);
  };

  const handlePrintReport = (report: PrintableReportData) => {
    setPrintReport(report);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayCairoStr = useMemo(() => getCairoNow().cairoDate, [nowTick]);
  const todayCairoWeekday = useMemo(() => {
    const [y, m, d] = todayCairoStr.split('-').map(Number);
    if (!y || !m || !d) return '';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        weekday: 'long',
        timeZone: 'Africa/Cairo',
      }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
    } catch {
      return '';
    }
  }, [todayCairoStr]);
  const limitAlertsBadge = useMemo(() => {
    if (!viewUser || !isPageVisibleForUser(viewUser, 'limits')) return { count: 0, hasExceeded: false };
    const canMagdy = userHasPermission(viewUser, 'view.magdy_statement');
    const canInc = userHasPermission(viewUser, 'view.incoming') || canMagdy;
    const canOut = userHasPermission(viewUser, 'view.outgoing') || canMagdy;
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
  }, [viewUser, incoming, outgoing, wallets, todayCairoStr]);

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

  if (!user || !viewUser || user.mustChangePassword) {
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
    { page: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, visible: isPageVisibleForUser(viewUser, 'dashboard') },
    {
      page: 'incoming',
      label: 'تفاصيل الوارد',
      icon: ArrowDownLeft,
      visible: isPageVisibleForUser(viewUser, 'incoming'),
      badgeCount: summary.pendingIncomingCount,
      badgeTone: 'emerald',
    },
    {
      page: 'outgoing',
      label: 'تفاصيل الصادر',
      icon: ArrowUpRight,
      visible: isPageVisibleForUser(viewUser, 'outgoing'),
      badgeCount: summary.pendingOutgoingCount,
      badgeTone: 'rose',
    },
    {
      page: 'profits',
      label: 'الأرباح والتحصيل',
      icon: Coins,
      visible: isPageVisibleForUser(viewUser, 'profits'),
      badgeCount: summary.overCollectedWarning ? 1 : 0,
      badgeTone: 'amber',
    },
    { page: 'monthly_profits', label: 'الأرباح الشهرية', icon: CalendarDays, visible: isPageVisibleForUser(viewUser, 'monthly_profits') },
    { page: 'monthly_stats', label: 'الإحصائيات الشهرية', icon: Layers, visible: isPageVisibleForUser(viewUser, 'monthly_stats') },
    { page: 'savings', label: 'صندوق التوفير', icon: PiggyBank, visible: isPageVisibleForUser(viewUser, 'savings') },
    { page: 'wallets', label: 'المحافظ والحسابات', icon: Wallet, visible: isPageVisibleForUser(viewUser, 'wallets') },
    { page: 'wallets_banks', label: 'المحافظ والبنوك', icon: Landmark, visible: isPageVisibleForUser(viewUser, 'wallets_banks') },
    { page: 'frozen_funds', label: 'أموال مجمدة', icon: Snowflake, visible: isPageVisibleForUser(viewUser, 'frozen_funds') },
    { page: 'frozen_stats', label: 'إحصائيات المجمدة', icon: Snowflake, visible: isPageVisibleForUser(viewUser, 'frozen_stats') },
    {
      page: 'limits',
      label: 'الحدود',
      icon: Gauge,
      visible: isPageVisibleForUser(viewUser, 'limits'),
      badgeCount: limitAlertsBadge.count,
      badgeTone: limitAlertsBadge.hasExceeded ? 'rose' : 'amber',
    },
    {
      page: 'reconciliation',
      label: 'المطابقة والتسويات',
      icon: Scale,
      visible: isPageVisibleForUser(viewUser, 'reconciliation'),
      badgeCount: summary.pendingAdjustmentsCount,
      badgeTone: 'amber',
    },
    { page: 'reports', label: 'التقارير والتصدير', icon: BarChart3, visible: isPageVisibleForUser(viewUser, 'reports') },
    { page: 'magdy_statement', label: 'بيان مجدي', icon: FileText, visible: isPageVisibleForUser(viewUser, 'magdy_statement') },
    { page: 'notebook', label: 'مفكرتي', icon: NotebookPen, visible: isPageVisibleForUser(viewUser, 'notebook') },
    { page: 'supervisors', label: 'إدارة المشرفين', icon: Users, visible: isPageVisibleForUser(viewUser, 'supervisors') },
    { page: 'audit', label: 'سجل التدقيق', icon: FileSearch, visible: isPageVisibleForUser(viewUser, 'audit') },
    { page: 'settings', label: 'الإعدادات والنسخ', icon: Settings, visible: isPageVisibleForUser(viewUser, 'settings') },
  ];

  const visibleNavItems = navItems.filter((item) => item.visible);
  const totalSidebarAlerts = visibleNavItems.reduce((acc, item) => acc + (item.badgeCount || 0), 0);
  const getBadgeClasses = (tone: 'emerald' | 'rose' | 'amber' | undefined, active: boolean) => {
    if (active) return 'bg-white/20 text-white';
    if (tone === 'rose') return 'bg-rose-100 text-rose-700';
    if (tone === 'emerald') return 'bg-emerald-100 text-emerald-700';
    return 'bg-amber-100 text-amber-800';
  };
  const currentPageAllowed = isPageVisibleForUser(viewUser, nav.page);
  const currentTitle = currentPageAllowed ? navItems.find((n) => n.page === nav.page)?.label || 'تحويلات' : 'تحويلات';

  const magdyOnly = isMagdyOnlyUser(viewUser);
  const canSeeVisitorPortalLink = viewUser.isSuperAdmin || magdyOnly;
  const canAddIncoming = userHasPermission(viewUser, 'op.incoming.create');
  const canAddOutgoing = userHasPermission(viewUser, 'op.outgoing.create');
  const canInternalTransfer = canAddIncoming && canAddOutgoing;
  const canCollectProfit = userHasPermission(viewUser, 'op.profit.collect');
  const canOpenFullAudit = isPageVisibleForUser(viewUser, 'audit');
  const displayName = (viewUser.fullName || '').trim() || viewUser.username;
  const monogram = Array.from(displayName)[0]?.toUpperCase() || 'م';
  const roleLabel = viewUser.isSuperAdmin
    ? 'مرحباً بك · المدير العام'
    : viewUser.isBranchOwner
    ? 'مرحباً بك · حساب فرعي مستقل'
    : 'مرحباً بك · مشرف فرعي';

  const navigateTo = (target: NavTarget) => {
    if (!isPageVisibleForUser(viewUser, target.page)) return;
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

          <div className="px-3 pt-3 pb-1 shrink-0 space-y-2">
            <PWAInstallButton />
            {!isPreviewing && (user.isSuperAdmin || canUseMainChat(user)) && (
              <NotificationSettingsButton scope={user.isSuperAdmin ? 'admin' : 'chat_only'} />
            )}
          </div>

          <nav className="flex-1 min-h-0 p-3 space-y-1 overflow-y-auto">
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
            {canInternalTransfer && !magdyOnly && (
              <div className="pt-2 mt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isPreviewing}
                  onClick={() => {
                    if (!isPreviewing) setShowInternalTransfer(true);
                  }}
                  title={isPreviewing ? 'معاينة فقط — تم تعطيل التحويل أثناء المعاينة' : 'تحويل رصيد بين المحافظ والحسابات'}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-bold rounded-lg border border-indigo-200 bg-indigo-50/70 text-indigo-800 transition-colors whitespace-nowrap ${
                    isPreviewing ? 'opacity-60 cursor-not-allowed' : 'hover:bg-indigo-100 cursor-pointer'
                  }`}
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0" />
                  <span className="truncate">تحويل بين الحسابات</span>
                </button>
              </div>
            )}
            {canSeeVisitorPortalLink && (
              <div className="pt-2 mt-2 border-t border-slate-100">
                <a
                  href="/z"
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-bold rounded-lg border border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-500/40 dark:bg-teal-950/40 dark:text-teal-200 dark:hover:bg-teal-950/60 transition-colors whitespace-nowrap"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Globe className="w-4 h-4 shrink-0" />
                    <span className="truncate">بوابة الزوار</span>
                  </span>
                  <span className="font-mono-num text-[11px] opacity-80 shrink-0">/z</span>
                </a>
              </div>
            )}
          </nav>

          <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleToggleTheme}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                title={theme === 'dark' ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي'}
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{theme === 'dark' ? 'نهاري' : 'ليلي'}</span>
              </button>
              <button
                type="button"
                onClick={handleTogglePrivacy}
                className={`px-2.5 py-2 text-[11px] font-semibold rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  privacyHidden
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-950/60 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
                title={privacyHidden ? 'إظهار المبالغ والأرقام' : 'إخفاء المبالغ والأرقام'}
              >
                {privacyHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{privacyHidden ? 'إظهار' : 'إخفاء'}</span>
              </button>
            </div>
            {!magdyOnly && (
              <button
                type="button"
                disabled={isPreviewing}
                onClick={() => {
                  if (!isPreviewing) setShowProfileModal(true);
                }}
                title={isPreviewing ? 'معاينة فقط — تعديل الملف الشخصي معطل' : 'تعديل الاسم الشخصي وكلمة المرور'}
                className={`w-full text-right text-xs rounded-lg px-2.5 py-2 border border-transparent transition-colors group ${
                  isPreviewing ? 'cursor-default opacity-90' : 'hover:border-slate-200 hover:bg-slate-50 cursor-pointer'
                }`}
              >
                <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                  <span className="truncate">{displayName}</span>
                  <Pencil className="w-3 h-3 text-slate-400 group-hover:text-slate-700 shrink-0" />
                </div>
                <div className="text-slate-500 mt-0.5 truncate">
                  <span className="font-mono-num">{viewUser.username}</span> ·{' '}
                  {viewUser.isSuperAdmin
                    ? 'المدير العام'
                    : viewUser.isBranchOwner
                    ? 'حساب فرعي مستقل'
                    : visibleNavItems.length === 0
                    ? 'لا توجد أقسام متاحة'
                    : `${visibleNavItems.length} أقسام متاحة`}
                </div>
              </button>
            )}
            <button
              onClick={isPreviewing ? handleExitPreviewSupervisor : handleLogout}
              className={`w-full px-3 py-2 text-xs font-medium rounded-lg flex items-center justify-center gap-2 cursor-pointer border ${
                isPreviewing
                  ? 'text-amber-900 border-amber-300 bg-amber-50 hover:bg-amber-100'
                  : 'text-rose-700 border-rose-200 hover:bg-rose-50'
              }`}
            >
              {isPreviewing ? <X className="w-3.5 h-3.5" /> : <LogOut className="w-3.5 h-3.5" />}
              <span>{isPreviewing ? 'إنهاء المعاينة' : 'تسجيل الخروج'}</span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-72 max-w-[85vw] bg-white h-dvh max-h-dvh flex flex-col z-10 shadow-xl">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
                <span className="text-lg font-bold text-slate-900">{magdyOnly ? 'بيان مجدي' : 'تحويلات'}</span>
                <button onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="px-3 pt-3 pb-2 border-b border-slate-100 shrink-0 space-y-2">
                <PWAInstallButton />
                {!isPreviewing && (user.isSuperAdmin || canUseMainChat(user)) && (
                  <NotificationSettingsButton scope={user.isSuperAdmin ? 'admin' : 'chat_only'} />
                )}
              </div>
              <nav className="flex-1 min-h-0 p-3 space-y-1 overflow-y-auto">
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
                {canInternalTransfer && !magdyOnly && (
                  <div className="pt-2 mt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={isPreviewing}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        if (!isPreviewing) setShowInternalTransfer(true);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-bold rounded-lg border border-indigo-200 bg-indigo-50/70 text-indigo-800 ${
                        isPreviewing ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <ArrowLeftRight className="w-4 h-4 shrink-0" />
                      <span className="truncate">تحويل بين الحسابات</span>
                    </button>
                  </div>
                )}
                {canSeeVisitorPortalLink && (
                  <div className="pt-2 mt-2 border-t border-slate-100">
                    <a
                      href="/z"
                      onClick={() => setMobileMenuOpen(false)}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-bold rounded-lg border border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-500/40 dark:bg-teal-950/40 dark:text-teal-200 dark:hover:bg-teal-950/60 transition-colors whitespace-nowrap"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Globe className="w-4 h-4 shrink-0" />
                        <span className="truncate">بوابة الزوار</span>
                      </span>
                      <span className="font-mono-num text-[11px] opacity-80 shrink-0">/z</span>
                    </a>
                  </div>
                )}
              </nav>
              <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleTheme}
                    className="px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                    <span>{theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePrivacy}
                    className={`px-2.5 py-2 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer ${
                      privacyHidden
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-950/60 dark:text-indigo-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {privacyHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{privacyHidden ? 'إظهار الأرقام' : 'إخفاء الأرقام'}</span>
                  </button>
                </div>
                <button
                  onClick={isPreviewing ? handleExitPreviewSupervisor : handleLogout}
                  className={`w-full px-3 py-2 text-xs font-medium rounded-lg flex items-center justify-center gap-2 border ${
                    isPreviewing
                      ? 'text-amber-900 border-amber-300 bg-amber-50'
                      : 'text-rose-700 border-rose-200'
                  }`}
                >
                  {isPreviewing ? <X className="w-3.5 h-3.5" /> : <LogOut className="w-3.5 h-3.5" />}
                  <span>{isPreviewing ? 'إنهاء المعاينة' : 'تسجيل الخروج'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          {previewSupervisor && (
            <div
              role="region"
              aria-label="وضع معاينة المشرف"
              className="sticky top-0 z-30 bg-amber-500 text-amber-950 border-b border-amber-600/30 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs sm:text-sm shadow-sm"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 shrink-0" />
                <div className="min-w-0 leading-snug">
                  <strong>وضع المعاينة فقط:</strong> تشاهد الموقع الآن كما يظهر للمشرف{' '}
                  <strong>{previewSupervisor.fullName || previewSupervisor.username}</strong>{' '}
                  <span className="font-mono-num" dir="ltr">(@{previewSupervisor.username})</span>
                  {previewSupervisor.isBranchOwner
                    ? ' — حساب فرعي مستقل'
                    : previewSupervisor.accountScope === 'isolated_branch'
                    ? ' — مشرف داخل حساب مستقل'
                    : ' — مطلع على الرئيسي'}
                  {' '}· دون الدخول إلى حسابه أو تغيير بياناته.
                </div>
              </div>
              <button
                type="button"
                onClick={handleExitPreviewSupervisor}
                className="px-3.5 py-1.5 text-xs font-bold text-amber-50 bg-amber-950 hover:bg-slate-900 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>إنهاء المعاينة</span>
              </button>
            </div>
          )}

          <header className={`bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 sticky z-20 ${previewSupervisor ? 'top-[52px] sm:top-[44px]' : 'top-0'}`}>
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

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={handleTogglePrivacy}
                className={`p-2 text-xs font-medium rounded-lg border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                  privacyHidden
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-500/40'
                    : 'text-slate-600 bg-slate-100 hover:bg-slate-200 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700'
                }`}
                title={privacyHidden ? 'إظهار الأرقام والمبالغ' : 'إخفاء الأرقام والمبالغ'}
                aria-label={privacyHidden ? 'إظهار الأرقام والمبالغ' : 'إخفاء الأرقام والمبالغ'}
              >
                {privacyHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={handleToggleTheme}
                className="p-2 text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-200 dark:bg-slate-800 dark:border-slate-700 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
                aria-label={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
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
                  disabled={isPreviewing}
                  onClick={() => {
                    if (!isPreviewing) setShowNewIncoming(true);
                  }}
                  title={isPreviewing ? 'معاينة فقط — تم تعطيل الإضافة أثناء المعاينة' : undefined}
                  className={`px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    isPreviewing ? 'opacity-70 cursor-not-allowed' : 'hover:bg-emerald-700 cursor-pointer'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>وارد جديد</span>
                </button>
              )}
              {canAddOutgoing && (
                <button
                  disabled={isPreviewing}
                  onClick={() => {
                    if (!isPreviewing) setShowNewOutgoing(true);
                  }}
                  title={isPreviewing ? 'معاينة فقط — تم تعطيل الإضافة أثناء المعاينة' : undefined}
                  className={`px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    isPreviewing ? 'opacity-70 cursor-not-allowed' : 'hover:bg-rose-700 cursor-pointer'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>صادر جديد</span>
                </button>
              )}
              {canCollectProfit && (
                <button
                  disabled={isPreviewing}
                  onClick={() => {
                    if (!isPreviewing) setShowCollectProfit(true);
                  }}
                  title={isPreviewing ? 'معاينة فقط — تم تعطيل التحصيل أثناء المعاينة' : undefined}
                  className={`hidden sm:flex px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    isPreviewing ? 'opacity-70 cursor-not-allowed' : 'hover:bg-indigo-700 cursor-pointer'
                  }`}
                >
                  <Coins className="w-3.5 h-3.5" />
                  <span>تحصيل ربح</span>
                </button>
              )}
            </div>
          </header>

          {(isPageVisibleForUser(viewUser, 'notebook') ||
            isPageVisibleForUser(viewUser, 'wallets_banks') ||
            isPageVisibleForUser(viewUser, 'frozen_funds') ||
            isPageVisibleForUser(viewUser, 'frozen_stats')) && (
            <div className="bg-slate-50/90 border-b border-slate-200 px-4 sm:px-6 py-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600">أقسام مستقلة:</span>
              {isPageVisibleForUser(viewUser, 'frozen_funds') && (
                <button
                  type="button"
                  onClick={() => navigateTo({ page: 'frozen_funds' })}
                  className={`px-2.5 py-1 rounded-lg border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    nav.page === 'frozen_funds'
                      ? 'bg-cyan-600 text-white border-cyan-600'
                      : 'bg-white text-cyan-800 border-cyan-200 hover:bg-cyan-50'
                  }`}
                >
                  <Snowflake className="w-3.5 h-3.5" />
                  <span>قسم أموال مجمدة</span>
                </button>
              )}
              {isPageVisibleForUser(viewUser, 'frozen_stats') && (
                <button
                  type="button"
                  onClick={() => navigateTo({ page: 'frozen_stats' })}
                  className={`px-2.5 py-1 rounded-lg border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    nav.page === 'frozen_stats'
                      ? 'bg-cyan-600 text-white border-cyan-600'
                      : 'bg-white text-cyan-800 border-cyan-200 hover:bg-cyan-50'
                  }`}
                >
                  <Snowflake className="w-3.5 h-3.5" />
                  <span>إحصائيات المجمدة</span>
                </button>
              )}
              {isPageVisibleForUser(viewUser, 'notebook') && (
                <button
                  type="button"
                  onClick={() => navigateTo({ page: 'notebook' })}
                  className={`px-2.5 py-1 rounded-lg border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    nav.page === 'notebook'
                      ? 'bg-teal-600 text-white border-teal-600'
                      : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                  }`}
                >
                  <NotebookPen className="w-3.5 h-3.5" />
                  <span>قسم مفكرتي</span>
                </button>
              )}
              {isPageVisibleForUser(viewUser, 'wallets_banks') && (
                <button
                  type="button"
                  onClick={() => navigateTo({ page: 'wallets_banks' })}
                  className={`px-2.5 py-1 rounded-lg border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    nav.page === 'wallets_banks'
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white text-sky-800 border-sky-200 hover:bg-sky-50'
                  }`}
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>قسم المحافظ والبنوك</span>
                </button>
              )}
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 max-w-[1440px] w-full mx-auto space-y-5">
            {!isPreviewing && (user.isSuperAdmin || canUseMainChat(user)) && (
              <PostInstallNotificationsBanner scope={user.isSuperAdmin ? 'admin' : 'chat_only'} />
            )}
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
                <div className="relative flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h2 className="font-display text-2xl sm:text-3xl font-black text-white leading-tight">
                      بيان مجدي
                    </h2>
                    <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-amber-200/95">
                      <CalendarDays className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>{todayCairoWeekday}</span>
                      <span className="text-slate-500">·</span>
                      <span className="font-mono-num text-slate-200" dir="ltr">{todayCairoStr}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canSeeVisitorPortalLink && (
                      <a
                        href="/z"
                        className="min-h-[44px] px-3 sm:px-3.5 py-2 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/35 text-teal-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Globe className="w-4 h-4 text-teal-300 shrink-0" />
                        <span>بوابة الزوار</span>
                        <span className="font-mono-num text-[11px] text-teal-200/90 hidden sm:inline">/z</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={isPreviewing ? handleExitPreviewSupervisor : handleLogout}
                      title={isPreviewing ? 'إنهاء المعاينة والعودة لحسابك' : 'تسجيل الخروج'}
                      aria-label={isPreviewing ? 'إنهاء المعاينة' : 'تسجيل الخروج'}
                      className={`min-w-[44px] min-h-[44px] p-2.5 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                        isPreviewing
                          ? 'text-amber-200 hover:text-amber-950 bg-amber-400/20 hover:bg-amber-400 border border-amber-300/40 focus-visible:ring-amber-300'
                          : 'text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-600 border border-rose-400/30 hover:border-rose-500 focus-visible:ring-rose-400'
                      }`}
                    >
                      {isPreviewing ? <X className="w-[18px] h-[18px]" /> : <LogOut className="w-[18px] h-[18px]" />}
                    </button>
                  </div>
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
                    disabled={isPreviewing}
                    onClick={() => {
                      if (!isPreviewing) setShowProfileModal(true);
                    }}
                    title={isPreviewing ? 'معاينة فقط — تعديل الملف الشخصي معطل' : 'اضغط لتعديل الاسم الشخصي وكلمة المرور'}
                    className={`group flex items-center gap-3.5 sm:gap-4 min-w-[200px] sm:min-w-0 flex-1 text-right rounded-xl -m-1.5 p-1.5 transition-colors ${
                      isPreviewing
                        ? 'cursor-default'
                        : 'hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 cursor-pointer'
                    }`}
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
                        <span className="font-mono-num">@{viewUser.username}</span> · اضغط لتعديل الاسم وكلمة المرور
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-amber-200/95 mt-1">
                        <CalendarDays className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        <span>{todayCairoWeekday}</span>
                        <span className="text-slate-500">·</span>
                        <span className="font-mono-num text-slate-200" dir="ltr">{todayCairoStr}</span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0 mr-auto">
                    {effectiveCanViewProfitTotals && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isPageVisibleForUser(viewUser, 'profits')) {
                            navigateTo({ page: 'profits', tab: 'ledger' });
                          }
                        }}
                        className={`min-h-[44px] px-3 sm:px-3.5 py-2 rounded-xl border font-mono-num text-sm sm:text-base font-extrabold whitespace-nowrap shrink-0 transition-colors ${
                          isPageVisibleForUser(viewUser, 'profits') ? 'cursor-pointer hover:bg-amber-400/20' : 'cursor-default'
                        } ${
                          summary.uncollectedProfitPiasters < 0
                            ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                            : 'bg-amber-400/10 border-amber-300/30 text-emerald-300'
                        }`}
                      >
                        <span className="privacy-mask">{formatPiasters(summary.uncollectedProfitPiasters)}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isPreviewing}
                      onClick={() => {
                        if (!isPreviewing) setShowLoginLogsModal(true);
                      }}
                      title={isPreviewing ? 'معاينة فقط — سجلات الدخول معطلة' : undefined}
                      className={`min-h-[44px] px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-slate-100 bg-white/10 border border-white/15 rounded-xl flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                        isPreviewing
                          ? 'opacity-65 cursor-not-allowed'
                          : 'hover:bg-white/15 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70'
                      }`}
                    >
                      <History className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>سجلات الدخول</span>
                    </button>
                    <button
                      type="button"
                      onClick={isPreviewing ? handleExitPreviewSupervisor : handleLogout}
                      title={isPreviewing ? 'إنهاء المعاينة والعودة لحسابك' : 'تسجيل الخروج'}
                      aria-label={isPreviewing ? 'إنهاء المعاينة' : 'تسجيل الخروج'}
                      className={`min-w-[44px] min-h-[44px] p-2.5 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                        isPreviewing
                          ? 'text-amber-200 hover:text-amber-950 bg-amber-400/20 hover:bg-amber-400 border border-amber-300/40 focus-visible:ring-amber-300'
                          : 'text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-600 border border-rose-400/30 hover:border-rose-500 focus-visible:ring-rose-400'
                      }`}
                    >
                      {isPreviewing ? <X className="w-[18px] h-[18px]" /> : <LogOut className="w-[18px] h-[18px]" />}
                    </button>
                  </div>
                </div>
              </section>
            )}

            {inspectedBranch && !previewSupervisor && (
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
                  onClick={() => loadWorkspaceData(viewUser, isPreviewing)}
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
                  {viewUser.accountScope === 'isolated_branch' && !viewUser.isBranchOwner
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
                    user={viewUser}
                    summary={summary}
                    canViewProfitTotals={effectiveCanViewProfitTotals}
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
                    user={viewUser}
                    transactions={incoming}
                    wallets={wallets}
                    initialStatusFilter={nav.statusFilter}
                    onOpenNewIncoming={() => {
                      if (!isPreviewing) setShowNewIncoming(true);
                    }}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'outgoing' && (
                  <OutgoingView
                    user={viewUser}
                    transactions={outgoing}
                    wallets={wallets}
                    initialStatusFilter={nav.statusFilter}
                    onOpenNewOutgoing={() => {
                      if (!isPreviewing) setShowNewOutgoing(true);
                    }}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'profits' && (
                  <ProfitsView
                    user={viewUser}
                    summary={summary}
                    incoming={incoming}
                    outgoing={outgoing}
                    collections={collections}
                    wallets={wallets}
                    canViewTotals={effectiveCanViewProfitTotals}
                    initialTab={nav.tab}
                    onOpenCollectProfit={() => {
                      if (!isPreviewing) setShowCollectProfit(true);
                    }}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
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
                    canViewTotals={effectiveCanViewProfitTotals}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'monthly_stats' && (
                  <MonthlyStatsView
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    adjustments={adjustments}
                    canInternalTransfer={!isPreviewing && canInternalTransfer}
                    onOpenInternalTransfer={
                      !isPreviewing && canInternalTransfer
                        ? () => setShowInternalTransfer(true)
                        : undefined
                    }
                    onPreviewRollover2027={
                      !isPreviewing && user.isSuperAdmin
                        ? () => setPreviewRollover2027(true)
                        : undefined
                    }
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'savings' && (
                  <SavingsView
                    user={viewUser}
                    boxes={savingsBoxes}
                    movements={savingsMovements}
                    wallets={wallets}
                    summary={summary}
                    canViewProfitTotals={effectiveCanViewProfitTotals}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'wallets' && (
                  <WalletsView
                    user={viewUser}
                    wallets={wallets}
                    incoming={incoming}
                    outgoing={outgoing}
                    adjustments={adjustments}
                    initialSelectedWalletId={nav.selectedWalletId}
                    onOpenInternalTransfer={
                      !isPreviewing && canInternalTransfer
                        ? () => setShowInternalTransfer(true)
                        : undefined
                    }
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
                  />
                )}

                {nav.page === 'wallets_banks' && (
                  <WalletsAndBanksView
                    user={viewUser}
                    incoming={incoming}
                    outgoing={outgoing}
                  />
                )}

                {nav.page === 'frozen_funds' && (
                  <FrozenFundsView
                    key={`${viewUser.workspaceId}_${isPreviewing ? 'preview' : 'live'}`}
                    user={viewUser}
                    previewMode={isPreviewing}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'frozen_stats' && (
                  <FrozenStatsPanel
                    key={`fs_${viewUser.workspaceId}_${viewUser.id}_${isPreviewing ? 'preview' : 'live'}`}
                    user={viewUser}
                    standalone
                  />
                )}

                {nav.page === 'limits' && (
                  <LimitsView
                    user={viewUser}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    canViewProfitTotals={effectiveCanViewProfitTotals}
                    initialDirection={nav.direction}
                    onOpenInternalTransfer={
                      !isPreviewing && canInternalTransfer
                        ? () => setShowInternalTransfer(true)
                        : undefined
                    }
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'reconciliation' && (
                  <ReconciliationView
                    user={viewUser}
                    wallets={wallets}
                    adjustments={adjustments}
                    settings={settings}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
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
                    canViewProfitTotals={effectiveCanViewProfitTotals}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'magdy_statement' && (
                  <MagdyStatementView
                    user={viewUser}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'notebook' && (
                  <PersonalNotebookView
                    key={`${viewUser.id}_${isPreviewing ? 'preview' : 'live'}`}
                    user={viewUser}
                    previewMode={isPreviewing}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'supervisors' && (
                  <SupervisorsView
                    currentUser={viewUser}
                    onInspectBranch={isPreviewing ? undefined : handleInspectBranch}
                    onPreviewSupervisor={isPreviewing ? undefined : handleStartPreviewSupervisor}
                    previewMode={isPreviewing}
                  />
                )}

                {nav.page === 'audit' && (
                  <AuditLogView
                    key={previewSupervisor ? previewSupervisor.workspaceId : inspectedBranch?.workspaceId ?? user.workspaceId}
                    workspaceId={previewSupervisor ? previewSupervisor.workspaceId : inspectedBranch?.workspaceId ?? user.workspaceId}
                    user={viewUser}
                    incoming={incoming}
                    outgoing={outgoing}
                    wallets={wallets}
                    collections={collections}
                    adjustments={adjustments}
                    savingsBoxes={savingsBoxes}
                    savingsMovements={savingsMovements}
                    summary={summary}
                    canViewProfitTotals={effectiveCanViewProfitTotals}
                    onRefresh={() => loadWorkspaceData(viewUser, isPreviewing)}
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

        {/* Fixed Mobile Bottom Navigation Bar (strictly permission-filtered) */}
        {(() => {
          const mobileShortcuts: {
            page: NavTarget['page'];
            label: string;
            icon: React.ComponentType<{ className?: string }>;
          }[] = [
            { page: 'dashboard' as const, label: 'الرئيسية', icon: LayoutDashboard },
            { page: 'incoming' as const, label: 'الوارد', icon: ArrowDownLeft },
            { page: 'outgoing' as const, label: 'الصادر', icon: ArrowUpRight },
            { page: 'frozen_funds' as const, label: 'المجمدة', icon: Snowflake },
            { page: 'frozen_stats' as const, label: 'إحصائيات مجمدة', icon: Snowflake },
            { page: 'wallets' as const, label: 'المحافظ', icon: Wallet },
          ]
            .filter((s) => isPageVisibleForUser(viewUser, s.page))
            .slice(0, 5);
          if (mobileShortcuts.length < 2) return null;
          return (
            <nav
              aria-label="تنقل سريع"
              className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]"
            >
              <div
                className={`grid items-center h-14 ${
                  mobileShortcuts.length === 2
                    ? 'grid-cols-2'
                    : mobileShortcuts.length === 3
                    ? 'grid-cols-3'
                    : mobileShortcuts.length === 4
                    ? 'grid-cols-4'
                    : 'grid-cols-5'
                }`}
              >
                {mobileShortcuts.map((item) => {
                  const Icon = item.icon;
                  const active = nav.page === item.page;
                  return (
                    <button
                      key={item.page}
                      type="button"
                      onClick={() => navigateTo({ page: item.page } as NavTarget)}
                      className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                        active
                          ? 'text-indigo-700 dark:text-indigo-300 font-bold'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Icon className="w-[19px] h-[19px]" />
                      <span className="text-[10px] leading-none whitespace-nowrap">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>
          );
        })()}
      </div>

      {/* Transaction Modals */}
      {!isPreviewing && showNewIncoming && canAddIncoming && (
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

      {!isPreviewing && showNewOutgoing && canAddOutgoing && (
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

      {!isPreviewing && showInternalTransfer && canInternalTransfer && (
        <InternalTransferModal
          wallets={wallets}
          incoming={incoming}
          outgoing={outgoing}
          canViewProfitTotals={effectiveCanViewProfitTotals}
          onClose={() => setShowInternalTransfer(false)}
          onTransferred={() => loadWorkspaceData(user)}
        />
      )}

      {!isPreviewing && showCollectProfit && canCollectProfit && (
        <CollectProfitModal
          wallets={wallets}
          uncollectedProfitPiasters={summary.uncollectedProfitPiasters}
          onClose={() => setShowCollectProfit(false)}
          onCollected={() => loadWorkspaceData(user)}
        />
      )}

      {!isPreviewing && showProfileModal && (
        <ProfileEditModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => setUser(updated)}
        />
      )}

      {!isPreviewing && showLoginLogsModal && (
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
          user={viewUser}
          canViewProfitTotals={effectiveCanViewProfitTotals}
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

      {!isPreviewing && canUseMainChat(user) && <FloatingChatWidget user={user} />}
      {!isPreviewing && (
        <YearRollover2027Notice
          user={user}
          forcePreview={previewRollover2027}
          onClosePreview={() => setPreviewRollover2027(false)}
        />
      )}

      <SavingsCelebrationOverlay
        event={celebrationQueue[0] ?? null}
        onDismiss={() => setCelebrationQueue((q) => q.slice(1))}
      />
    </div>
  );
}
