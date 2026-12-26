import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, MessageCircle, Share2, X } from 'lucide-react';
import { isInternalTransfer } from '../shared/internalTransfer.ts';
import { formatPiasters } from '../shared/money.ts';
import { CHANNEL_LABELS, type IncomingTransaction, type OutgoingTransaction } from '../shared/types.ts';

export type ReceiptTxPayload =
  | { kind: 'incoming'; tx: IncomingTransaction }
  | { kind: 'outgoing'; tx: OutgoingTransaction };

interface ShareReceiptModalProps {
  payload: ReceiptTxPayload;
  onClose: () => void;
}

export const ShareReceiptModal: React.FC<ShareReceiptModalProps> = ({ payload, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [sharingBusy, setSharingBusy] = useState(false);

  const info = useMemo(() => {
    const isInc = payload.kind === 'incoming';
    const tx = payload.tx;
    const isInternal = isInternalTransfer(tx);
    const title = isInternal
      ? 'إيصال تحويل داخلي'
      : isInc
      ? 'إيصال عملية وارد'
      : 'إيصال عملية صادر';
    const accent = isInternal ? '#4f46e5' : isInc ? '#059669' : '#e11d48';
    const partyLabel = isInc ? 'المرسِل' : 'المستلم';
    const partyName = isInc
      ? (tx as IncomingTransaction).senderName || '—'
      : (tx as OutgoingTransaction).recipientName || '—';
    const partyPhone = isInc
      ? (tx as IncomingTransaction).senderPhone || ''
      : (tx as OutgoingTransaction).recipientPhone || '';
    const bankFee = Number(tx.bankFeePiasters || 0);
    const channelLabel = CHANNEL_LABELS[tx.channel] || tx.channel;
    const walletLabel = tx.walletName || '—';
    const limitNum = tx.limitWalletNumber || '';
    const ref = tx.referenceNumber || '';
    const textLines = [
      `${title}`,
      `━━━━━━━━━━━━━━`,
      `رقم العملية: ${tx.txCode}`,
      `المبلغ: ${formatPiasters(tx.amountPiasters)}`,
      ...(bankFee !== 0 ? [`عمولة البنك: ${formatPiasters(bankFee)}`] : []),
      `الوسيلة: ${channelLabel}${limitNum ? ` (${limitNum})` : ''}`,
      `الحساب: ${walletLabel}`,
      `${partyLabel}: ${partyName}${partyPhone ? ` · ${partyPhone}` : ''}`,
      ...(ref ? [`الرقم المرجعي: ${ref}`] : []),
      `التاريخ: ${tx.txDateCairo}`,
    ];
    return {
      isInc,
      isInternal,
      title,
      accent,
      partyLabel,
      partyName,
      partyPhone,
      bankFee,
      channelLabel,
      walletLabel,
      limitNum,
      ref,
      txCode: tx.txCode,
      amountText: formatPiasters(tx.amountPiasters),
      dateText: tx.txDateCairo,
      shareText: textLines.join('\n'),
    };
  }, [payload]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = 720;
    const rows: [string, string][] = [
      ['رقم العملية', info.txCode],
      ['الوسيلة', info.limitNum ? `${info.channelLabel} · ${info.limitNum}` : info.channelLabel],
      ['الحساب / الخزنة', info.walletLabel],
      [info.partyLabel, info.partyPhone ? `${info.partyName} (${info.partyPhone})` : info.partyName],
      ...(info.bankFee !== 0 ? ([['عمولة البنك', formatPiasters(info.bankFee)]] as [string, string][]) : []),
      ...(info.ref ? ([['الرقم المرجعي', info.ref]] as [string, string][]) : []),
      ['التاريخ والوقت', info.dateText],
    ];
    const h = 390 + rows.length * 52;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    // Card
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(36, 36, w - 72, h - 72, 28);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Top Accent Header Band
    ctx.fillStyle = info.accent;
    ctx.beginPath();
    ctx.roundRect(36, 36, w - 72, 118, [28, 28, 0, 0]);
    ctx.fill();

    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 20px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    ctx.fillText('تحويلات — إيصال مالي معتمد', w / 2, 82);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 32px "Cairo", "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(info.title, w / 2, 128);

    // Amount section
    ctx.fillStyle = '#64748b';
    ctx.font = '600 20px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('المبلغ', w / 2, 200);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 50px "IBM Plex Mono", "Cairo", sans-serif';
    ctx.fillText(info.amountText, w / 2, 258);

    // Divider
    ctx.strokeStyle = '#e2e8f0';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(76, 294);
    ctx.lineTo(w - 76, 294);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rows
    let y = 342;
    for (const [k, v] of rows) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 20px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(k, w - 76, y);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 20px "IBM Plex Sans Arabic", sans-serif';
      const clipped = v.length > 34 ? `${v.slice(0, 33)}…` : v;
      ctx.fillText(clipped, 76, y);

      if (y + 20 < h - 85) {
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(76, y + 18);
        ctx.lineTo(w - 76, y + 18);
        ctx.stroke();
      }
      y += 52;
    }

    // Footer
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 16px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('تم إنشاء هذا الإيصال من نظام تحويلات للإدارة المحاسبية', w / 2, h - 56);

    setImageUrl(canvas.toDataURL('image/png'));
  }, [info]);

  const handleDownload = () => {
    if (!imageUrl) return;
    const a = document.createElement('a');
    a.href = imageUrl;
    a.download = `receipt_${info.txCode}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleShareNative = async () => {
    if (!canvasRef.current) return;
    setSharingBusy(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvasRef.current?.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const file = new File([blob], `receipt_${info.txCode}.png`, { type: 'image/png' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: info.title, text: info.shareText });
          return;
        }
      }
      handleDownload();
    } catch {
      // user cancelled or browser blocked
    } finally {
      setSharingBusy(false);
    }
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(info.shareText);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
            مشاركة إيصال العملية
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <canvas ref={canvasRef} className="hidden" />
          {imageUrl && (
            <img
              src={imageUrl}
              alt={`إيصال ${info.txCode}`}
              className="w-full h-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs"
            />
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleShareNative}
              disabled={sharingBusy || !imageUrl}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Share2 className="w-4 h-4" />
              <span>مشاركة الصورة</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!imageUrl}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>تحميل PNG</span>
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(info.shareText)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2.5 text-xs sm:text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl flex items-center justify-center gap-1.5"
            >
              <MessageCircle className="w-4 h-4" />
              <span>إرسال واتساب</span>
            </a>
            <button
              type="button"
              onClick={handleCopyText}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedText ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              <span>{copiedText ? 'تم النسخ' : 'نسخ النص'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
