import { CheckCircle2, Pause, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PortalPublicFeedDoc } from './types';

const MUTE_STORAGE_KEY = 'portal_toast_muted';

export function playSoftNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    const note1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    note1.type = 'sine';
    note1.frequency.setValueAtTime(587.33, now); // D5
    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    note1.connect(gain1);
    gain1.connect(ctx.destination);
    note1.start(now);
    note1.stop(now + 0.3);

    const note2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    note2.type = 'sine';
    note2.frequency.setValueAtTime(880, now + 0.14); // A5
    gain2.gain.setValueAtTime(0.0001, now + 0.14);
    gain2.gain.exponentialRampToValueAtTime(0.055, now + 0.18);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    note2.connect(gain2);
    gain2.connect(ctx.destination);
    note2.start(now + 0.14);
    note2.stop(now + 0.5);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Gracefully ignore autoplay or Web Audio restrictions
  }
}

interface PortalLiveActivityToastProps {
  items: PortalPublicFeedDoc[];
  enabled: boolean;
  intervalSec: number;
  soundEnabled: boolean;
  previewItem?: PortalPublicFeedDoc | null;
  onClearPreview?: () => void;
  canManage?: boolean;
  onPauseItem?: (feedId: string) => void | Promise<void>;
  onDeleteItem?: (feedId: string) => void | Promise<void>;
}

export const PortalLiveActivityToast: React.FC<PortalLiveActivityToastProps> = ({
  items,
  enabled,
  intervalSec,
  soundEnabled,
  previewItem,
  onClearPreview,
  canManage = false,
  onPauseItem,
  onDeleteItem,
}) => {
  const visibleItems = useMemo(() => items.filter((it) => !it.isPaused), [items]);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [activeItem, setActiveItem] = useState<PortalPublicFeedDoc | null>(null);
  const [isPreview, setIsPreview] = useState(false);
  const [dismissedCycle, setDismissedCycle] = useState(false);
  const indexRef = useRef(0);
  const hideTimerRef = useRef<number | null>(null);

  const toggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MUTE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Explicit admin preview trigger
  useEffect(() => {
    if (!previewItem) return;
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setActiveItem(previewItem);
    setIsPreview(true);
    if (!muted) {
      playSoftNotificationChime();
    }
    hideTimerRef.current = window.setTimeout(() => {
      setActiveItem(null);
      setIsPreview(false);
      onClearPreview?.();
    }, 8000);
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [previewItem, muted, onClearPreview]);

  // Periodic cycling strictly through REAL non-paused completed items from Firestore
  useEffect(() => {
    if (!enabled || visibleItems.length === 0 || dismissedCycle || previewItem) {
      if (!previewItem) {
        setActiveItem(null);
        setIsPreview(false);
      }
      return;
    }

    const safeIntervalMs = Math.max(15, Math.min(600, Number(intervalSec) || 45)) * 1000;
    let cancelled = false;
    let repeatTimer: number | null = null;

    const showNext = () => {
      if (cancelled || visibleItems.length === 0) return;
      const nextIdx = indexRef.current % visibleItems.length;
      indexRef.current = (nextIdx + 1) % visibleItems.length;
      const item = visibleItems[nextIdx];
      setActiveItem(item);
      setIsPreview(false);
      if (soundEnabled && !muted) {
        playSoftNotificationChime();
      }
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        if (!cancelled) {
          setActiveItem(null);
        }
      }, 7000);
    };

    const initialTimer = window.setTimeout(() => {
      showNext();
      repeatTimer = window.setInterval(showNext, safeIntervalMs);
    }, 4000);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      if (repeatTimer) window.clearInterval(repeatTimer);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [enabled, visibleItems, intervalSec, soundEnabled, muted, dismissedCycle, previewItem]);

  if (!activeItem) return null;

  const handleClose = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setActiveItem(null);
    if (isPreview) {
      setIsPreview(false);
      onClearPreview?.();
    } else {
      setDismissedCycle(true);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 w-[calc(100vw-2rem)] max-w-xs animate-portal-step"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3.5 text-right space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {isPreview ? 'معاينة إدارية فقط — لا يظهر للزوار' : 'عملية تحويل ناجحة'}
              </div>
              <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 truncate">
                {activeItem.maskedNumber}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {canManage && !isPreview && onPauseItem && (
              <button
                type="button"
                onClick={() => {
                  const id = activeItem.id;
                  if (hideTimerRef.current) {
                    window.clearTimeout(hideTimerRef.current);
                    hideTimerRef.current = null;
                  }
                  setActiveItem(null);
                  void onPauseItem(id);
                }}
                title="تعليق هذا الإشعار وإخفاؤه عن الزوار"
                aria-label="تعليق هذا الإشعار"
                className="w-6 h-6 rounded-md text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center justify-center cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
              </button>
            )}
            {canManage && !isPreview && onDeleteItem && (
              <button
                type="button"
                onClick={() => {
                  const id = activeItem.id;
                  if (hideTimerRef.current) {
                    window.clearTimeout(hideTimerRef.current);
                    hideTimerRef.current = null;
                  }
                  setActiveItem(null);
                  void onDeleteItem(id);
                }}
                title="حذف هذا الإشعار نهائياً"
                aria-label="حذف هذا الإشعار"
                className="w-6 h-6 rounded-md text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'تشغيل صوت الإشعارات' : 'كتم صوت الإشعارات'}
              aria-label={muted ? 'تشغيل صوت الإشعارات' : 'كتم صوت الإشعارات'}
              className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleClose}
              title="إغلاق الإشعار"
              aria-label="إغلاق الإشعار"
              className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
          حوّل{' '}
          <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">
            {activeItem.amountValue.toLocaleString('en-US')} {activeItem.currency}
          </span>{' '}
          من <span className="font-semibold">{activeItem.fromServiceName}</span> إلى{' '}
          <span className="font-semibold">{activeItem.toServiceName}</span>
        </p>

        <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
            {isPreview ? 'نموذج توضيحي للمشرف' : 'عملية مكتملة وموثقة'}
          </span>
          <span className="font-mono-num">{activeItem.completedAtCairo}</span>
        </div>
      </div>
    </div>
  );
};
