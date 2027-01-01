import { CheckCircle2, Loader2, MessageSquareQuote, Star } from 'lucide-react';
import React, { useMemo } from 'react';
import type { PortalReviewDoc } from './types';

interface PortalReviewsSectionProps {
  reviews: PortalReviewDoc[];
  loading: boolean;
}

export const PortalReviewsSection: React.FC<PortalReviewsSectionProps> = ({ reviews, loading }) => {
  const avgRating = useMemo(() => {
    if (reviews.length === 0) return 0;
    const total = reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
    return Math.round((total / reviews.length) * 10) / 10;
  }, [reviews]);

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">آراء العملاء والتعليقات</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            تقييمات مرتبطة بطلبات مكتملة داخل البوابة، وآراء عملاء منقولة بواسطة الإدارة مع توضيح مصدر كل تعليق.
          </p>
        </div>
        {reviews.length > 0 && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs">
            <div className="flex items-center gap-0.5 text-amber-500">
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
              <span className="font-mono-num font-bold text-slate-900">{avgRating.toFixed(1)}</span>
            </div>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-slate-600 font-mono-num">{reviews.length} تعليق</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          جارٍ تحميل التقييمات...
        </div>
      ) : reviews.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-1.5">
          <MessageSquareQuote className="w-6 h-6 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-700">لا توجد تعليقات منشورة بعد</p>
          <p className="text-xs text-slate-500">
            بعد إتمام أول عملية تحويل، يمكن لصاحب الطلب إضافة تقييمه وتعليقه مباشرة من صفحة «طلباتي».
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {reviews.map((rev) => (
            <article
              key={rev.id}
              className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-0.5" aria-label={`التقييم ${rev.rating} من 5`}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={`w-3.5 h-3.5 ${
                          star <= rev.rating
                            ? 'fill-amber-400 text-amber-500'
                            : 'text-slate-200 dark:text-slate-700'
                        }`}
                      />
                    ))}
                  </div>
                  {rev.source === 'admin' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <MessageSquareQuote className="w-3 h-3" />
                      مُضاف بواسطة الإدارة
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                      عملية مكتملة موثقة
                    </span>
                  )}
                </div>

                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {rev.comment}
                </p>
              </div>

              <div className="pt-2.5 border-t border-slate-100 space-y-1 text-[11px] text-slate-500">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 truncate">{rev.reviewerName}</span>
                  <span className="font-mono-num shrink-0">{rev.createdAtCairo.slice(0, 10)}</span>
                </div>
                <div className="truncate text-slate-500">
                  {rev.fromServiceName}
                  {rev.toServiceName && rev.toServiceName !== rev.fromServiceName
                    ? ` ← ${rev.toServiceName}`
                    : ''}
                  {rev.amountSummary ? ` · ${rev.amountSummary}` : ''}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
