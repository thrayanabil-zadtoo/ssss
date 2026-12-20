import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { formatPercentFromThousandths, formatPiasters, getCairoNow } from '../shared/money.ts';
import {
  BANK_FEE_SOURCE_LABELS,
  CHANNEL_LABELS,
  PROFIT_METHOD_LABELS,
  type BankFeeSource,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ProfitCollection,
  type RecipientRecord,
  type ReconciliationAdjustment,
  type SavingsMovement,
  type WalletRecord,
} from '../shared/types.ts';

type ReportType =
  | 'incoming'
  | 'outgoing'
  | 'profits_due'
  | 'profits_collected'
  | 'wallet_statements'
  | 'recipient_statements'
  | 'reconciliation'
  | 'corrections'
  | 'supervisor_comparison';

type PeriodPreset = 'today' | 'week' | 'month' | 'year' | 'custom' | 'all';

interface ReportsViewProps {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  collections: ProfitCollection[];
  wallets: WalletRecord[];
  recipients: RecipientRecord[];
  adjustments: ReconciliationAdjustment[];
  savingsMovements?: SavingsMovement[];
  canViewProfitTotals?: boolean;
  onPrintReport: (report: PrintableReportData) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  incoming,
  outgoing,
  collections,
  wallets,
  recipients,
  adjustments,
  savingsMovements = [],
  canViewProfitTotals = false,
  onPrintReport,
}) => {
  const [reportType, setReportType] = useState<ReportType>('incoming');
  const [period, setPeriod] = useState<PeriodPreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const { dateFrom, dateTo } = useMemo(() => {
    const today = getCairoNow().cairoDate;
    if (period === 'today') return { dateFrom: today, dateTo: today };
    if (period === 'week') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      return { dateFrom: d.toISOString().slice(0, 10), dateTo: today };
    }
    if (period === 'month') return { dateFrom: `${today.slice(0, 7)}-01`, dateTo: today };
    if (period === 'year') return { dateFrom: `${today.slice(0, 4)}-01-01`, dateTo: today };
    if (period === 'custom') return { dateFrom: customFrom, dateTo: customTo };
    return { dateFrom: '', dateTo: '' };
  }, [period, customFrom, customTo]);

  const inRange = (dateStr: string) => {
    const d = dateStr.slice(0, 10);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };

  const reportData = useMemo((): {
    title: string;
    summaryPairs: { label: string; value: string }[];
    headers: string[];
    rows: (string | number)[][];
  } => {
    if (reportType === 'incoming') {
      const list = incoming.filter((t) => t.status === 'approved' && inRange(t.txDateCairo));
      const sumAmt = list.reduce((a, b) => a + b.amountPiasters, 0);
      const sumProf = list.reduce((a, b) => a + b.profitPiasters, 0);
      const sumBankFees = list.reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      return {
        title: 'تقرير الوارد التفصيلي',
        summaryPairs: [
          { label: 'عدد العمليات', value: String(list.length) },
          { label: 'إجمالي الوارد', value: formatPiasters(sumAmt) },
          ...(canViewProfitTotals
            ? [
                { label: 'إجمالي أرباح الوارد', value: formatPiasters(sumProf) },
                { label: 'إجمالي العمولات البنكية (للعرض)', value: formatPiasters(sumBankFees) },
              ]
            : []),
        ],
        headers: ['رقم العملية', 'التاريخ', 'المرسل', 'الحساب', 'الوسيلة', 'المبلغ (ج.م)', 'طريقة الربح', 'النسبة / الثابت', 'الربح (ج.م)', 'عمولة البنك (ج.م)', 'المستخدم'],
        rows: list.map((t) => [
          t.txCode,
          t.txDateCairo,
          t.senderName || '—',
          t.walletName,
          CHANNEL_LABELS[t.channel],
          formatPiasters(t.amountPiasters, false),
          PROFIT_METHOD_LABELS[t.profitMethod],
          t.profitMethod === 'percentage'
            ? formatPercentFromThousandths(t.profitPercentThousandths)
            : t.profitMethod === 'fixed'
            ? formatPiasters(t.profitFixedPiasters, false)
            : '0',
          formatPiasters(t.profitPiasters, false),
          formatPiasters(Number(t.bankFeePiasters || 0), false),
          t.createdByUsername,
        ]),
      };
    }

    if (reportType === 'outgoing') {
      const list = outgoing.filter((t) => t.status === 'approved' && inRange(t.txDateCairo));
      const sumAmt = list.reduce((a, b) => a + b.amountPiasters, 0);
      const sumBankFees = list.reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      const sumBankFeesFromBalance = list
        .filter((b) => b.bankFeeSource !== 'profit')
        .reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      const sumBankFeesFromProfit = list
        .filter((b) => b.bankFeeSource === 'profit')
        .reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      return {
        title: 'تقرير الصادر التفصيلي',
        summaryPairs: [
          { label: 'عدد التحويلات', value: String(list.length) },
          { label: 'إجمالي الصادر', value: formatPiasters(sumAmt) },
          ...(sumBankFeesFromProfit !== 0
            ? [
                { label: 'خصومات البنك (من الرصيد)', value: formatPiasters(sumBankFeesFromBalance) },
                { label: 'خصومات البنك (من الربح)', value: formatPiasters(sumBankFeesFromProfit) },
              ]
            : [{ label: 'إجمالي خصومات البنك', value: formatPiasters(sumBankFees) }]),
          { label: 'إجمالي المخصوم من الرصيد الأساسي', value: formatPiasters(sumAmt + sumBankFeesFromBalance) },
        ],
        headers: [
          'رقم العملية',
          'التاريخ',
          'المستلم',
          'الهاتف',
          'الحساب المصدر',
          'الوسيلة',
          'المبلغ (ج.م)',
          'عمولة البنك (ج.م)',
          'جهة خصم العمولة',
          'المخصوم من الرصيد الأساسي (ج.م)',
          'المرجعي',
          'المستخدم',
        ],
        rows: list.map((t) => {
          const fee = Number(t.bankFeePiasters || 0);
          const feeSource: BankFeeSource = t.bankFeeSource === 'profit' ? 'profit' : 'balance';
          const mainDeducted = t.amountPiasters + (feeSource === 'balance' ? fee : 0);
          return [
            t.txCode,
            t.txDateCairo,
            t.recipientName,
            t.recipientPhone || '—',
            t.walletName,
            CHANNEL_LABELS[t.channel],
            formatPiasters(t.amountPiasters, false),
            formatPiasters(fee, false),
            fee !== 0 ? BANK_FEE_SOURCE_LABELS[feeSource] : '—',
            formatPiasters(mainDeducted, false),
            t.referenceNumber || '—',
            t.createdByUsername,
          ];
        }),
      };
    }

    if (reportType === 'profits_due') {
      const list = incoming.filter((t) => t.status === 'approved' && inRange(t.txDateCairo));
      const sumProf = list.reduce((a, b) => a + b.profitPiasters, 0);
      const sumOutProfitFees = outgoing
        .filter((t) => t.status === 'approved' && t.bankFeeSource === 'profit' && inRange(t.txDateCairo))
        .reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      return {
        title: 'تقرير الأرباح المستحقة',
        summaryPairs: [
          { label: 'عدد العمليات', value: String(list.length) },
          ...(sumOutProfitFees !== 0
            ? [
                { label: 'أرباح الوارد (قبل خصم البنك)', value: formatPiasters(sumProf) },
                { label: 'عمولات بنك مخصومة من الربح', value: formatPiasters(sumOutProfitFees) },
                { label: 'صافي الربح المستحق', value: formatPiasters(sumProf - sumOutProfitFees) },
              ]
            : [{ label: 'إجمالي الأرباح المستحقة', value: formatPiasters(sumProf) }]),
        ],
        headers: ['رقم العملية', 'التاريخ', 'مبلغ الوارد', 'طريقة الاحتساب', 'المعادلة', 'الربح المستحق (ج.م)', 'المستخدم'],
        rows: list.map((t) => [
          t.txCode,
          t.txDateCairo,
          formatPiasters(t.amountPiasters, false),
          PROFIT_METHOD_LABELS[t.profitMethod],
          t.profitFormulaText || '—',
          formatPiasters(t.profitPiasters, false),
          t.createdByUsername,
        ]),
      };
    }

    if (reportType === 'profits_collected') {
      const grossDue = incoming.filter((t) => t.status === 'approved' && inRange(t.txDateCairo)).reduce((a, b) => a + b.profitPiasters, 0);
      const sumOutProfitFees = outgoing
        .filter((t) => t.status === 'approved' && t.bankFeeSource === 'profit' && inRange(t.txDateCairo))
        .reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
      const totalDue = grossDue - sumOutProfitFees;
      const list = collections.filter((c) => inRange(c.collectedAtCairo));
      const totalCol = list.reduce((a, b) => a + b.amountPiasters, 0);
      return {
        title: 'تقرير الأرباح المحصلة وغير المحصلة',
        summaryPairs: [
          { label: 'الأرباح المستحقة (الفترة)', value: formatPiasters(totalDue) },
          { label: 'الأرباح المحصلة (الفترة)', value: formatPiasters(totalCol) },
          { label: 'الفرق غير المحصل', value: formatPiasters(totalDue - totalCol) },
        ],
        headers: ['رقم السند', 'تاريخ التحصيل', 'الحساب المستقبل', 'الطريقة', 'الرقم المرجعي', 'المبلغ المحصل (ج.م)', 'الملاحظات', 'المستخدم'],
        rows: list.map((c) => [
          c.collectionCode,
          c.collectedAtCairo,
          c.walletName,
          c.collectionMethod || '—',
          c.referenceNumber || '—',
          formatPiasters(c.amountPiasters, false),
          c.notes || '—',
          c.createdByUsername,
        ]),
      };
    }

    if (reportType === 'wallet_statements') {
      const totalOutgoingBankFees = wallets.reduce((a, w) => a + w.totalOutgoingBankFeesPiasters, 0);
      const totalProfitDue = wallets.reduce((a, w) => a + w.totalProfitDuePiasters, 0);
      const totalNetAfterProfit = wallets.reduce((a, w) => a + w.netBalanceAfterProfitPiasters, 0);
      return {
        title: 'كشف حساب المحافظ والحسابات',
        summaryPairs: [
          { label: 'عدد الحسابات', value: String(wallets.length) },
          { label: 'إجمالي خصومات البنك', value: formatPiasters(totalOutgoingBankFees) },
          ...(canViewProfitTotals ? [{ label: 'إجمالي خصومات العمولة', value: formatPiasters(totalProfitDue) }] : []),
          {
            label: canViewProfitTotals ? 'إجمالي الرصيد المتاح بعد الخصومات' : 'إجمالي الرصيد المتاح',
            value: formatPiasters(totalNetAfterProfit),
          },
        ],
        headers: [
          'اسم الحساب',
          'النوع',
          'الافتتاحي (ج.م)',
          'إجمالي الوارد (ج.م)',
          'إجمالي الصادر (ج.م)',
          'خصومات البنك (ج.م)',
          'التسويات (ج.م)',
          ...(canViewProfitTotals ? ['العمولة (ج.م)'] : []),
          canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات (ج.م)' : 'الرصيد المتاح (ج.م)',
        ],
        rows: wallets.map((w) => [
          w.name,
          CHANNEL_LABELS[w.walletType],
          formatPiasters(w.openingBalancePiasters, false),
          formatPiasters(w.totalIncomingPiasters, false),
          formatPiasters(w.totalOutgoingPiasters, false),
          formatPiasters(w.totalOutgoingBankFeesPiasters, false),
          formatPiasters(w.totalAdjustmentsPiasters, false),
          ...(canViewProfitTotals ? [formatPiasters(w.totalProfitDuePiasters, false)] : []),
          formatPiasters(w.netBalanceAfterProfitPiasters, false),
        ]),
      };
    }

    if (reportType === 'recipient_statements') {
      return {
        title: 'كشف حساب المستلمين',
        summaryPairs: [{ label: 'عدد المستلمين المسجلين', value: String(recipients.length) }],
        headers: ['اسم المستلم', 'رقم الهاتف', 'الوسيلة المفضلة', 'عدد التحويلات', 'إجمالي المبالغ المحولة (ج.م)'],
        rows: recipients.map((r) => [
          r.name,
          r.phone || '—',
          CHANNEL_LABELS[r.preferredChannel],
          r.transferCount,
          formatPiasters(r.totalSentPiasters, false),
        ]),
      };
    }

    if (reportType === 'reconciliation') {
      const list = adjustments.filter((a) => inRange(a.createdAtCairo));
      return {
        title: 'تقرير المطابقة المالية',
        summaryPairs: [{ label: 'عدد عمليات المطابقة', value: String(list.length) }],
        headers: ['رقم القيد', 'التاريخ', 'الحساب', 'المسجل بالحساب', 'الفعلي', 'الفرق / التسوية', 'السبب', 'الحالة'],
        rows: list.map((a) => [
          a.adjustmentCode,
          a.createdAtCairo,
          a.walletName,
          formatPiasters(a.bookBalanceAtCheckPiasters, false),
          formatPiasters(a.actualBalancePiasters, false),
          formatPiasters(a.adjustmentPiasters, false),
          a.reason,
          a.status === 'approved' ? 'معتمدة' : 'معلقة',
        ]),
      };
    }

    if (reportType === 'supervisor_comparison') {
      const statsMap = new Map<
        string,
        {
          username: string;
          inCount: number;
          inTotal: number;
          outCount: number;
          outTotal: number;
          profit: number;
          savingsAdded: number;
        }
      >();
      const ensure = (u: string) => {
        const key = (u || 'غير محدد').trim() || 'غير محدد';
        let entry = statsMap.get(key);
        if (!entry) {
          entry = {
            username: key,
            inCount: 0,
            inTotal: 0,
            outCount: 0,
            outTotal: 0,
            profit: 0,
            savingsAdded: 0,
          };
          statsMap.set(key, entry);
        }
        return entry;
      };

      for (const t of incoming) {
        if (t.status !== 'approved' || t.entryKind === 'reversal' || t.hasReversal) continue;
        if (!inRange(t.txDateCairo)) continue;
        const st = ensure(t.createdByUsername);
        st.inCount += 1;
        st.inTotal += t.amountPiasters;
        st.profit += t.profitPiasters;
      }
      for (const t of outgoing) {
        if (t.status !== 'approved' || t.entryKind === 'reversal' || t.hasReversal) continue;
        if (!inRange(t.txDateCairo)) continue;
        const st = ensure(t.createdByUsername);
        st.outCount += 1;
        st.outTotal += t.amountPiasters;
        if (t.bankFeeSource === 'profit') {
          st.profit -= Number(t.bankFeePiasters || 0);
        }
      }
      for (const m of savingsMovements) {
        if (m.type !== 'deposit' || !inRange(m.movementDateCairo)) continue;
        const st = ensure(m.createdByUsername);
        st.savingsAdded += m.amountPiasters;
      }

      const rowsList = Array.from(statsMap.values()).sort(
        (a, b) => b.inTotal + b.outTotal - (a.inTotal + a.outTotal)
      );
      const totalIn = rowsList.reduce((a, r) => a + r.inTotal, 0);
      const totalOut = rowsList.reduce((a, r) => a + r.outTotal, 0);
      const totalProfit = rowsList.reduce((a, r) => a + r.profit, 0);

      return {
        title: 'تقرير مقارنة المشرفين / الحسابات',
        summaryPairs: [
          { label: 'عدد المشرفين النشطين', value: String(rowsList.length) },
          { label: 'إجمالي الوارد', value: formatPiasters(totalIn) },
          { label: 'إجمالي الصادر', value: formatPiasters(totalOut) },
          ...(canViewProfitTotals ? [{ label: 'إجمالي صافي الربح', value: formatPiasters(totalProfit) }] : []),
        ],
        headers: [
          'المشرف / المستخدم',
          'عدد الوارد',
          'إجمالي الوارد (ج.م)',
          'عدد الصادر',
          'إجمالي الصادر (ج.م)',
          ...(canViewProfitTotals ? ['صافي الربح (ج.م)'] : []),
          'المضاف للتوفير (ج.م)',
          'صافي التدفق (وارد - صادر)',
        ],
        rows: rowsList.map((r) => [
          r.username,
          r.inCount,
          formatPiasters(r.inTotal, false),
          r.outCount,
          formatPiasters(r.outTotal, false),
          ...(canViewProfitTotals ? [formatPiasters(r.profit, false)] : []),
          formatPiasters(r.savingsAdded, false),
          formatPiasters(r.inTotal - r.outTotal, false),
        ]),
      };
    }

    // corrections & reversals
    const revIn = incoming.filter((t) => t.entryKind === 'reversal' && inRange(t.createdAtCairo));
    const revOut = outgoing.filter((t) => t.entryKind === 'reversal' && inRange(t.createdAtCairo));
    const adjList = adjustments.filter((a) => inRange(a.createdAtCairo));
    const combinedRows: (string | number)[][] = [
      ...revIn.map((r) => [r.txCode, r.createdAtCairo, 'قيد عكسي وارد', r.walletName, formatPiasters(r.amountPiasters, false), r.reversalReason || '—', r.createdByUsername]),
      ...revOut.map((r) => [r.txCode, r.createdAtCairo, 'قيد عكسي صادر', r.walletName, formatPiasters(r.amountPiasters + Number(r.bankFeePiasters || 0), false), r.reversalReason || '—', r.createdByUsername]),
      ...adjList.map((a) => [a.adjustmentCode, a.createdAtCairo, 'تسوية مطابقة', a.walletName, formatPiasters(a.adjustmentPiasters, false), a.reason, a.createdByUsername]),
    ];

    return {
      title: 'تقرير التسويات والتصحيحات والقيود العكسية',
      summaryPairs: [{ label: 'إجمالي القيود', value: String(combinedRows.length) }],
      headers: ['رقم القيد', 'التاريخ', 'النوع', 'الحساب', 'الأثر (ج.م)', 'السبب', 'المستخدم'],
      rows: combinedRows,
    };
  }, [reportType, incoming, outgoing, collections, wallets, recipients, adjustments, savingsMovements, dateFrom, dateTo, canViewProfitTotals]);

  const REPORT_OPTIONS: { id: ReportType; label: string }[] = useMemo(
    () => [
      { id: 'incoming', label: 'تقرير الوارد التفصيلي' },
      { id: 'outgoing', label: 'تقرير الصادر التفصيلي' },
      ...(canViewProfitTotals
        ? ([
            { id: 'profits_due', label: 'تقرير الأرباح المستحقة' },
            { id: 'profits_collected', label: 'تقرير الأرباح المحصلة وغير المحصلة' },
          ] as { id: ReportType; label: string }[])
        : []),
      { id: 'wallet_statements', label: 'كشف حساب كل محفظة' },
      { id: 'recipient_statements', label: 'كشف حساب كل مستلم' },
      { id: 'supervisor_comparison', label: 'مقارنة المشرفين / الحسابات (شهري)' },
      { id: 'reconciliation', label: 'تقرير المطابقة المالية' },
      { id: 'corrections', label: 'تقرير التسويات والتصحيحات' },
    ],
    [canViewProfitTotals]
  );

  useEffect(() => {
    if (!REPORT_OPTIONS.some((opt) => opt.id === reportType) && REPORT_OPTIONS.length > 0) {
      setReportType(REPORT_OPTIONS[0].id);
    }
  }, [REPORT_OPTIONS, reportType]);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">التقارير والتصدير</h2>
            <p className="text-xs text-slate-500 mt-0.5">تقارير يومية وأسبوعية وشهرية وسنوية ومخصصة مع دعم Excel وPDF باللغة العربية</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => exportToExcel(reportData.title, `tahweelat_${reportType}`, reportData.headers, reportData.rows)}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
            <button
              onClick={() =>
                onPrintReport({
                  title: reportData.title,
                  subtitle: dateFrom || dateTo ? `الفترة: ${dateFrom || 'البداية'} إلى ${dateTo || 'الآن'}` : 'كامل الفترة منذ بداية العمل',
                  generatedAt: new Date().toLocaleString('ar-EG'),
                  summaryPairs: reportData.summaryPairs,
                  headers: reportData.headers,
                  rows: reportData.rows,
                })
              }
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / تصدير PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">نوع التقرير</label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {REPORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">الفترة الزمنية</label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'الكل'],
                  ['today', 'يومي'],
                  ['week', 'أسبوعي'],
                  ['month', 'شهري'],
                  ['year', 'سنوي'],
                  ['custom', 'فترة مخصصة'],
                ] as [PeriodPreset, string][]
              ).map(([p, label]) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    period === p ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-3 max-w-md">
            <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg" />
            <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg" />
          </div>
        )}
      </div>

      {/* Summary Strip */}
      <div className={`grid grid-cols-1 ${reportData.summaryPairs.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'} gap-4`}>
        {reportData.summaryPairs.map((pair, idx) => (
          <div key={idx} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">{pair.label}</div>
            <div className="text-lg font-bold font-mono-num text-slate-900 mt-1">{pair.value}</div>
          </div>
        ))}
      </div>

      {/* Preview Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                {reportData.headers.map((h, i) => (
                  <th key={i} className="text-right font-medium px-3 py-3 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reportData.rows.length === 0 ? (
                <tr>
                  <td colSpan={reportData.headers.length} className="px-4 py-12 text-center text-slate-500">
                    لا توجد بيانات لهذا التقرير في الفترة المحددة.
                  </td>
                </tr>
              ) : (
                reportData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-2.5 text-slate-800 whitespace-nowrap">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
