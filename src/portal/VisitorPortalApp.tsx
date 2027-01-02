import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Loader2,
  LogOut,
  MessageCircle,
  Moon,
  MoreVertical,
  Phone,
  Share,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { PortalAdminPanel } from './PortalAdminPanel';
import { PortalChatPanel } from './PortalChatPanel';
import { PortalExchangeWizard } from './PortalExchangeWizard';
import { PortalLiveActivityToast } from './PortalLiveActivityToast';
import { PortalMemberPanel } from './PortalMemberPanel';
import { PortalProfileModal } from './PortalProfileModal';
import { getServiceIcon } from './PortalRequestForm';
import { PortalReviewsSection } from './PortalReviewsSection';
import { portalAuth } from './portalFirebase';
import {
  deletePortalPublicFeed,
  fetchPortalServices,
  fetchPortalSettings,
  setPortalPublicFeedPaused,
  signInPortalWithGoogle,
  signOutPortal,
  subscribeApprovedPortalReviews,
  subscribeMyPortalRequests,
  subscribeMyPortalThread,
  subscribePortalAuth,
  subscribePortalPublicFeed,
} from './portalService';
import {
  DEFAULT_PORTAL_SERVICES,
  DEFAULT_PORTAL_SETTINGS,
  canAccessPortalAdmin,
  hasPortalPermission,
  type PortalPublicFeedDoc,
  type PortalRequestDoc,
  type PortalReviewDoc,
  type PortalServiceDoc,
  type PortalSettingsDoc,
  type PortalThreadDoc,
  type PortalTransferType,
  type PortalUserDoc,
} from './types';

type PortalView = 'home' | 'request' | 'my-requests' | 'messages' | 'admin';

export const VisitorPortalApp: React.FC = () => {
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('portal_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return document.documentElement.classList.contains('dark');
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add('dark');
      try {
        localStorage.setItem('portal_theme', 'dark');
      } catch {
        // ignore
      }
    } else {
      document.documentElement.classList.remove('dark');
      try {
        localStorage.setItem('portal_theme', 'light');
      } catch {
        // ignore
      }
    }
  }, [dark]);

  const [view, setView] = useState<PortalView>('home');
  const [preselectedService, setPreselectedService] = useState<PortalTransferType | undefined>(undefined);

  const [user, setUser] = useState<PortalUserDoc | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [unauthorizedHost, setUnauthorizedHost] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);

  const [settings, setSettings] = useState<PortalSettingsDoc>(DEFAULT_PORTAL_SETTINGS);
  const [services, setServices] = useState<PortalServiceDoc[]>(DEFAULT_PORTAL_SERVICES);
  const [servicesFromFirestore, setServicesFromFirestore] = useState(false);

  const [myRequests, setMyRequests] = useState<PortalRequestDoc[]>([]);
  const [loadingMyRequests, setLoadingMyRequests] = useState(false);
  const [myThread, setMyThread] = useState<PortalThreadDoc | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);

  const [publicFeed, setPublicFeed] = useState<PortalPublicFeedDoc[]>([]);
  const [approvedReviews, setApprovedReviews] = useState<PortalReviewDoc[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [previewToastItem, setPreviewToastItem] = useState<PortalPublicFeedDoc | null>(null);
  const handleClearPreview = useCallback(() => setPreviewToastItem(null), []);
  const { isInstallable, isInstalled, isIOS, isAndroid, promptInstall } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  const handleInstallClick = async () => {
    if (!isInstalled && isInstallable) {
      await promptInstall();
      return;
    }
    setShowInstallGuide(true);
  };

  useEffect(() => {
    document.title = settings.portalTitle || 'بوابة خدمات التحويلات';
  }, [settings.portalTitle]);

  // Load public catalog & settings once
  useEffect(() => {
    let active = true;
    void (async () => {
      const [loadedSettings, loadedServices] = await Promise.all([
        fetchPortalSettings(),
        fetchPortalServices(),
      ]);
      if (!active) return;
      setSettings(loadedSettings);
      setServices(loadedServices.services);
      setServicesFromFirestore(loadedServices.isFromFirestore);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Subscribe strictly real completed transfers for live toast feed
  useEffect(() => {
    if (settings.showLiveFeedToasts === false) {
      setPublicFeed([]);
      return;
    }
    const unsub = subscribePortalPublicFeed(
      (list) => setPublicFeed(list),
      (err) => console.warn('Could not subscribe portalPublicFeed:', err)
    );
    return () => unsub();
  }, [settings.showLiveFeedToasts]);

  // Subscribe approved verified customer reviews
  useEffect(() => {
    setLoadingReviews(true);
    const unsub = subscribeApprovedPortalReviews(
      (list) => {
        setApprovedReviews(list);
        setLoadingReviews(false);
      },
      (err) => {
        console.warn('Could not subscribe approved portalReviews:', err);
        setLoadingReviews(false);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe persistent Google auth session
  useEffect(() => {
    const unsub = subscribePortalAuth(
      (profile) => {
        setUser(profile);
        if (profile) {
          setAuthError(null);
        }
        setAuthReady(true);
      },
      (err) => {
        console.error('Portal auth error:', err);
        if (!portalAuth.currentUser) {
          setAuthError('تعذر الاتصال بخدمة تسجيل الدخول حالياً. يرجى المحاولة مرة أخرى.');
        }
        setAuthReady(true);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe member's own requests
  useEffect(() => {
    if (!user?.uid) {
      setMyRequests([]);
      setLoadingMyRequests(false);
      return;
    }
    setLoadingMyRequests(true);
    const unsub = subscribeMyPortalRequests(
      user.uid,
      (list) => {
        setMyRequests(list);
        setLoadingMyRequests(false);
      },
      (err) => {
        console.warn('Could not load my portal requests:', err);
        setLoadingMyRequests(false);
      }
    );
    return () => unsub();
  }, [user?.uid]);

  // Subscribe member's 1-to-1 thread for live unread badge
  useEffect(() => {
    if (!user?.uid) {
      setMyThread(null);
      return;
    }
    const unsub = subscribeMyPortalThread(
      user.uid,
      (thread) => setMyThread(thread),
      (err) => console.warn('Could not subscribe my portal thread:', err)
    );
    return () => unsub();
  }, [user?.uid]);

  const handleGoogleSignIn = useCallback(async (): Promise<PortalUserDoc | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const profile = await signInPortalWithGoogle();
      setUser(profile);
      setAuthError(null);
      setUnauthorizedHost(null);
      return profile;
    } catch (err) {
      if (portalAuth.currentUser) {
        // Popup login succeeded; let live auth listener finish loading profile without flashing a false error
        setAuthError(null);
        return null;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        // user closed popup intentionally
      } else if (msg.includes('operation-not-allowed')) {
        setAuthError('تسجيل الدخول بحساب Google غير مفعّل بعد في إعدادات Firebase Authentication.');
      } else if (msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedHost(host || null);
        setAuthError(
          'هذا النطاق غير مصرح له بتسجيل الدخول عبر Google في إعدادات Firebase.'
        );
      } else {
        setUnauthorizedHost(null);
        setAuthError('تعذر تسجيل الدخول بحساب Google حالياً. يرجى إعادة المحاولة.');
      }
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = async () => {
    try {
      await signOutPortal();
    } finally {
      setUser(null);
      setMyRequests([]);
      setMyThread(null);
      setShowProfileModal(false);
      setPreselectedService(undefined);
      setAuthError(null);
      setView('home');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  const enabledServices = useMemo(() => services.filter((s) => s.isEnabled), [services]);
  const showAdminTab = canAccessPortalAdmin(user);
  const canManageFeed =
    hasPortalPermission(user, 'portal.requests.manage_status') ||
    hasPortalPermission(user, 'portal.settings.manage');

  const handlePauseFeedItem = useCallback(async (feedId: string) => {
    try {
      await setPortalPublicFeedPaused(feedId, true);
    } catch (err) {
      console.warn('Could not pause feed notification:', err);
    }
  }, []);

  const handleDeleteFeedItem = useCallback(async (feedId: string) => {
    try {
      await deletePortalPublicFeed(feedId);
    } catch (err) {
      console.warn('Could not delete feed notification:', err);
    }
  }, []);

  const openRequestForService = (type: PortalTransferType) => {
    setPreselectedService(type);
    setView('request');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const memberUnread = myThread?.unreadByMember ?? 0;

  const navItems: Array<{ id: PortalView; label: string; badge?: number }> = [
    { id: 'home', label: 'الخدمات' },
    { id: 'request', label: 'طلب تحويل' },
    { id: 'my-requests', label: 'طلباتي' },
    ...(user ? [{ id: 'messages' as PortalView, label: 'الرسائل', badge: memberUnread }] : []),
    ...(showAdminTab ? [{ id: 'admin' as PortalView, label: 'الإدارة' }] : []),
  ];

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Clean 3-zone top navigation bar */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <button
            type="button"
            onClick={() => setView('home')}
            className="text-sm sm:text-lg font-bold font-display text-slate-900 whitespace-nowrap truncate max-w-[130px] sm:max-w-none shrink cursor-pointer"
          >
            {settings.portalTitle}
          </button>

          <nav className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'text-teal-800 dark:text-teal-300 bg-teal-50/80 dark:bg-teal-950/40'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono-num">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              title={isInstalled ? 'الصفحة مثبّتة كتطبيق' : 'تثبيت الصفحة على جهازك'}
              aria-label={isInstalled ? 'الصفحة مثبّتة كتطبيق' : 'تثبيت الصفحة'}
              className={`h-9 px-2.5 rounded-lg border flex items-center justify-center gap-1.5 text-xs font-semibold transition cursor-pointer ${
                isInstalled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-teal-200 bg-teal-50/70 hover:bg-teal-100/80 text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300'
              }`}
            >
              {isInstalled ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
              <span className="hidden sm:inline">{isInstalled ? 'مثبّت' : 'تثبيت'}</span>
            </button>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="تبديل المظهر"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center transition cursor-pointer"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {!authReady ? (
              <div className="h-9 px-3 rounded-lg border border-slate-200 flex items-center gap-1.5 text-xs text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              </div>
            ) : user ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(true)}
                  title="تعديل الملف الشخصي"
                  className="inline-flex items-center gap-1.5 sm:gap-2 h-9 pl-2.5 pr-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-teal-500/50 text-xs font-semibold text-slate-800 cursor-pointer transition"
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName}
                      className="w-6 h-6 rounded-full object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-teal-50 text-teal-800 flex items-center justify-center font-bold shrink-0">
                      {user.displayName.slice(0, 1)}
                    </span>
                  )}
                  <span className="max-w-[92px] sm:max-w-[130px] truncate">{user.displayName}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="تسجيل الخروج"
                  className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 flex items-center justify-center transition cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-60"
              >
                {authBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>دخول Google</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden border-t border-slate-100 px-3 py-2 flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span
                    className={`inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-bold font-mono-num ${
                      active ? 'bg-white text-teal-800' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {authError && (
          <div className="p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-sm space-y-2">
            <div>{authError}</div>
            {unauthorizedHost && (
              <div className="text-xs text-rose-900 bg-white/80 border border-rose-200 rounded-lg p-2.5 space-y-1.5">
                <div>
                  أضف النطاق التالي في لوحة <strong>Firebase Console ← Authentication ← Settings ← Authorized domains</strong> (مشروع <span className="font-mono-num">ssss-35f83</span>):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono-num text-[11px] bg-rose-50 px-2 py-1 rounded border border-rose-200 break-all" dir="ltr">
                    {unauthorizedHost}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(unauthorizedHost).catch(() => {});
                      setCopiedHost(true);
                      setTimeout(() => setCopiedHost(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 bg-white hover:bg-rose-100 text-[11px] font-semibold text-rose-800 cursor-pointer"
                  >
                    {copiedHost ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedHost ? 'تم النسخ' : 'نسخ النطاق'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {settings.noticeBanner && (
          <div className="p-3.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-700">
            {settings.noticeBanner}
          </div>
        )}

        {!settings.isOpen && view === 'home' && (
          <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-sm">
            استقبال الطلبات الجديدة متوقف مؤقتاً. يمكنك تصفح الخدمات أو متابعة طلباتك السابقة.
          </div>
        )}

        {user && !user.isActive && (
          <div className="p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-sm">
            تم إيقاف حسابك مؤقتاً من قبل الإدارة. تواصل مع المشرف لإعادة التفعيل.
          </div>
        )}

        {/* ==================== HOME / SERVICES VIEW ==================== */}
        {view === 'home' && (
          <div className="space-y-8">
            <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-10">
              <div className="max-w-2xl space-y-4">
                <h1 className="text-2xl sm:text-4xl font-bold font-display text-slate-900 leading-tight">
                  خدمات التحويلات السريعة لجميع المحافظ والبنوك
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {settings.welcomeMessage}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPreselectedService(undefined);
                      setView('request');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition cursor-pointer"
                  >
                    <span>بدء تبديل / تحويل الآن</span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  {user ? (
                    <button
                      type="button"
                      onClick={() => setView('my-requests')}
                      className="px-5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium transition cursor-pointer"
                    >
                      متابعة طلباتي
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={authBusy}
                      className="px-5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium transition cursor-pointer disabled:opacity-60"
                    >
                      تسجيل الدخول بحساب Google
                    </button>
                  )}
                </div>

                <div className="pt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
                  {settings.workingHours && (
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {settings.workingHours}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                    دخول آمن ومثبت بحساب Google
                  </span>
                  {settings.contactPhone && (
                    <span className="inline-flex items-center gap-1.5 font-mono-num">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {settings.contactPhone}
                    </span>
                  )}
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <div className="flex items-end justify-between gap-2">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900">القنوات المتاحة للتحويل</h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    اضغط على أي قناة لبدء طلب استلام أو إرسال أو تبديل.
                  </p>
                </div>
              </div>

              {enabledServices.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  لا توجد قنوات تحويل مفعّلة حالياً.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {enabledServices.map((svc) => {
                    const Icon = getServiceIcon(svc.shortCode);
                    return (
                      <div
                        key={svc.id}
                        className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-teal-600/50 transition"
                      >
                        <div className="space-y-2.5">
                          <div className="w-10 h-10 rounded-lg bg-slate-100 text-teal-700 flex items-center justify-center">
                            <Icon className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="font-bold text-slate-900 text-sm">{svc.name}</h3>
                            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                              {svc.description}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2.5 pt-3 border-t border-slate-100">
                          {svc.availableAmountText && (
                            <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                              المتوفر: {svc.availableAmountText}
                            </div>
                          )}
                          <div className="text-xs text-slate-500 flex items-center justify-between gap-2">
                            <span>{svc.processingTime || 'سريع'}</span>
                            <span className="font-semibold text-teal-800 dark:text-teal-300 font-mono-num">
                              {typeof svc.commissionPercent === 'number'
                                ? `${svc.commissionPercent}% عمولة`
                                : svc.feeLabel || 'مرن'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => openRequestForService(svc.shortCode)}
                            className="w-full py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-teal-700 hover:text-white hover:border-teal-700 text-slate-800 text-xs font-semibold transition cursor-pointer"
                          >
                            اطلب هذه الخدمة
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="grid grid-cols-1 md:grid-cols-3 bg-white border border-slate-200 rounded-xl divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-200">
              <div className="p-5 space-y-1">
                <div className="font-mono-num text-xs font-semibold text-teal-700">01</div>
                <h3 className="text-sm font-bold text-slate-900">سجّل دخولك بـ Google</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  خطوة واحدة بدون كلمات مرور مع تثبيت الجلسة تلقائياً لمتابعة طلباتك في أي وقت.
                </p>
              </div>
              <div className="p-5 space-y-1">
                <div className="font-mono-num text-xs font-semibold text-teal-700">02</div>
                <h3 className="text-sm font-bold text-slate-900">أرسل تفاصيل التحويل</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  اختر المحفظة أو البنك والمبلغ لتحصل فوراً على رقم مرجعي خاص بطلبك.
                </p>
              </div>
              <div className="p-5 space-y-1">
                <div className="font-mono-num text-xs font-semibold text-teal-700">03</div>
                <h3 className="text-sm font-bold text-slate-900">تابع التنفيذ والردود</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  تظهر لك تحديثات الحالة وردود المشرف لحظياً داخل لوحة العضو الخاصة بك.
                </p>
              </div>
            </section>

            <PortalReviewsSection reviews={approvedReviews} loading={loadingReviews} />
          </div>
        )}

        {/* ==================== EXCHANGE WIZARD VIEW ==================== */}
        {view === 'request' && (
          <PortalExchangeWizard
            user={user}
            services={services}
            settings={settings}
            preselectedService={preselectedService}
            onRequireSignIn={handleGoogleSignIn}
            onGoToMyRequests={() => setView('my-requests')}
          />
        )}

        {/* ==================== MY REQUESTS / MEMBER VIEW ==================== */}
        {view === 'my-requests' &&
          (!user ? (
            <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
              <h2 className="text-lg font-bold text-slate-900">لوحة العضو وطلباتي</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                سجّل دخولك بحساب Google لتقديم الطلبات ومتابعة حالتها وقراءة ردود المشرفين. تبقى جلستك مثبتة تلقائياً على جهازك.
              </p>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="w-full h-11 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                تسجيل الدخول بحساب Google
              </button>
            </div>
          ) : (
            <PortalMemberPanel
              user={user}
              requests={myRequests}
              loading={loadingMyRequests}
              onNewRequest={() => {
                setPreselectedService(undefined);
                setView('request');
              }}
            />
          ))}

        {/* ==================== MESSAGES VIEW ==================== */}
        {view === 'messages' &&
          (!user ? (
            <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
              <MessageCircle className="w-8 h-8 text-teal-700 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">مراسلة المشرف</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                سجّل دخولك بحساب Google للتواصل المباشر مع المشرف عبر الرسائل الداخلية.
              </p>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="w-full h-11 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                تسجيل الدخول بحساب Google
              </button>
            </div>
          ) : (
            <PortalChatPanel
              mode="member"
              currentUser={user}
              memberThread={myThread}
            />
          ))}

        {/* ==================== ADMIN PANEL VIEW ==================== */}
        {view === 'admin' && user && showAdminTab && (
          <PortalAdminPanel
            currentUser={user}
            services={services}
            servicesFromFirestore={servicesFromFirestore}
            settings={settings}
            onServicesUpdated={(next, fromFs) => {
              setServices(next);
              setServicesFromFirestore(fromFs);
            }}
            onSettingsUpdated={(next) => setSettings(next)}
            onPreviewToast={() =>
              setPreviewToastItem({
                id: 'admin_preview',
                maskedNumber: '010****000',
                fromServiceName: 'فودافون كاش',
                toServiceName: 'إنستاباي',
                amountValue: 1500,
                currency: 'EGP',
                completedAtCairo: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
                completedAtMs: Date.now(),
              })
            }
          />
        )}
      </main>

      {/* Clean minimal footer */}
      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>{settings.portalTitle}</span>
          <div className="flex flex-wrap items-center gap-3">
            {settings.contactWhatsApp && (
              <a
                href={`https://wa.me/${settings.contactWhatsApp.replace(/[^0-9]/g, '')}`}
                target="_blank"
                rel="noreferrer"
                className="hover:text-teal-700 transition"
              >
                واتساب الدعم
              </a>
            )}
            {settings.contactPhone && (
              <span className="font-mono-num">{settings.contactPhone}</span>
            )}
          </div>
        </div>
      </footer>

      <PortalLiveActivityToast
        items={publicFeed}
        enabled={settings.showLiveFeedToasts !== false}
        intervalSec={settings.liveFeedIntervalSec ?? 45}
        soundEnabled={settings.liveFeedSoundEnabled !== false}
        previewItem={previewToastItem}
        onClearPreview={handleClearPreview}
        canManage={canManageFeed}
        onPauseItem={handlePauseFeedItem}
        onDeleteItem={handleDeleteFeedItem}
      />

      {showProfileModal && user && (
        <PortalProfileModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => setUser(updated)}
          onOpenMessages={() => setView('messages')}
        />
      )}

      {showInstallGuide && (
        <div
          className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => setShowInstallGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تثبيت الصفحة"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-2xl text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div className="flex items-center gap-2">
                {isInstalled ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                )}
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {isInstalled
                    ? 'الصفحة مثبّتة بالفعل'
                    : isIOS
                    ? 'تثبيت الصفحة على الآيفون'
                    : 'تثبيت الصفحة على جهازك'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInstalled ? (
              <p className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 rounded-xl p-3 leading-relaxed">
                أنت تستخدم الآن النسخة المثبّتة من البوابة. يمكنك تثبيتها على جهاز آخر باتباع الخطوات التالية:
              </p>
            ) : null}

            {isIOS ? (
              <ol className="text-sm text-slate-700 dark:text-slate-200 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>
                  اضغط على زر المشاركة <Share className="w-4 h-4 inline-block mx-1 text-teal-700" /> في شريط Safari بالأسفل.
                </li>
                <li>
                  مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية</strong> (Add to Home Screen).
                </li>
                <li>اضغط <strong>إضافة</strong> لتظهر الصفحة كأيقونة مباشرة على جهازك.</li>
              </ol>
            ) : isAndroid ? (
              <ol className="text-sm text-slate-700 dark:text-slate-200 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>
                  اضغط على قائمة الثلاث نقاط <MoreVertical className="w-4 h-4 inline-block mx-0.5 text-teal-700" /> أعلى المتصفح.
                </li>
                <li>
                  اختر <strong>تثبيت التطبيق</strong> أو <strong>الإضافة إلى الشاشة الرئيسية</strong>.
                </li>
                <li>اضغط <strong>تثبيت</strong> للوصول السريع في أي وقت.</li>
              </ol>
            ) : (
              <ol className="text-sm text-slate-700 dark:text-slate-200 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>اضغط على أيقونة التثبيت في شريط العنوان أو قائمة المتصفح (الثلاث نقاط).</li>
                <li>
                  اختر <strong>تثبيت</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong>.
                </li>
                <li>ستعمل الصفحة بعدها كنافذة مستقلة وسريعة على جهازك.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowInstallGuide(false)}
              className="w-full py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              فهمت
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
