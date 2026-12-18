import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileSearch,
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
import type { AuditLogEntry, AuthUser } from '../shared/types.ts';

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

interface ProfileEditModalProps {
  user: AuthUser;
  onClose: () => void;
  onUpdated: (user: AuthUser) => void;
}

export const ProfileEditModal: React.FC<ProfileEditModalProps> = ({ user, onClose, onUpdated }) => {
  const [fullName, setFullName] = useState(user.fullName || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, saving]);

  const cleanName = fullName.trim().replace(/\s+/g, ' ');
  const nameChanged = cleanName !== (user.fullName || '').trim();
  const wantsPasswordChange = Boolean(currentPassword || newPassword || confirmPassword);
  const canSubmit = !saving && (nameChanged || wantsPasswordChange);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!cleanName) {
      setError('يرجى إدخال الاسم الشخصي.');
      return;
    }
    if (cleanName.length > 120) {
      setError('الاسم الشخصي يجب ألا يتجاوز 120 حرفاً.');
      return;
    }
    if (wantsPasswordChange) {
      if (!currentPassword) {
        setError('يرجى إدخال كلمة المرور الحالية لتأكيد تغيير كلمة المرور.');
        return;
      }
      if (newPassword.length < 6) {
        setError('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('تأكيد كلمة المرور الجديدة غير متطابق.');
        return;
      }
      if (newPassword === currentPassword) {
        setError('كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور الحالية.');
        return;
      }
    }
    if (!nameChanged && !wantsPasswordChange) {
      setError('لم تقم بإجراء أي تعديل للحفظ.');
      return;
    }

    setSaving(true);
    let passwordSaved = false;
    let updatedUser: AuthUser = user;
    try {
      // Verify & update password first so an incorrect current password fails cleanly before mutating the name
      if (wantsPasswordChange) {
        const passRes = await api.changePassword(currentPassword, newPassword);
        updatedUser = passRes.user;
        passwordSaved = true;
      }
      if (nameChanged) {
        const profileRes = await api.updateOwnProfile(cleanName);
        updatedUser = profileRes.user;
      }
      onUpdated(updatedUser);
      setFullName(updatedUser.fullName);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (nameChanged && passwordSaved) {
        setSuccess('تم تحديث الاسم الشخصي وكلمة المرور بنجاح.');
      } else if (nameChanged) {
        setSuccess('تم تحديث الاسم الشخصي بنجاح.');
      } else {
        setSuccess('تم تغيير كلمة المرور بنجاح.');
      }
    } catch (err: any) {
      if (passwordSaved) {
        onUpdated(updatedUser);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setError(
          `تم تغيير كلمة المرور، لكن تعذر تحديث الاسم الشخصي: ${err?.message || 'حدث خطأ غير متوقع'}`
        );
      } else {
        setError(err?.message || 'تعذر حفظ التعديلات، يرجى المحاولة مرة أخرى.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-edit-title"
      onClick={() => {
        if (!saving) onClose();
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
            disabled={saving}
            aria-label="إغلاق"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 leading-relaxed">
              {error}
            </div>
          )}

          {success && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          <div className="space-y-2">
            <label htmlFor="profile-full-name" className="block text-sm font-semibold text-slate-800">
              الاسم الشخصي
            </label>
            <input
              id="profile-full-name"
              type="text"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (success) setSuccess(null);
              }}
              maxLength={120}
              autoComplete="name"
              placeholder="اكتب اسمك الكامل كما يظهر في لوحة التحكم"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
            <p className="text-xs text-slate-500">
              يظهر هذا الاسم في أعلى لوحة التحكم. لا يمكن تغيير اسم المستخدم المستخدم لتسجيل الدخول.
            </p>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3.5">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-bold text-slate-900">تغيير كلمة المرور</h3>
              <span className="text-xs text-slate-500">(اختياري — اتركها فارغة للإبقاء عليها)</span>
            </div>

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
                    if (success) setSuccess(null);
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
                      if (success) setSuccess(null);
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
                      if (success) setSuccess(null);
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
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              إغلاق
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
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
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [canViewAll, setCanViewAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [eventFilter, setEventFilter] = useState<'all' | 'login' | 'logout'>('all');
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listLoginLogs();
      setLogs(res.logs);
      setCanViewAll(res.canViewAll);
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (canViewAll && scopeFilter === 'mine') {
        if (entry.userId !== user.id && entry.username !== user.username) return false;
      }
      if (eventFilter === 'login' && entry.actionType !== 'auth.login') return false;
      if (eventFilter === 'logout' && entry.actionType !== 'auth.logout') return false;
      if (q) {
        const device = parseClientInfo(entry.clientInfo);
        const hay = `${entry.username} ${entry.createdAtCairo} ${device} ${entry.clientInfo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, canViewAll, scopeFilter, eventFilter, search, user.id, user.username]);

  const subtitle = canViewAll
    ? inspectedBranchName
      ? `عمليات الدخول والخروج لحساب: ${inspectedBranchName}`
      : 'آخر عمليات الدخول والخروج المسجلة في الخزنة الحالية'
    : 'آخر عمليات الدخول والخروج المسجلة لحسابك';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-logs-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[88vh] flex flex-col"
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
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScopeFilter('all')}
                  className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    scopeFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  جميع المستخدمين
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter('mine')}
                  className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    scopeFilter === 'mine' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  دخولي فقط
                </button>
              </div>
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
              placeholder={canViewAll ? 'بحث بالمستخدم أو الجهاز...' : 'بحث بالتاريخ أو الجهاز...'}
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
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setEventFilter('all');
                    setScopeFilter('all');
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
                    <th className="text-right font-medium px-4 py-3">الحدث</th>
                    <th className="text-right font-medium px-4 py-3">الجهاز / المتصفح</th>
                    <th className="text-right font-medium px-4 py-3">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((entry) => {
                    const meta = getSessionEventMeta(entry.actionType);
                    const isSelf = entry.userId === user.id || entry.username === user.username;
                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-mono-num text-slate-700 whitespace-nowrap">
                          {entry.createdAtCairo}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{entry.username}</span>
                          {isSelf && <span className="text-slate-400 mr-1.5">(أنت)</span>}
                        </td>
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
                        <td className="px-4 py-3 text-slate-600 max-w-[240px] truncate" title={entry.clientInfo}>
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
                  const isSelf = entry.userId === user.id || entry.username === user.username;
                  return (
                    <div key={entry.id} className="px-4 py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          {meta.isLogin ? (
                            <LogIn className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <LogOut className="w-3.5 h-3.5 text-slate-500" />
                          )}
                          <span>{meta.label}</span>
                          <span className="text-slate-400 font-normal">·</span>
                          <span className="font-mono-num text-slate-700">{entry.username}</span>
                          {isSelf && <span className="text-slate-400 font-normal">(أنت)</span>}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            entry.outcome === 'success' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {entry.outcome === 'success' ? 'ناجح' : 'مرفوض'}
                        </span>
                      </div>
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
              <span>فتح سجل التدقيق الكامل</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-500">تُعرض آخر 150 عملية مسجلة</span>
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
