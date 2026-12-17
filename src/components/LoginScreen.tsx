import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import type { AuthUser } from '../shared/types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface LoginScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  mustChangeUser?: AuthUser | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated, mustChangeUser }) => {
  const [statusLoading, setStatusLoading] = useState(!mustChangeUser);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  const [username, setUsername] = useState('zadtoo');
  const [fullName, setFullName] = useState('المدير الرئيسي');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);

  const checkStatus = React.useCallback(() => {
    if (mustChangeUser) return () => {};
    let active = true;
    setStatusLoading(true);
    setStatusError(null);
    api
      .authStatus()
      .then((res) => {
        if (!active) return;
        setNeedsBootstrap(res.needsBootstrap);
        if (res.defaultUsername) setUsername(res.defaultUsername);
      })
      .catch(() => {
        if (!active) return;
        setStatusError('تعذر الاتصال بقاعدة البيانات السحابية. يرجى التحقق من اتصال الإنترنت ثم إعادة المحاولة.');
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mustChangeUser]);

  useEffect(() => {
    return checkStatus();
  }, [checkStatus]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setProviderDisabled(false);
    setSubmitting(true);
    try {
      const res = await api.login(username.trim(), password);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      if (err?.code === 'AUTH_PROVIDER_DISABLED') setProviderDisabled(true);
      setError(err.message || 'تعذر تسجيل الدخول');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setProviderDisabled(false);
    if (password.length < 6) {
      setError('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
      return;
    }
    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.bootstrapAdmin({ username: username.trim(), fullName: fullName.trim(), password });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      if (err?.code === 'AUTH_PROVIDER_DISABLED') setProviderDisabled(true);
      setError(err.message || 'تعذر تفعيل حساب المدير');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangeInitialPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 6) {
      setError('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('كلمة المرور الجديدة وتأكيدها غير متطابقين');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err.message || 'تعذر تحديث كلمة المرور');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-slate-900 text-white mb-4">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">تحويلات</h1>
          <p className="text-sm text-slate-500 mt-1.5">
            نظام الإدارة المحاسبية للوارد والصادر والأرباح المستقلة
          </p>
        </div>

        {providerDisabled && (
          <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs leading-relaxed space-y-2">
            <div className="font-semibold">تفعيل المصادقة بالبريد وكلمة المرور في Firebase مطلوب لمرة واحدة:</div>
            <div>
              افتح صفحة المصادقة في مشروعك، ثم فعّل خيار <strong>Email/Password</strong> واضغط Save، ثم أعد المحاولة هنا:
            </div>
            <a
              href="https://console.firebase.google.com/project/ssss-35f83/authentication/providers"
              target="_blank"
              rel="noreferrer"
              className="inline-block font-semibold underline text-amber-900"
            >
              فتح إعدادات Authentication في مشروع ssss-35f83
            </a>
          </div>
        )}

        {statusLoading ? (
          <div className="py-10 text-center text-sm text-slate-500">جارٍ التحقق من حالة النظام...</div>
        ) : statusError ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm leading-relaxed">
              {statusError}
            </div>
            <button
              type="button"
              onClick={checkStatus}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : mustChangeUser ? (
          <form onSubmit={handleChangeInitialPassword} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
              مرحباً <strong>{mustChangeUser.fullName}</strong> ({mustChangeUser.username}). يتطلب النظام تغيير كلمة المرور الأولية عند أول دخول قبل متابعة العمل.
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">كلمة المرور الأولية الحالية</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">كلمة المرور الجديدة</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">تأكيد كلمة المرور الجديدة</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                dir="ltr"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'جارٍ الحفظ...' : 'حفظ كلمة المرور والدخول'}</span>
            </button>
          </form>
        ) : needsBootstrap ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-xs leading-relaxed">
              تفعيل أول تشغيل: قم بتعيين كلمة مرور حساب المدير الرئيسي لحماية النظام. بعد الحفظ يتم الدخول باسم المستخدم وكلمة المرور مباشرة.
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">اسم مستخدم المدير</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">الاسم الكامل</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">تعيين كلمة المرور</label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="أدخل كلمة مرور المدير"
                  className="w-full px-3.5 py-2.5 pl-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">تأكيد كلمة المرور</label>
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                dir="ltr"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {submitting ? 'جارٍ التفعيل...' : 'تفعيل حساب المدير والدخول'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">اسم المستخدم</label>
              <div className="relative">
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="أدخل اسم المستخدم"
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  dir="ltr"
                />
                <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">كلمة المرور</label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="أدخل كلمة المرور"
                  className="w-full px-3.5 py-2.5 pr-10 pl-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  dir="ltr"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {submitting ? 'جارٍ التحقق...' : 'دخول المشرف'}
            </button>

            <p className="text-xs text-center text-slate-500 pt-2">
              الدخول مقتصر على المشرفين المعتمدين فقط عبر اسم المستخدم وكلمة المرور
            </p>
          </form>
        )}
        <PWAInstallButton className="mt-4" />
      </div>
    </div>
  );
};
