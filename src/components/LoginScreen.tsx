import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Fingerprint, KeyRound, Lock, LogOut, ShieldCheck, User } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import {
  clearBiometricRegistration,
  getBiometricRegistration,
  isBiometricSupported,
  isPlatformAuthenticatorAvailable,
  registerBiometricForUser,
  setTabBiometricUnlocked,
  verifyBiometricOnDevice,
  type BiometricRegistration,
} from '../lib/biometricAuth.ts';
import type { AuthUser } from '../shared/types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface LoginScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  mustChangeUser?: AuthUser | null;
  /** Set when a valid Firebase session exists on this device and biometric unlock is required */
  biometricLockedUser?: AuthUser | null;
  onBiometricUnlocked?: () => void;
  onLogoutLocked?: () => void;
}

type AuthMethod = 'password' | 'biometric';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onAuthenticated,
  mustChangeUser,
  biometricLockedUser,
  onBiometricUnlocked,
  onLogoutLocked,
}) => {
  const [statusLoading, setStatusLoading] = useState(!mustChangeUser && !biometricLockedUser);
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
  const [biometricNotice, setBiometricNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);

  // Biometric state
  const [bioReg, setBioReg] = useState<BiometricRegistration | null>(() => getBiometricRegistration());
  const [bioAvailable, setBioAvailable] = useState<boolean>(false);
  const [bioChecked, setBioChecked] = useState<boolean>(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [authMethod, setAuthMethod] = useState<AuthMethod>(() =>
    biometricLockedUser ? 'biometric' : 'password'
  );
  const [enrollAfterLogin, setEnrollAfterLogin] = useState(false);

  const bioSupported = isBiometricSupported();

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
    if (biometricLockedUser) {
      setAuthMethod('biometric');
      setStatusLoading(false);
      setBioReg(getBiometricRegistration());
      if (biometricLockedUser.username) setUsername(biometricLockedUser.username);
    }
  }, [biometricLockedUser]);

  const checkStatus = React.useCallback(() => {
    if (mustChangeUser || biometricLockedUser) return () => {};
    let active = true;
    setStatusLoading(true);
    setStatusError(null);
    api
      .authStatus()
      .then((res) => {
        if (!active) return;
        setNeedsBootstrap(res.needsBootstrap);
        const existingBio = getBiometricRegistration();
        if (existingBio?.username) {
          setUsername(existingBio.username);
        } else if (res.defaultUsername) {
          setUsername(res.defaultUsername);
        }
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
  }, [mustChangeUser, biometricLockedUser]);

  useEffect(() => {
    return checkStatus();
  }, [checkStatus]);

  const triggerBiometricUnlock = async () => {
    setError(null);
    setBiometricNotice(null);
    if (!biometricLockedUser) {
      // Signed out — cannot restore Firebase session without password on a static SPA
      if (bioReg) {
        setBiometricNotice(
          `تم تسجيل الخروج من الحساب (${bioReg.fullName}). أدخل كلمة المرور مرة واحدة لإعادة ربط جلستك — وستبقى البصمة مفعّلة لهذا الجهاز تلقائياً.`
        );
      } else {
        setEnrollAfterLogin(true);
        setBiometricNotice(
          'لتفعيل الدخول بالبصمة على هذا الجهاز: أدخل اسم المستخدم وكلمة المرور الآن لمرة واحدة، وستظهر لك نافذة البصمة فوراً بعد الدخول.'
        );
      }
      setAuthMethod('password');
      return;
    }

    setBioBusy(true);
    try {
      const res = await verifyBiometricOnDevice();
      if (res.ok) {
        onBiometricUnlocked?.();
      } else {
        setError(res.error);
      }
    } finally {
      setBioBusy(false);
    }
  };

  const handleSelectBiometricMethod = () => {
    setError(null);
    setBiometricNotice(null);
    setAuthMethod('biometric');
    if (biometricLockedUser) {
      void triggerBiometricUnlock();
    } else if (!bioReg && bioSupported) {
      setEnrollAfterLogin(true);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBiometricNotice(null);
    setProviderDisabled(false);
    setSubmitting(true);
    try {
      const res = await api.login(username.trim(), password);
      setAuthToken(res.token);

      // Keep biometric registration if it already belongs to this user
      const existingReg = getBiometricRegistration();
      if (existingReg && existingReg.userId !== res.user.id) {
        clearBiometricRegistration();
      }

      if (enrollAfterLogin && bioSupported && (!existingReg || existingReg.userId !== res.user.id)) {
        const regResult = await registerBiometricForUser({
          id: res.user.id,
          username: res.user.username,
          fullName: res.user.fullName,
        });
        if (!regResult.ok) {
          // Do not block sign-in if the user cancels the optional biometric prompt
          setTabBiometricUnlocked(true);
        }
      } else {
        setTabBiometricUnlocked(true);
      }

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
      setTabBiometricUnlocked(true);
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
      setTabBiometricUnlocked(true);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err.message || 'تعذر تحديث كلمة المرور');
    } finally {
      setSubmitting(false);
    }
  };

  const showMethodChooser = !statusLoading && !statusError && !mustChangeUser && !needsBootstrap;
  const hasBioForThisUser = Boolean(bioReg && (!biometricLockedUser || bioReg.userId === biometricLockedUser.id));

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-7 sm:p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-slate-900 text-white mb-4">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">تحويلات</h1>
          <p className="text-sm text-slate-500 mt-1.5">
            نظام الإدارة المحاسبية للوارد والصادر والأرباح المستقلة
          </p>
        </div>

        {/* Auth method switcher: Password | Fingerprint */}
        {showMethodChooser && (
          <div
            role="tablist"
            aria-label="اختيار طريقة الدخول"
            className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl mb-5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'password'}
              onClick={() => {
                setError(null);
                setBiometricNotice(null);
                setAuthMethod('password');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                authMethod === 'password'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>كلمة المرور</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'biometric'}
              onClick={handleSelectBiometricMethod}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                authMethod === 'biometric'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Fingerprint className="w-4 h-4" />
              <span>البصمة</span>
            </button>
          </div>
        )}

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
        ) : authMethod === 'biometric' ? (
          <div className="space-y-4 text-center py-2">
            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs text-right leading-relaxed">
                {error}
              </div>
            )}

            {biometricLockedUser ? (
              <>
                <div className="space-y-1">
                  <div className="text-xs text-slate-500">مرحباً بعودتك</div>
                  <div className="text-lg font-extrabold text-slate-900">{biometricLockedUser.fullName}</div>
                  <div className="text-xs font-mono-num text-slate-400">@{biometricLockedUser.username}</div>
                </div>

                <button
                  type="button"
                  disabled={bioBusy}
                  onClick={() => void triggerBiometricUnlock()}
                  className="mx-auto w-24 h-24 rounded-full bg-slate-900 hover:bg-slate-800 active:scale-95 disabled:opacity-60 text-amber-300 border-4 border-amber-300/40 shadow-md flex flex-col items-center justify-center gap-1 transition cursor-pointer"
                  aria-label="فتح الحساب بالبصمة"
                >
                  <Fingerprint className={`w-10 h-10 ${bioBusy ? 'animate-pulse' : ''}`} />
                </button>

                <p className="text-xs font-semibold text-slate-700">
                  {bioBusy ? 'جارٍ التحقق عبر مستشعر البصمة...' : 'اضغط على علامة البصمة لفتح حسابك فوراً'}
                </p>

                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setAuthMethod('password');
                    }}
                    className="w-full py-2 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    استخدام كلمة المرور بدلاً من البصمة
                  </button>
                  {onLogoutLocked && (
                    <button
                      type="button"
                      onClick={onLogoutLocked}
                      className="w-full py-2 px-3 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>تسجيل خروج كامل / تبديل الحساب</span>
                    </button>
                  )}
                </div>
              </>
            ) : !bioSupported || (bioChecked && !bioAvailable) ? (
              <div className="space-y-3 py-2">
                <div className="mx-auto w-16 h-16 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                  <Fingerprint className="w-8 h-8" />
                </div>
                <div className="text-sm font-bold text-slate-900">البصمة غير متاحة على هذا المتصفح حالياً</div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  يتطلب الدخول بالبصمة فتح التطبيق مباشرة عبر HTTPS على هاتف أو جهاز يدعم البصمة أو قفل الوجه (مثل Chrome على Android أو Safari على iPhone).
                </p>
                <button
                  type="button"
                  onClick={() => setAuthMethod('password')}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  الدخول بكلمة المرور
                </button>
              </div>
            ) : hasBioForThisUser ? (
              <div className="space-y-3 py-2">
                <div className="mx-auto w-20 h-20 rounded-full bg-emerald-50 border-2 border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <Fingerprint className="w-10 h-10" />
                </div>
                <div className="text-sm font-bold text-slate-900">البصمة مفعّلة لحساب {bioReg?.fullName}</div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  لأنك قمت بتسجيل الخروج بالكامل، يرجى إدخال كلمة المرور مرة واحدة لإعادة ربط جلستك بهذا الجهاز — ولن تحتاج لإدخالها عند فتح التطبيق مرة أخرى.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setAuthMethod('password');
                  }}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  إدخال كلمة المرور وإعادة التفعيل
                </button>
              </div>
            ) : (
              <div className="space-y-3.5 py-2">
                <div className="mx-auto w-20 h-20 rounded-full bg-slate-900 text-amber-300 border-4 border-amber-300/35 flex items-center justify-center shadow-sm">
                  <Fingerprint className="w-10 h-10" />
                </div>
                <div className="text-sm font-bold text-slate-900">تفعيل الدخول بالبصمة لهذا الجهاز</div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  لا يتم حفظ كلمة المرور على جهازك إطلاقاً. أدخل اسم المستخدم وكلمة المرور الآن لمرة واحدة فقط، وسيتم تشغيل مستشعر البصمة تلقائياً فور دخولك لتفعيل الفتح السريع بالبصمة.
                </p>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>تم تحديد خيار تفعيل البصمة بعد الدخول</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEnrollAfterLogin(true);
                    setError(null);
                    setAuthMethod('password');
                  }}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  متابعة بإدخال كلمة المرور وتفعيل البصمة
                </button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>
            )}

            {biometricNotice && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs leading-relaxed">
                {biometricNotice}
              </div>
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

            {!biometricLockedUser && bioSupported && !hasBioForThisUser && (
              <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enrollAfterLogin}
                  onChange={(e) => setEnrollAfterLogin(e.target.checked)}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <Fingerprint className="w-4 h-4 text-slate-700 shrink-0" />
                <span className="text-xs font-medium text-slate-700">
                  تفعيل البصمة لهذا الجهاز بعد تسجيل الدخول
                </span>
              </label>
            )}

            <div className="flex items-stretch gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {submitting
                  ? 'جارٍ التحقق...'
                  : enrollAfterLogin && !hasBioForThisUser
                  ? 'دخول وتفعيل البصمة'
                  : 'دخول المشرف'}
              </button>
              <button
                type="button"
                disabled={submitting || bioBusy}
                onClick={handleSelectBiometricMethod}
                title={biometricLockedUser ? 'فتح الحساب بالبصمة' : 'تفعيل أو اختيار الدخول بالبصمة'}
                aria-label="الدخول بالبصمة"
                className="w-11 shrink-0 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-900 hover:text-amber-300 hover:border-slate-900 text-slate-700 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
              >
                <Fingerprint className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-center text-slate-500 pt-1">
              الدخول مقتصر على المشرفين المعتمدين فقط
            </p>
          </form>
        )}
        <PWAInstallButton className="mt-4" />
      </div>
    </div>
  );
};

