import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ className = '' }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  const handleClick = async () => {
    if (!isInstalled && isInstallable) {
      const accepted = await promptInstall();
      if (accepted) return;
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={`w-full px-3 py-2.5 text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer border ${
          isInstalled
            ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
            : 'text-white bg-indigo-600 hover:bg-indigo-700 border-indigo-600 shadow-xs'
        } ${className}`}
      >
        {isInstalled ? (
          <>
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>تطبيق اموال مثبّت</span>
          </>
        ) : (
          <>
            <Download className="w-4 h-4 shrink-0" />
            <span>تثبيت تطبيق اموال</span>
          </>
        )}
      </button>

      {showGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-4"
            onClick={() => setShowGuide(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="تثبيت تطبيق اموال"
              className="bg-white border border-slate-200 rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-2xl text-right"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  {isInstalled ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Smartphone className="w-4 h-4 text-indigo-600 shrink-0" />
                  )}
                  <h3 className="text-base font-bold text-slate-900">
                    {isInstalled
                      ? 'تطبيق اموال مثبّت بالفعل'
                      : isIOS
                      ? 'تثبيت اموال على الآيفون'
                      : 'تثبيت تطبيق اموال'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isInstalled && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed space-y-1.5">
                  <div>
                    أنت تستخدم الآن النسخة المثبّتة من تطبيق <strong>اموال</strong>. لتثبيته على جهاز آخر اتبع الخطوات التالية:
                  </div>
                  <div className="text-emerald-800 font-semibold">
                    يمكنك أيضاً تفعيل إشعارات التطبيق مباشرة من زر <strong>تفعيل الإشعارات</strong> أسفل هذا الزر في القائمة.
                  </div>
                </div>
              )}

              {isIOS ? (
                <ol className="text-sm text-slate-700 space-y-2.5 list-decimal list-inside leading-relaxed">
                  <li>
                    اضغط على زر المشاركة{' '}
                    <Share className="w-4 h-4 inline-block mx-1 text-indigo-600" /> في شريط متصفح Safari بالأسفل.
                  </li>
                  <li>
                    مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية</strong> (Add to Home Screen).
                  </li>
                  <li>
                    اضغط <strong>إضافة</strong> في أعلى الشاشة ليظهر التطبيق كأيقونة مستقلة.
                  </li>
                </ol>
              ) : isAndroid ? (
                <ol className="text-sm text-slate-700 space-y-2.5 list-decimal list-inside leading-relaxed">
                  <li>
                    اضغط على قائمة الثلاث نقاط{' '}
                    <MoreVertical className="w-4 h-4 inline-block mx-0.5 text-indigo-600" /> أعلى المتصفح (Chrome).
                  </li>
                  <li>
                    اختر <strong>تثبيت التطبيق</strong> أو <strong>الإضافة إلى الشاشة الرئيسية</strong>.
                  </li>
                  <li>
                    اضغط <strong>تثبيت</strong> ليظهر التطبيق مباشرة على شاشة هاتفك.
                  </li>
                </ol>
              ) : (
                <ol className="text-sm text-slate-700 space-y-2.5 list-decimal list-inside leading-relaxed">
                  <li>افتح قائمة المتصفح (الثلاث نقاط) أو أيقونة التثبيت في شريط العنوان.</li>
                  <li>
                    اختر <strong>تثبيت تطبيق اموال</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong>.
                  </li>
                  <li>بعد التثبيت سيعمل التطبيق مباشرة كنافذة مستقلة على جهازك.</li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                فهمت
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
