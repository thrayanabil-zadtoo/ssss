import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Send,
  ShieldAlert,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import {
  disableAppNotifications,
  dismissPostInstallNotificationPrompt,
  getAppNotificationsState,
  requestAndEnableAppNotifications,
  sendTestAppNotification,
  setAppNotificationSoundEnabled,
  subscribeToAppNotificationsState,
  type AppNotificationsState,
  type NotificationScope,
} from '../lib/appNotifications.ts';

function getScopeCopy(scope: NotificationScope) {
  if (scope === 'admin') {
    return {
      subtitle: 'المحادثات، إضافة وارد، وإضافة صادر فقط',
      activeDesc: 'تصلك تنبيهات فورية للمحادثات، إضافة وارد، وإضافة صادر فقط.',
      inactiveDesc: 'فعّلها ليصلك تنبيه فوري للمحادثات، إضافة وارد، وإضافة صادر فقط.',
      bannerDesc: 'تم تثبيت التطبيق بنجاح — فعّل الإشعارات للمحادثات، إضافة وارد، وإضافة صادر فقط.',
      cardTitle: 'إشعارات المشرف العام على هذا الجهاز',
      cardActive: 'الإشعارات مفعّلة للمحادثات، إضافة وارد، وإضافة صادر فقط.',
      cardInactive: 'فعّل إشعارات الجهاز للمحادثات، إضافة وارد، وإضافة صادر فقط.',
    };
  }
  return {
    subtitle: 'إشعارات المحادثة فقط',
    activeDesc: 'تصلك تنبيهات فورية عند وصول رسائل المحادثة فقط.',
    inactiveDesc: 'فعّلها ليصلك تنبيه فوري عند وصول رسائل المحادثة فقط.',
    bannerDesc: 'تم تثبيت التطبيق بنجاح — فعّل الإشعارات ليصلك تنبيه فوري عند وصول رسائل المحادثة فقط.',
    cardTitle: 'إشعارات المحادثة على هذا الجهاز',
    cardActive: 'الإشعارات مفعّلة لإشعارات المحادثة فقط.',
    cardInactive: 'فعّل إشعارات الجهاز لإشعارات المحادثة فقط.',
  };
}

export function useAppNotifications() {
  const [state, setState] = useState<AppNotificationsState>(() => getAppNotificationsState());
  const { isInstalled } = usePWAInstall();

  const refresh = useCallback(() => {
    setState(getAppNotificationsState());
  }, []);

  useEffect(() => {
    refresh();
    return subscribeToAppNotificationsState(refresh);
  }, [refresh]);

  return {
    ...state,
    isInstalled: isInstalled || state.isStandalone,
    refresh,
  };
}

interface NotificationSettingsModalProps {
  scope: NotificationScope;
  onClose: () => void;
}

export const NotificationSettingsModal: React.FC<NotificationSettingsModalProps> = ({ scope, onClose }) => {
  const notif = useAppNotifications();
  const copy = getScopeCopy(scope);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'warn' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleEnable = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await requestAndEnableAppNotifications(scope);
      if (res.status === 'granted') {
        setFeedback({ tone: 'success', text: 'تم تفعيل الإشعارات بنجاح وإرسال إشعار تأكيد.' });
      } else if (res.status === 'denied') {
        setFeedback({
          tone: 'error',
          text: 'تم رفض الإذن من الجهاز. يمكنك السماح بها يدوياً من إعدادات التطبيق أو المتصفح بالأسفل.',
        });
      } else if (res.status === 'unsupported') {
        setFeedback({
          tone: 'warn',
          text: notif.isIOS && !notif.isInstalled
            ? 'على أجهزة الآيفون يجب أولاً تثبيت التطبيق على الشاشة الرئيسية لتفعيل الإشعارات.'
            : 'هذا المتصفح لا يدعم إشعارات النظام حالياً.',
        });
      } else {
        setFeedback({ tone: 'warn', text: 'لم يتم تأكيد إذن الإشعارات. اضغط تفعيل مرة أخرى واختر «سماح».' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = () => {
    disableAppNotifications();
    setFeedback({ tone: 'warn', text: 'تم إيقاف إشعارات النظام على هذا الجهاز. يمكنك إعادة تفعيلها في أي وقت.' });
  };

  const handleTest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const ok = await sendTestAppNotification();
      if (ok) {
        setFeedback({ tone: 'success', text: 'تم إرسال إشعار تجريبي إلى هذا الجهاز.' });
      } else {
        setFeedback({ tone: 'warn', text: 'تعذر إرسال إشعار النظام، تأكد من السماح بالإشعارات في إعدادات الجهاز.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const statusConfig = notif.enabled
    ? {
        label: 'مفعّلة وتعمل',
        desc: copy.activeDesc,
        bg: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        icon: <BellRing className="w-5 h-5 text-emerald-600 shrink-0" />,
      }
    : notif.permission === 'denied'
    ? {
        label: 'محظورة من الجهاز',
        desc: 'قام المتصفح أو النظام بحظر الإشعارات لهذا التطبيق.',
        bg: 'bg-rose-50 border-rose-200 text-rose-900',
        icon: <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />,
      }
    : !notif.supported
    ? {
        label: 'غير متاحة حالياً',
        desc: notif.isIOS && !notif.isInstalled
          ? 'على الآيفون (iOS 16.4+) يجب إضافة التطبيق إلى الشاشة الرئيسية أولاً ثم فتحه لتفعيل الإشعارات.'
          : 'المتصفح الحالي لا يدعم إشعارات النظام.',
        bg: 'bg-slate-50 border-slate-200 text-slate-800',
        icon: <Smartphone className="w-5 h-5 text-slate-500 shrink-0" />,
      }
    : {
        label: notif.permission === 'granted' ? 'متوقفة مؤقتاً' : 'غير مفعّلة بعد',
        desc: copy.inactiveDesc,
        bg: 'bg-amber-50 border-amber-200 text-amber-950',
        icon: <BellOff className="w-5 h-5 text-amber-600 shrink-0" />,
      };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="إعدادات إشعارات التطبيق"
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden text-right"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/30 text-amber-300 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold">إشعارات تطبيق اموال</h3>
              <p className="text-[11px] text-slate-300">{copy.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className={`p-3.5 rounded-xl border flex items-start gap-3 ${statusConfig.bg}`}>
            {statusConfig.icon}
            <div className="min-w-0">
              <div className="text-xs font-extrabold">{statusConfig.label}</div>
              <p className="text-xs mt-0.5 leading-relaxed opacity-90">{statusConfig.desc}</p>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs leading-relaxed font-medium ${
                feedback.tone === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : feedback.tone === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Primary Action */}
          {notif.supported && notif.permission !== 'denied' && (
            <div className="flex flex-wrap gap-2">
              {notif.enabled ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTest()}
                    className="flex-1 min-w-[140px] py-2.5 px-3.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>تجربة إشعار</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDisable}
                    className="py-2.5 px-4 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    إيقاف
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEnable()}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-extrabold bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-amber-300 dark:text-slate-950 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <BellRing className="w-4 h-4" />
                  <span>{busy ? 'جارٍ طلب الإذن...' : 'تفعيل الإشعارات الآن'}</span>
                </button>
              )}
            </div>
          )}

          {/* Denied instructions */}
          {notif.permission === 'denied' && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 space-y-1.5 leading-relaxed">
              <div className="font-bold text-slate-900 dark:text-white">كيفية إعادة السماح بالإشعارات:</div>
              {notif.isAndroid ? (
                <ol className="list-decimal list-inside space-y-1">
                  <li>افتح إعدادات الهاتف ← التطبيقات ← تطبيق <strong>اموال</strong> (أو Chrome).</li>
                  <li>اختر <strong>الإشعارات</strong> ثم فعّل خيار <strong>السماح بالإشعارات</strong>.</li>
                  <li>ارجع إلى التطبيق واضغط زر <strong>تفعيل الإشعارات</strong>.</li>
                </ol>
              ) : (
                <ol className="list-decimal list-inside space-y-1">
                  <li>اضغط أيقونة الإعدادات/القفل بجانب رابط التطبيق أو إعدادات الموقع.</li>
                  <li>غيّر إذن <strong>الإشعارات</strong> من حظر إلى <strong>سماح</strong>.</li>
                  <li>أعد تحميل الصفحة لتتحدث الحالة تلقائياً.</li>
                </ol>
              )}
            </div>
          )}

          {/* Sound toggle */}
          <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 cursor-pointer">
            <span className="flex items-center gap-2.5 min-w-0">
              {notif.soundEnabled ? (
                <Volume2 className="w-4 h-4 text-indigo-600 shrink-0" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span>
                <span className="block text-xs font-bold text-slate-900 dark:text-white">صوت جرس التنبيه</span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  تشغيل نغمة لطيفة عند وصول إشعار جديد
                </span>
              </span>
            </span>
            <input
              type="checkbox"
              checked={notif.soundEnabled}
              onChange={(e) => setAppNotificationSoundEnabled(e.target.checked)}
              className="w-4 h-4 accent-slate-900 shrink-0"
            />
          </label>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            تعمل الإشعارات على هذا الجهاز أثناء فتح التطبيق أو عمله في الخلفية بعد التثبيت، وإعدادها خاص بكل جهاز على حدة.
          </p>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

interface NotificationSettingsButtonProps {
  scope: NotificationScope;
  className?: string;
}

/**
 * Sidebar & Mobile Drawer button right below PWAInstallButton.
 */
export const NotificationSettingsButton: React.FC<NotificationSettingsButtonProps> = ({
  scope,
  className = '',
}) => {
  const notif = useAppNotifications();
  const [open, setOpen] = useState(false);

  const toneClass = notif.enabled
    ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
    : notif.permission === 'denied'
    ? 'text-rose-800 bg-rose-50 hover:bg-rose-100 border-rose-200'
    : notif.isInstalled
    ? 'text-amber-950 bg-amber-50 hover:bg-amber-100 border-amber-300'
    : 'text-slate-700 bg-white hover:bg-slate-50 border-slate-200';

  const label = notif.enabled
    ? scope === 'admin'
      ? 'الإشعارات مفعّلة'
      : 'إشعارات المحادثة مفعّلة'
    : notif.permission === 'denied'
    ? 'الإشعارات محظورة'
    : scope === 'admin'
    ? 'تفعيل الإشعارات'
    : 'تفعيل إشعارات المحادثة';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`w-full px-3 py-2 text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer border ${toneClass} ${className}`}
      >
        {notif.enabled ? (
          <BellRing className="w-4 h-4 shrink-0 text-emerald-600" />
        ) : notif.permission === 'denied' ? (
          <BellOff className="w-4 h-4 shrink-0 text-rose-600" />
        ) : (
          <Bell className="w-4 h-4 shrink-0 text-amber-600" />
        )}
        <span>{label}</span>
      </button>

      {open && <NotificationSettingsModal scope={scope} onClose={() => setOpen(false)} />}
    </>
  );
};

interface PostInstallNotificationsBannerProps {
  scope: NotificationScope;
}

/**
 * One-time dismissible banner shown automatically inside the installed PWA
 * when notification permission has not been decided yet.
 */
export const PostInstallNotificationsBanner: React.FC<PostInstallNotificationsBannerProps> = ({ scope }) => {
  const notif = useAppNotifications();
  const copy = getScopeCopy(scope);
  const [busy, setBusy] = useState(false);
  const [justEnabled, setJustEnabled] = useState(false);

  if (justEnabled) {
    return (
      <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-900">
        <div className="flex items-center gap-2 font-bold">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>تم تفعيل إشعارات تطبيق اموال بنجاح.</span>
        </div>
        <button
          type="button"
          onClick={() => setJustEnabled(false)}
          className="p-1 text-emerald-700 hover:bg-emerald-100 rounded-lg cursor-pointer"
          aria-label="إخفاء"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const shouldShow =
    notif.isInstalled &&
    notif.supported &&
    notif.permission === 'default' &&
    !notif.promptDismissed;

  if (!shouldShow) return null;

  const handleEnable = async () => {
    setBusy(true);
    try {
      const res = await requestAndEnableAppNotifications(scope);
      if (res.status === 'granted') {
        setJustEnabled(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="تفعيل إشعارات التطبيق"
      className="mb-4 rounded-2xl bg-slate-900 text-white border border-slate-800 px-4 py-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/30 text-amber-300 flex items-center justify-center shrink-0">
          <BellRing className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="text-xs sm:text-sm font-extrabold text-white">
            {scope === 'admin' ? 'تفعيل إشعارات تطبيق اموال' : 'تفعيل إشعارات المحادثة'}
          </div>
          <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 leading-relaxed">
            {copy.bannerDesc}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleEnable()}
          className="px-3.5 py-2 text-xs font-extrabold rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 cursor-pointer disabled:opacity-50"
        >
          {busy ? 'جارٍ التفعيل...' : 'تفعيل الإشعارات'}
        </button>
        <button
          type="button"
          onClick={dismissPostInstallNotificationPrompt}
          className="px-3 py-2 text-xs font-semibold rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          لاحقاً
        </button>
      </div>
    </div>
  );
};

interface NotificationSettingsCardProps {
  scope: NotificationScope;
}

/**
 * Reusable card inside Settings & Backup view.
 */
export const NotificationSettingsCard: React.FC<NotificationSettingsCardProps> = ({ scope }) => {
  const notif = useAppNotifications();
  const copy = getScopeCopy(scope);
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            {notif.enabled ? <BellRing className="w-5 h-5 text-emerald-600" /> : <Bell className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{copy.cardTitle}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {notif.enabled
                ? copy.cardActive
                : notif.permission === 'denied'
                ? 'الإشعارات محظورة حالياً من إعدادات المتصفح أو الهاتف.'
                : copy.cardInactive}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className={`px-4 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
            notif.enabled
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              : 'bg-slate-900 text-amber-300 border-slate-900 hover:bg-slate-800'
          }`}
        >
          {notif.enabled ? 'إدارة الإشعارات' : 'تفعيل الإشعارات'}
        </button>
      </div>

      {modalOpen && <NotificationSettingsModal scope={scope} onClose={() => setModalOpen(false)} />}
    </div>
  );
};
