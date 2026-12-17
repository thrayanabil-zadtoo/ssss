import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Coins,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Scale,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuditLogView, SettingsAndBackupView } from './components/AuditAndSettingsView.tsx';
import { DashboardView, type NavTarget } from './components/DashboardView.tsx';
import { IncomingView } from './components/IncomingView.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { OutgoingView } from './components/OutgoingView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { ProfitsView } from './components/ProfitsView.tsx';
import { ReconciliationView } from './components/ReconciliationView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SupervisorsView } from './components/SupervisorsView.tsx';
import { CollectProfitModal, NewIncomingModal, NewOutgoingModal } from './components/TransactionModals.tsx';
import { WalletsView } from './components/WalletsView.tsx';
import { onAuthStateChanged } from 'firebase/auth';
import { api, setActiveWorkspaceId, setAuthToken } from './lib/api.ts';
import { auth } from './lib/firebase.ts';
import type { PrintableReportData } from './lib/exportUtils.ts';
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
  WalletRecord,
} from './shared/types.ts';

const EMPTY_SUMMARY: DashboardSummary = {
  totalOpeningBalancePiasters: 0,
  totalIncomingPiasters: 0,
  totalOutgoingPiasters: 0,
  totalAdjustmentsPiasters: 0,
  availableBookBalancePiasters: 0,
  netAvailableAfterProfitPiasters: 0,
  totalProfitDuePiasters: 0,
  totalBankFeesPiasters: 0,
  netProfitAfterBankFeesPiasters: 0,
  totalProfitCollectedPiasters: 0,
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

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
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
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [showNewIncoming, setShowNewIncoming] = useState(false);
  const [showNewOutgoing, setShowNewOutgoing] = useState(false);
  const [showCollectProfit, setShowCollectProfit] = useState(false);
  const [printReport, setPrintReport] = useState<PrintableReportData | null>(null);
  const [inspectedBranch, setInspectedBranch] = useState<AuthUser | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setAuthToken(null);
        setUser(null);
        setAuthChecking(false);
        return;
      }
      try {
        setAuthToken(fbUser.uid);
        const res = await api.me();
        if (!active) return;
        setUser(res.user);
      } catch {
        if (!active) return;
        setAuthToken(null);
        setUser(null);
      } finally {
        if (active) setAuthChecking(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const getDefaultNavForUser = (u: AuthUser): NavTarget => {
    if (userHasPermission(u, 'view.dashboard')) return { page: 'dashboard' };
    if (userHasPermission(u, 'view.incoming') || userHasPermission(u, 'op.incoming.create')) return { page: 'incoming' };
    if (userHasPermission(u, 'view.outgoing') || userHasPermission(u, 'op.outgoing.create')) return { page: 'outgoing' };
    if (userHasPermission(u, 'view.profits')) return { page: 'profits' };
    if (userHasPermission(u, 'view.wallets')) return { page: 'wallets' };
    if (userHasPermission(u, 'view.reports')) return { page: 'reports' };
    return { page: 'dashboard' };
  };

  const loadWorkspaceData = useCallback(async (activeUser: AuthUser) => {
    if (activeUser.mustChangePassword) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const tasks: Promise<void>[] = [];

      tasks.push(
        api.getSettings().then((r) => setSettings(r.settings)).catch(() => {})
      );

      if (userHasPermission(activeUser, 'view.dashboard')) {
        tasks.push(
          api.dashboard().then((r) => {
            setSummary(r.summary);
            setCanViewProfitTotals(r.canViewProfitTotals);
            setSettings(r.settings);
          })
        );
      }

      if (
        userHasPermission(activeUser, 'view.wallets') ||
        userHasPermission(activeUser, 'op.incoming.create') ||
        userHasPermission(activeUser, 'op.outgoing.create') ||
        userHasPermission(activeUser, 'op.profit.collect') ||
        userHasPermission(activeUser, 'view.reports')
      ) {
        tasks.push(api.listWallets().then((r) => setWallets(r.wallets)));
      }

      if (
        userHasPermission(activeUser, 'view.incoming') ||
        userHasPermission(activeUser, 'view.profits') ||
        userHasPermission(activeUser, 'view.reports')
      ) {
        tasks.push(api.listIncoming().then((r) => setIncoming(r.transactions)));
      }

      if (userHasPermission(activeUser, 'view.outgoing') || userHasPermission(activeUser, 'view.reports')) {
        tasks.push(api.listOutgoing().then((r) => setOutgoing(r.transactions)));
      }

      if (userHasPermission(activeUser, 'view.profits') || userHasPermission(activeUser, 'view.reports') || userHasPermission(activeUser, 'fin.profits.view_totals')) {
        tasks.push(
          api.listProfits().then((r) => {
            setCollections(r.collections);
            setSummary(r.summary);
            setCanViewProfitTotals(r.canViewTotals);
          })
        );
      }

      if (userHasPermission(activeUser, 'view.outgoing') || userHasPermission(activeUser, 'op.outgoing.create') || userHasPermission(activeUser, 'view.reports')) {
        tasks.push(api.listRecipients().then((r) => setRecipients(r.recipients)));
      }

      if (
        userHasPermission(activeUser, 'view.wallets') ||
        userHasPermission(activeUser, 'view.reports') ||
        userHasPermission(activeUser, 'fin.reversal.create') ||
        userHasPermission(activeUser, 'fin.adjustment.approve')
      ) {
        tasks.push(api.listAdjustments().then((r) => setAdjustments(r.adjustments)));
      }

      await Promise.all(tasks);
    } catch (err: any) {
      setDataError(err?.message || 'تعذر تحميل البيانات المحاسبية، يرجى إعادة المحاولة.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (user && !user.mustChangePassword) {
      loadWorkspaceData(user);
    }
  }, [user, loadWorkspaceData]);

  const handleAuthenticated = (loggedUser: AuthUser) => {
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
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
    setActiveWorkspaceId(null);
    setInspectedBranch(null);
    setAuthToken(null);
    setUser(null);
    setWallets([]);
    setIncoming([]);
    setOutgoing([]);
    setCollections([]);
  };

  const handlePrintReport = (report: PrintableReportData) => {
    setPrintReport(report);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-600">
        جارٍ التحقق من الجلسة والاتصال بقاعدة البيانات...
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
  }[] = [
    { page: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, visible: userHasPermission(user, 'view.dashboard') },
    { page: 'incoming', label: 'تفاصيل الوارد', icon: ArrowDownLeft, visible: userHasPermission(user, 'view.incoming') },
    { page: 'outgoing', label: 'تفاصيل الصادر', icon: ArrowUpRight, visible: userHasPermission(user, 'view.outgoing') },
    { page: 'profits', label: 'الأرباح والتحصيل', icon: Coins, visible: userHasPermission(user, 'view.profits') },
    { page: 'wallets', label: 'المحافظ والحسابات', icon: Wallet, visible: userHasPermission(user, 'view.wallets') },
    {
      page: 'reconciliation',
      label: 'المطابقة والتسويات',
      icon: Scale,
      visible:
        userHasPermission(user, 'view.wallets') ||
        userHasPermission(user, 'fin.reversal.create') ||
        userHasPermission(user, 'fin.adjustment.approve'),
    },
    { page: 'reports', label: 'التقارير والتصدير', icon: BarChart3, visible: userHasPermission(user, 'view.reports') },
    {
      page: 'supervisors',
      label: 'إدارة المشرفين',
      icon: Users,
      visible:
        user.accountScope === 'shared_main' &&
        (userHasPermission(user, 'admin.users.create') ||
          userHasPermission(user, 'admin.users.permissions') ||
          userHasPermission(user, 'admin.users.toggle')),
    },
    { page: 'audit', label: 'سجل التدقيق', icon: FileSearch, visible: userHasPermission(user, 'view.audit') },
    {
      page: 'settings',
      label: 'الإعدادات والنسخ',
      icon: Settings,
      visible: user.accountScope === 'shared_main' && (userHasPermission(user, 'admin.settings') || userHasPermission(user, 'admin.backups')),
    },
  ];

  const visibleNavItems = navItems.filter((item) => item.visible);
  const currentTitle = navItems.find((n) => n.page === nav.page)?.label || 'تحويلات';

  const canAddIncoming = userHasPermission(user, 'op.incoming.create');
  const canAddOutgoing = userHasPermission(user, 'op.outgoing.create');
  const canCollectProfit = userHasPermission(user, 'op.profit.collect');

  const navigateTo = (target: NavTarget) => {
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
              <div className="text-lg font-bold text-slate-900 leading-tight">تحويلات</div>
              <div className="text-xs text-slate-500">الإدارة المحاسبية</div>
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
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200 space-y-3">
            <div className="text-xs">
              <div className="font-bold text-slate-900">{user.fullName}</div>
              <div className="text-slate-500 font-mono-num">
                {user.username} ·{' '}
                {user.isSuperAdmin
                  ? 'المدير العام'
                  : user.accountScope === 'isolated_branch'
                  ? 'حساب فرعي مستقل'
                  : `${user.permissions.length} صلاحية`}
              </div>
            </div>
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
                <span className="text-lg font-bold text-slate-900">تحويلات</span>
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
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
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
                className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
                aria-label="القائمة"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{currentTitle}</h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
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

            {loadingData && wallets.length === 0 && incoming.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">جارٍ تحميل البيانات المحاسبية...</div>
            ) : (
              <>
                {nav.page === 'dashboard' && (
                  <DashboardView
                    user={user}
                    summary={summary}
                    canViewProfitTotals={canViewProfitTotals}
                    wallets={wallets}
                    onNavigate={navigateTo}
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
                    collections={collections}
                    wallets={wallets}
                    canViewTotals={canViewProfitTotals}
                    initialTab={nav.tab}
                    onOpenCollectProfit={() => setShowCollectProfit(true)}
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
                    canViewProfitTotals={canViewProfitTotals}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {nav.page === 'supervisors' && (
                  <SupervisorsView currentUser={user} onInspectBranch={handleInspectBranch} />
                )}

                {nav.page === 'audit' && <AuditLogView />}

                {nav.page === 'settings' && (
                  <SettingsAndBackupView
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
      {showNewIncoming && (
        <NewIncomingModal
          user={user}
          wallets={wallets}
          settings={settings}
          onClose={() => setShowNewIncoming(false)}
          onCreated={() => loadWorkspaceData(user)}
        />
      )}

      {showNewOutgoing && (
        <NewOutgoingModal
          user={user}
          wallets={wallets}
          recipients={recipients}
          settings={settings}
          onClose={() => setShowNewOutgoing(false)}
          onCreated={() => loadWorkspaceData(user)}
        />
      )}

      {showCollectProfit && (
        <CollectProfitModal
          wallets={wallets}
          uncollectedProfitPiasters={summary.uncollectedProfitPiasters}
          onClose={() => setShowCollectProfit(false)}
          onCollected={() => loadWorkspaceData(user)}
        />
      )}

      {/* Printable Arabic RTL Report Container (visible only during print/PDF) */}
      {printReport && (
        <div className="hidden print-only p-6 text-slate-900" dir="rtl">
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
  );
}
