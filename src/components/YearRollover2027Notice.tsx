import React, { useCallback, useEffect, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { ArrowLeftRight, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import { getCairoNow } from '../shared/money.ts';
import type { AuthUser } from '../shared/types.ts';

export const ROLLOVER_2027_NOTICE_ID = 'rollover_2027';
export const ROLLOVER_2027_START_DATE = '2027-01-01';

interface YearRollover2027NoticeProps {
  user: AuthUser;
  forcePreview?: boolean;
  onClosePreview?: () => void;
}

function getLocalSeenKey(uid: string): string {
  return `tahweelat_notice_seen_${ROLLOVER_2027_NOTICE_ID}_${uid}`;
}

function isEligibleSubSupervisor(user: AuthUser | null | undefined): boolean {
  if (!user || !user.isActive || user.mustChangePassword) return false;
  if (user.isSuperAdmin || user.isBranchOwner) return false;
  return user.accountScope === 'shared_main' && user.workspaceId === 1;
}

export const YearRollover2027Notice: React.FC<YearRollover2027NoticeProps> = ({
  user,
  forcePreview = false,
  onClosePreview,
}) => {
  const myUid = auth.currentUser?.uid || user.uid || '';
  const [autoVisible, setAutoVisible] = useState(false);
  const visible = forcePreview || autoVisible;

  const dismissNotice = useCallback(async () => {
    if (forcePreview) {
      onClosePreview?.();
      return;
    }

    setAutoVisible(false);
    if (!myUid) return;

    try {
      window.localStorage.setItem(getLocalSeenKey(myUid), '1');
    } catch {
      // ignore storage errors
    }

    const path = `users/${myUid}/seenNotices/${ROLLOVER_2027_NOTICE_ID}`;
    try {
      const { cairoDate, cairoTime } = getCairoNow();
      await setDoc(doc(db, path), {
        id: ROLLOVER_2027_NOTICE_ID,
        ownerUid: myUid,
        seenAtCairo: `${cairoDate} ${cairoTime}`.slice(0, 32),
        seenAtMs: Date.now(),
      });
    } catch (err) {
      // If it already exists, rules disallow update; silently ignore duplicate create
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code !== 'already-exists' && code !== 'permission-denied') {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }
  }, [forcePreview, onClosePreview, myUid]);

  useEffect(() => {
    if (forcePreview) return;
    if (!myUid || !isEligibleSubSupervisor(user)) return;

    // Trigger automatically only once Cairo enters year 2027
    const todayCairo = getCairoNow().cairoDate;
    if (todayCairo < ROLLOVER_2027_START_DATE) return;

    // Fast path: already dismissed on this browser/device
    try {
      if (window.localStorage.getItem(getLocalSeenKey(myUid)) === '1') {
        return;
      }
    } catch {
      // ignore storage read error and verify via Firestore
    }

    let cancelled = false;
    const path = `users/${myUid}/seenNotices/${ROLLOVER_2027_NOTICE_ID}`;

    void getDoc(doc(db, path))
      .then((snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          try {
            window.localStorage.setItem(getLocalSeenKey(myUid), '1');
          } catch {
            // ignore
          }
          return;
        }
        setAutoVisible(true);
      })
      .catch((err) => {
        const code = String((err as { code?: unknown })?.code || '').toLowerCase();
        if (code !== 'permission-denied') {
          console.error('Failed to check 2027 rollover notice:', code, err?.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [forcePreview, myUid, user]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void dismissNotice();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, dismissNotice]);

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rollover-2027-notice-title"
      className="no-print fixed inset-0 z-[70] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => void dismissNotice()}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Executive Dark Header */}
        <div className="px-5 py-4 bg-gradient-to-l from-slate-950 via-slate-900 to-slate-800 text-white flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-amber-300">
                <span>تنبيه مهم · بداية عام 2027</span>
                {forcePreview && (
                  <span className="px-2 py-0.5 rounded-full bg-white/15 text-white text-[10px] font-semibold">
                    معاينة للمشرف العام
                  </span>
                )}
              </div>
              <h2
                id="rollover-2027-notice-title"
                className="text-base font-extrabold leading-snug mt-0.5"
              >
                تحويل أرصدة خزنة 2026 إلى 2027
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void dismissNotice()}
            aria-label="إغلاق التنبيه"
            title="إغلاق"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-right">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 space-y-2 text-sm leading-relaxed text-slate-800 dark:text-slate-100 font-semibold">
            <p>تم تحويل جميع أرصدة خزنة عام 2026</p>
            <p>بما فيها المحافظ الإلكترونية والبنوك</p>
            <p>إلى الخزنة لعام 2027</p>
            <p>بنفس الترتيب والمحافظ والبنوك</p>
            <p className="text-emerald-700 dark:text-emerald-400 font-extrabold">
              دون أي اقتطاع أو عمولات جديدة
            </p>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-xs font-bold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>الترحيل مكتمل بنفس الترتيب وبدون أي رسوم أو عمولات جديدة (0%)</span>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs leading-relaxed font-semibold text-amber-900 dark:text-amber-200">
            ملاحظة: عمليات الوارد المعلّقة (في الانتظار) من عام 2026 عند اعتمادها في عام 2027 تدخل تلقائياً في خزنة وإحصائيات عام 2027 مع خصم العمولات بشكل طبيعي.
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span>
              {forcePreview
                ? 'وضع المعاينة: إغلاق هذه النافذة لن يؤثر على ظهورها للمشرفين الفرعيين في 2027.'
                : 'تظهر هذه الرسالة لمرة واحدة فقط ولن تتكرر بعد إغلاقها.'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void dismissNotice()}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-amber-300 dark:text-slate-950 text-sm font-extrabold transition-colors cursor-pointer"
          >
            {forcePreview ? 'إغلاق المعاينة' : 'إغلاق'}
          </button>
        </div>
      </div>
    </div>
  );
};
