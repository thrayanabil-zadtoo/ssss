import { CheckCircle2, Loader2, MessageCircle, Save, ShieldCheck, User, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { updateMyPortalProfile } from './portalService';
import { PORTAL_ROLE_LABELS, type PortalUserDoc } from './types';

interface PortalProfileModalProps {
  user: PortalUserDoc;
  onClose: () => void;
  onUpdated: (updated: PortalUserDoc) => void;
  onOpenMessages?: () => void;
}

export const PortalProfileModal: React.FC<PortalProfileModalProps> = ({
  user,
  onClose,
  onUpdated,
  onOpenMessages,
}) => {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [phone, setPhone] = useState(user.phone || '');
  const [preferredAccount, setPreferredAccount] = useState(user.preferredAccount || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    setDisplayName(user.displayName);
    setPhone(user.phone || '');
    setPreferredAccount(user.preferredAccount || '');
  }, [user.uid, user.displayName, user.phone, user.preferredAccount]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('يرجى إدخال الاسم المعروض.');
      return;
    }
    setSaving(true);
    setError(null);
    setSavedOk(false);
    try {
      const updated = await updateMyPortalProfile(user, {
        displayName: cleanName,
        phone,
        preferredAccount,
      });
      onUpdated(updated);
      setSavedOk(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        msg.startsWith('{')
          ? 'تعذر حفظ بيانات الملف الشخصي حالياً. يرجى المحاولة مرة أخرى.'
          : msg
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="الملف الشخصي"
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3.5">
          <div className="flex items-center gap-3 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName}
                className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 flex items-center justify-center font-bold text-lg shrink-0">
                {(user.displayName || 'ع').slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {user.displayName}
              </h3>
              <p className="text-xs text-slate-500 font-mono-num truncate" dir="ltr">
                {user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            نوع الحساب: <strong className="text-slate-900 dark:text-slate-100">{PORTAL_ROLE_LABELS[user.role]}</strong>
          </span>
          {user.profileUpdatedAtCairo && (
            <span className="font-mono-num text-[11px] text-slate-500">
              آخر تعديل: {user.profileUpdatedAtCairo.slice(0, 10)}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              <span className="inline-flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400" />
                الاسم المعروض *
              </span>
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setSavedOk(false);
              }}
              placeholder="اكتب اسمك الذي يظهر أعلى البوابة وللمشرف"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              رقم الهاتف / واتساب للتواصل
            </label>
            <input
              type="tel"
              maxLength={40}
              dir="ltr"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSavedOk(false);
              }}
              placeholder="مثال: 010xxxxxxxx"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num text-right text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              المحفظة أو الحساب المفضل (اختياري)
            </label>
            <input
              type="text"
              maxLength={200}
              value={preferredAccount}
              onChange={(e) => {
                setPreferredAccount(e.target.value);
                setSavedOk(false);
              }}
              placeholder="مثال: 010xxxxxxxx أو name@instapay"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num text-slate-900 dark:text-slate-100"
            />
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            تُحفظ بيانات ملفك الشخصي بشكل دائم في حسابك، ولن تتغير أو تُفرّغ عند تسجيل الدخول مرة أخرى إلا إذا قمت بتعديلها بنفسك.
          </p>

          {error && (
            <div className="p-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
              {error}
            </div>
          )}

          {savedOk && (
            <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              تم حفظ بيانات ملفك الشخصي بنجاح.
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 h-10 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              حفظ التعديلات
            </button>
            {onOpenMessages && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMessages();
                }}
                className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                مراسلة المشرف
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
