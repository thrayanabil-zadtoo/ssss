import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  FileSearch,
  Fingerprint,
  History,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  clearBiometricRegistration,
  getBiometricRegistration,
  isBiometricSupported,
  isPlatformAuthenticatorAvailable,
  registerBiometricForUser,
  type BiometricRegistration,
} from '../lib/biometricAuth.ts';
import type { AuthUser, LoginLogEntry, LoginLogRoleCategory } from '../shared/types.ts';

function parseClientInfo(raw: string): string {
  const value = (raw || '').trim();
  if (!value) return 'غير محدد';
  if (value.toLowerCase() === 'web') return 'متصفح ويب';

  let os = '';
  if (/iPhone/i.test(value)) os = 'iPhone';
  else if (/iPad/i.test(value)) os = 'iPad';
  else if (/Android/i.test(value)) os = 'Android';
  else if (/Windows/i.test(value)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(value)) os = 'macOS';
  else if (/Linux/i.test(value)) os = 'Linux';

  let browser = '';
  if (/EdgA?|EdgiOS/i.test(value)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(value)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(value)) browser = 'Samsung Internet';
  else if (/Chrome\/|CriOS/i.test(value)) browser = 'Chrome';
  else if (/Firefox\/|FxiOS/i.test(value)) browser = 'Firefox';
  else if (/Safari\//i.test(value)) browser = 'Safari';

  if (browser && os) return `${browser} · ${os}`;
  if (browser) return browser;
  if (os) return os;
  return value.length > 44 ? `${value.slice(0, 44)}...` : value;
}

function getSessionEventMeta(actionType: string): { label: string; isLogin: boolean } {
  if (actionType === 'auth.logout') {
    return { label: 'تسجيل خروج', isLogin: false };
  }
  if (actionType === 'auth.bootstrap_admin') {
    return { label: 'تأسيس الحساب', isLogin: true };
  }
  return { label: 'تسجيل دخول', isLogin: true };
}

function getRoleCategoryLabel(category?: LoginLogRoleCategory): string {
  switch (category) {
    case 'super_admin':
      return 'مدير عام';
    case 'branch_owner':
      return 'مشرف مستقل';
    case 'branch_sub':
    case 'main_sub':
    default:
      return 'مشرف فرعي';
  }
}

interface ProfileEditModalProps {
  user: AuthUser;
  onClose: () => void;
  onUpdated: (user: AuthUser) => void;
  onBiometricChanged?: () => void;
}

export const ProfileEditModal: React.FC<ProfileEditModalProps> = ({
  user,
  onClose,
  onUpdated,
  onBiometricChanged,
}) => {
  const [fullName, setFullName] = useState(user.fullName || '');
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSuccess, setNameSuccess] = useState<string | null>(null);

  const [passwordSectionOpen, setPasswordSectionOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [bioSupported] = useState<boolean>(() => isBiometricSupported());
  const [bioAvailable, setBioAvailable] = useState<boolean>(false);
  const [bioChecked, setBioChecked] = useState<boolean>(false);
  const [bioReg, setBioReg] = useState<BiometricRegistration | null>(() => getBiometricRegistration());
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const [bioSuccess, setBioSuccess] = useState<string | null>(null);

  const isBusy = savingName || savingPassword || bioBusy;
  const bioEnabledForMe = Boolean(bioReg && bioReg.userId === user.id);

  useEffect(() => {
    let active = true;
    isPlatformAuthenticatorAvailable().then((avail) => {
      if (!active) return;
      setBioAvailable(avail);
      setBioChecked(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isBusy]);

  const cleanName = fullName.trim().replace(/\s+/g, ' ');
  const nameChanged = cleanName !== (user.fullName || '').trim();

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameError(null);
    setNameSuccess(null);

    if (!cleanName) {
      setNameError('يرجى إدخال الاسم الشخصي.');
      return;
    }
    if (cleanName.length > 120) {
      setNameError('الاسم الشخصي يجب ألا يتجاوز 120 حرفاً.');
      return;
    }
    if (!nameChanged) return;

    setSavingName(true);
    try {
      const res = await api.updateOwnProfile(cleanName);
      onUpdated(res.user);
      setFullName(res.user.fullName);
      setNameSuccess('تم تحديث الاسم الشخصي بنجاح.');
    } catch (err: any) {
      setNameError(err?.message || 'تعذر تحديث الاسم الشخصي، يرجى المحاولة مرة أخرى.');
    } finally {
      setSavingName(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword) {
      setPasswordError('يرجى إدخال كلمة المرور الحالية لتأكيد التغيير.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('تأكيد كلمة المرور الجديدة غير متطابق.');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور الحالية.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      onUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('تم تغيير كلمة المرور بنجاح.');
    } catch (err: any) {
      setPasswordError(err?.message || 'تعذر تغيير كلمة المرور، يرجى المحاولة مرة أخرى.');
    } finally {
      setSavingPassword(false);
    }
  };

  const togglePasswordSection = () => {
    setPasswordSectionOpen((prev) => {
      const next = !prev;
      if (!next) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordError(null);
        setPasswordSuccess(null);
      }
      return next;
    });
  };

  const handleEnableBiometric = async () => {
    setBioError(null);
    setBioSuccess(null);
    setBioBusy(true);
    try {
      const res = await registerBiometricForUser({
        id: user.id,
        username: user.username,
        fullName: user.fullName || user.username,
      });
      if (res.ok) {
        setBioReg(res.registration);
        setBioSuccess(
          bioEnabledForMe
            ? 'تم تحديث البصمة على هذا الجهاز بنجاح.'
            : 'تم تفعيل الدخول والقفل بالبصمة على هذا الجهاز بنجاح.'
        );
        onBiometricChanged?.();
      } else {
        setBioError(res.error);
      }
    } finally {
      setBioBusy(false);
    }
  };

  const handleDisableBiometric = () => {
    setBioError(null);
    setBioSuccess(null);
    clearBiometricRegistration();
    setBioReg(null);
    setBioSuccess('تم إلغاء تفعيل البصمة على هذا الجهاز.');
    onBiometricChanged?.();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-edit-title"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-amber-300 flex items-center justify-center shrink-0">
              <UserRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="profile-edit-title" className="text-base font-bold text-slate-900 truncate">
                تعديل الاسم وكلمة المرور
              </h2>
              <p className="text-xs text-slate-500 truncate">
                اسم المستخدم: <span className="font-mono-num text-slate-700">{user.username}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="إغلاق"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Independent Form 1: Personal Name (never requires password) */}
          <form onSubmit={handleSaveName} autoComplete="off" className="space-y-3">
            <label htmlFor="profile-full-name" className="block text-sm font-semibold text-slate-900">
              الاسم الشخصي
            </label>

            {nameError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 leading-relaxed">
                {nameError}
              </div>
            )}

            {nameSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{nameSuccess}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="profile-full-name"
                type="text"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (nameError) setNameError(null);
                  if (nameSuccess) setNameSuccess(null);
                }}
                maxLength={120}
                autoComplete="off"
                placeholder="اكتب اسمك الكامل كما يظهر في لوحة التحكم"
                className="flex-1 px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
              <button
                type="submit"
                disabled={savingName || !nameChanged}
                className="px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {savingName ? 'جارٍ الحفظ...' : 'حفظ الاسم'}
              </button>
            </div>
            <p className="text-xs text-slate-500">
              يمكنك تعديل وحفظ الاسم مباشرة دون الحاجة لإدخال كلمة المرور.
            </p>
          </form>

          {/* Independent Form 2: Password (collapsed by default to avoid browser autofill) */}
          <div className="pt-4 border-t border-slate-200 space-y-3.5">
            <button
              type="button"
              onClick={togglePasswordSection}
              aria-expanded={passwordSectionOpen}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border border-slate-200 bg-slate-50/80 hover:bg-slate-100/80 text-right transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <KeyRound className="w-4 h-4 text-slate-700 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-900">تغيير كلمة المرور</span>
                  <span className="block text-xs text-slate-500">
                    اختياري — اضغط هنا فقط إذا أردت تحديث كلمة المرور
                  </span>
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                  passwordSectionOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {passwordSectionOpen && (
              <form onSubmit={handleSavePassword} autoComplete="off" className="space-y-3.5 pt-1">
                {passwordError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 leading-relaxed">
                    {passwordError}
                  </div>
                )}

                {passwordSuccess && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{passwordSuccess}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="profile-current-password" className="block text-xs font-medium text-slate-700">
                    كلمة المرور الحالية
                  </label>
                  <div className="relative">
                    <input
                      id="profile-current-password"
                      type={showCurrent ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (passwordError) setPasswordError(null);
                        if (passwordSuccess) setPasswordSuccess(null);
                      }}
                      autoComplete="current-password"
                      placeholder="أدخل كلمة المرور الحالية"
                      className="w-full pr-3.5 pl-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((v) => !v)}
                      aria-label={showCurrent ? 'إخفاء كلمة المرور الحالية' : 'إظهار كلمة المرور الحالية'}
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="profile-new-password" className="block text-xs font-medium text-slate-700">
                      كلمة المرور الجديدة
                    </label>
                    <div className="relative">
                      <input
                        id="profile-new-password"
                        type={showNew ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (passwordError) setPasswordError(null);
                          if (passwordSuccess) setPasswordSuccess(null);
                        }}
                        autoComplete="new-password"
                        placeholder="6 أحرف على الأقل"
                        className="w-full pr-3.5 pl-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNew((v) => !v)}
                        aria-label={showNew ? 'إخفاء كلمة المرور الجديدة' : 'إظهار كلمة المرور الجديدة'}
                        className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="profile-confirm-password" className="block text-xs font-medium text-slate-700">
                      تأكيد كلمة المرور الجديدة
                    </label>
                    <div className="relative">
                      <input
                        id="profile-confirm-password"
                        type={showConfirm ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (passwordError) setPasswordError(null);
                          if (passwordSuccess) setPasswordSuccess(null);
                        }}
                        autoComplete="new-password"
                        placeholder="أعد كتابة كلمة المرور"
                        className="w-full pr-3.5 pl-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirm((v) => !v)}
                        aria-label={showConfirm ? 'إخفاء تأكيد كلمة المرور' : 'إظهار تأكيد كلمة المرور'}
                        className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPassword || !newPassword || !confirmPassword || !currentPassword}
                    className="px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {savingPassword ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Section 3: Device Biometric Unlock (Fingerprint / Face ID) */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    bioEnabledForMe
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  <Fingerprint className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900">الدخول والقفل بالبصمة (هذا الجهاز)</div>
                  <div className="text-xs text-slate-500">
                    {bioEnabledForMe
                      ? 'مفعّل — يُطلب التحقق بالبصمة عند فتح التطبيق أو قفله'
                      : 'اختياري — افتح حسابك بسرعة بالبصمة دون حفظ كلمة المرور'}
                  </div>
                </div>
              </div>
              {bioEnabledForMe && (
                <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md shrink-0">
                  مفعّل
                </span>
              )}
            </div>

            {bioError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 leading-relaxed">
                {bioError}
              </div>
            )}

            {bioSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{bioSuccess}</span>
              </div>
            )}

            {!bioSupported || (bioChecked && !bioAvailable) ? (
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
                هذا المتصفح أو الجهاز لا يتيح مستشعر البصمة حالياً. افتح التطبيق مباشرة عبر HTTPS على هاتف يدعم البصمة أو قفل الوجه لتفعيل الميزة.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleEnableBiometric()}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-4 h-4 text-amber-300" />
                  <span>
                    {bioBusy
                      ? 'جارٍ التحقق...'
                      : bioEnabledForMe
                      ? 'إعادة تسجيل البصمة'
                      : 'تفعيل البصمة لهذا الجهاز'}
                  </span>
                </button>
                {bioEnabledForMe && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleDisableBiometric}
                    className="px-4 py-2 text-xs sm:text-sm font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                  >
                    إلغاء التفعيل
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};

interface LoginLogsModalProps {
  user: AuthUser;
  inspectedBranchName?: string | null;
  canOpenFullAudit: boolean;
  onOpenFullAudit: () => void;
  onClose: () => void;
}

export const LoginLogsModal: React.FC<LoginLogsModalProps> = ({
  user,
  inspectedBranchName,
  canOpenFullAudit,
  onOpenFullAudit,
  onClose,
}) => {
  const [logs, setLogs] = useState<LoginLogEntry[]>([]);
  const [canViewAll, setCanViewAll] = useState(false);
  const [workspaces, setWorkspaces] = useState<{ id: number; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'all' | 'mine' | 'subs' | 'isolated'>('all');
  const [workspaceFilter, setWorkspaceFilter] = useState<string>('all');
  const [eventFilter, setEventFilter] = useState<'all' | 'login' | 'logout'>('all');
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listLoginLogs();
      setLogs(res.logs);
      setCanViewAll(res.canViewAll);
      setWorkspaces(res.workspaces || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجلات الدخول، يرجى إعادة المحاولة.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const isOwnEntry = useCallback(
    (entry: LoginLogEntry) => {
      if (user.uid && entry.userUid) return entry.userUid === user.uid;
      return entry.userId === user.id && entry.username === user.username;
    },
    [user.id, user.uid, user.username]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (!canViewAll && !isOwnEntry(entry)) return false;
      if (canViewAll) {
        if (roleFilter === 'mine' && !isOwnEntry(entry)) return false;
        if (roleFilter === 'subs' && entry.roleCategory !== 'main_sub' && entry.roleCategory !== 'branch_sub') {
          return false;
        }
        if (roleFilter === 'isolated' && entry.roleCategory !== 'branch_owner') return false;
        if (!inspectedBranchName && workspaceFilter !== 'all' && String(entry.workspaceId) !== workspaceFilter) {
          return false;
        }
      }
      if (eventFilter === 'login' && entry.actionType !== 'auth.login') return false;
      if (eventFilter === 'logout' && entry.actionType !== 'auth.logout') return false;
      if (q) {
        const device = parseClientInfo(entry.clientInfo);
        const roleText = canViewAll ? getRoleCategoryLabel(entry.roleCategory) : '';
        const accountText = canViewAll ? entry.accountLabel || '' : '';
        const hay = `${entry.fullName} ${entry.username} ${accountText} ${roleText} ${entry.createdAtCairo} ${device} ${entry.clientInfo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, canViewAll, isOwnEntry, roleFilter, inspectedBranchName, workspaceFilter, eventFilter, search]);

  const subtitle = canViewAll
    ? inspectedBranchName
      ? `عمليات الدخول والخروج لحساب: ${inspectedBranchName}`
      : 'سجلات الدخول والخروج لجميع الحسابات (الرئيسي والفرعيين والمستقلين)'
    : 'عمليات الدخول والخروج الخاصة بحسابك فقط';

  const hasActiveFilters =
    Boolean(search.trim()) ||
    eventFilter !== 'all' ||
    (canViewAll && (roleFilter !== 'all' || workspaceFilter !== 'all'));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-logs-title"
      onClick={onClose}
    >
      <div
        className={`w-full ${canViewAll ? 'max-w-4xl' : 'max-w-3xl'} bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[88vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-amber-300 flex items-center justify-center shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="login-logs-title" className="text-base font-bold text-slate-900 truncate">
                سجلات الدخول
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {subtitle}
                {!loading && !error ? ` · ${filtered.length} سجل` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              title="تحديث سجلات الدخول"
              aria-label="تحديث سجلات الدخول"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-white">
          <div className="flex flex-wrap items-center gap-2">
            {canViewAll && (
              <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'mine', label: 'دخولي فقط' },
                    { id: 'subs', label: 'المشرفين الفرعيين' },
                    { id: 'isolated', label: 'المستقلين' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRoleFilter(tab.id)}
                    className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      roleFilter === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {canViewAll && !inspectedBranchName && workspaces.length > 1 && (
              <select
                value={workspaceFilter}
                onChange={(e) => setWorkspaceFilter(e.target.value)}
                aria-label="تصفية حسب الحساب أو الفرع"
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900 max-w-[200px]"
              >
                <option value="all">جميع الحسابات</option>
                {workspaces.map((ws) => (
                  <option key={ws.id} value={String(ws.id)}>
                    {ws.label}
                  </option>
                ))}
              </select>
            )}

            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value as 'all' | 'login' | 'logout')}
              aria-label="تصفية نوع الحدث"
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
            >
              <option value="all">الدخول والخروج</option>
              <option value="login">الدخول فقط</option>
              <option value="logout">الخروج فقط</option>
            </select>
          </div>

          <div className="relative flex-1 min-w-[180px] sm:max-w-[240px]">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={canViewAll ? 'بحث بالاسم أو الفرع أو الجهاز...' : 'بحث بالتاريخ أو الجهاز...'}
              className="w-full pr-9 pl-3 py-1.5 text-xs text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="divide-y divide-slate-100">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4 animate-pulse">
                  <div className="h-3.5 bg-slate-200 rounded w-36" />
                  <div className="h-3.5 bg-slate-200 rounded w-24" />
                  <div className="h-3.5 bg-slate-100 rounded w-28 hidden sm:block" />
                  <div className="h-3.5 bg-slate-100 rounded w-14" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-rose-700">{error}</p>
              <button
                type="button"
                onClick={() => void loadLogs()}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">
                {logs.length === 0
                  ? 'لا توجد سجلات دخول محفوظة حتى الآن.'
                  : 'لا توجد سجلات مطابقة لخيارات البحث الحالية.'}
              </p>
              {logs.length > 0 && hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setEventFilter('all');
                    setRoleFilter('all');
                    setWorkspaceFilter('all');
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  عرض جميع السجلات
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <table className="hidden sm:table w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="text-right font-medium px-4 py-3">التوقيت (القاهرة)</th>
                    <th className="text-right font-medium px-4 py-3">المستخدم</th>
                    {canViewAll && <th className="text-right font-medium px-4 py-3">الحساب / الدور</th>}
                    <th className="text-right font-medium px-4 py-3">الحدث</th>
                    <th className="text-right font-medium px-4 py-3">الجهاز / المتصفح</th>
                    <th className="text-right font-medium px-4 py-3">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((entry) => {
                    const meta = getSessionEventMeta(entry.actionType);
                    const isSelf = isOwnEntry(entry);
                    const shownName = (entry.fullName || '').trim() || entry.username;
                    const roleText = getRoleCategoryLabel(entry.roleCategory);
                    return (
                      <tr key={`${entry.workspaceId}:${entry.id}`} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-mono-num text-slate-700 whitespace-nowrap">
                          {entry.createdAtCairo}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">
                            {shownName}
                            {isSelf && <span className="text-slate-400 font-normal mr-1.5">(أنت)</span>}
                          </div>
                          {shownName !== entry.username && (
                            <div className="text-[11px] font-mono-num text-slate-400">@{entry.username}</div>
                          )}
                        </td>
                        {canViewAll && (
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800 max-w-[200px] truncate" title={entry.accountLabel}>
                              {entry.accountLabel || (entry.workspaceId === 1 ? 'الحساب الرئيسي' : `فرع #${entry.workspaceId}`)}
                            </div>
                            <div
                              className={`text-[11px] ${
                                entry.roleCategory === 'branch_owner'
                                  ? 'text-indigo-700 font-medium'
                                  : entry.roleCategory === 'super_admin'
                                  ? 'text-slate-900 font-medium'
                                  : 'text-slate-500'
                              }`}
                            >
                              {roleText}
                            </div>
                          </td>
                        )}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-slate-800 font-medium">
                            {meta.isLogin ? (
                              <LogIn className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <LogOut className="w-3.5 h-3.5 text-slate-500" />
                            )}
                            <span>{meta.label}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-[220px] truncate" title={entry.clientInfo}>
                          {parseClientInfo(entry.clientInfo)}
                        </td>
                        <td className="px-4 py-3 font-semibold whitespace-nowrap">
                          {entry.outcome === 'success' ? (
                            <span className="text-emerald-700">ناجح</span>
                          ) : (
                            <span className="text-rose-700">مرفوض</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Mobile list */}
              <div className="sm:hidden divide-y divide-slate-100">
                {filtered.map((entry) => {
                  const meta = getSessionEventMeta(entry.actionType);
                  const isSelf = isOwnEntry(entry);
                  const shownName = (entry.fullName || '').trim() || entry.username;
                  return (
                    <div key={`${entry.workspaceId}:${entry.id}`} className="px-4 py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 min-w-0">
                          {meta.isLogin ? (
                            <LogIn className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <LogOut className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )}
                          <span className="shrink-0">{meta.label}</span>
                          <span className="text-slate-400 font-normal">·</span>
                          <span className="text-slate-800 truncate">{shownName}</span>
                          {isSelf && <span className="text-slate-400 font-normal shrink-0">(أنت)</span>}
                        </span>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            entry.outcome === 'success' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {entry.outcome === 'success' ? 'ناجح' : 'مرفوض'}
                        </span>
                      </div>
                      {canViewAll && (
                        <div className="text-[11px] text-slate-600 truncate">
                          {entry.accountLabel || (entry.workspaceId === 1 ? 'الحساب الرئيسي' : `فرع #${entry.workspaceId}`)} ·{' '}
                          <span className={entry.roleCategory === 'branch_owner' ? 'text-indigo-700 font-medium' : 'text-slate-500'}>
                            {getRoleCategoryLabel(entry.roleCategory)}
                          </span>
                          {shownName !== entry.username && (
                            <span className="font-mono-num text-slate-400 mr-1.5">@{entry.username}</span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-mono-num">{entry.createdAtCairo}</span>
                        <span className="truncate">{parseClientInfo(entry.clientInfo)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
          {canOpenFullAudit ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullAudit();
              }}
              className="text-xs font-semibold text-slate-700 hover:text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileSearch className="w-3.5 h-3.5" />
              <span>فتح سجل التدقيق</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-500">تُعرض آخر 150 عملية خاصة بحسابك فقط</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
