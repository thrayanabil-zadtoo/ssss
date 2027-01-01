import { getInternalTransferPairKey } from '../shared/internalTransfer.ts';
import {
  CHANNEL_LIMIT_RULES,
  cleanWalletNumberInput,
  computeDirectionLimitReport,
  computeWalletNumberNetBalances,
  isLimitChannel,
  normalizeWalletNumberKey,
  resolveTxLimitWalletNumber,
} from '../shared/limits.ts';
import { calculatePercentageProfit, formatPiasters, getCairoNow } from '../shared/money.ts';
import type {
  AuditLogEntry,
  DashboardSummary,
  IncomingTransaction,
  OutgoingTransaction,
  ProfitCollection,
  ReconciliationAdjustment,
  SavingsBox,
  SavingsMovement,
  TransferChannel,
  WalletRecord,
} from '../shared/types.ts';
import type { NavTarget } from '../components/DashboardView.tsx';
import { buildReferenceWalletOptions, isKnownWalletReference } from '../components/TransactionHelpers.tsx';

export type FindingSeverity = 'critical' | 'warning' | 'info';

export type FindingCategory =
  | 'duplicate'
  | 'overlap'
  | 'balance_mismatch'
  | 'profit_error'
  | 'savings_sync'
  | 'limit_breach'
  | 'unassigned_number'
  | 'pending_stale'
  | 'audit_denied';

export type FindingAction =
  | { kind: 'reverse_incoming'; txId: number; txCode: string; label: string; confirmText: string }
  | { kind: 'reverse_outgoing'; txId: number; txCode: string; label: string; confirmText: string }
  | { kind: 'approve_incoming'; txId: number; txCode: string; label: string }
  | { kind: 'approve_outgoing'; txId: number; txCode: string; label: string }
  | { kind: 'approve_adjustment'; adjId: number; code: string; label: string }
  | { kind: 'delete_savings_movement'; movementId: number; code: string; label: string; confirmText: string }
  | { kind: 'sync_savings'; label: string }
  | {
      kind: 'assign_incoming_wallet_num';
      txId: number;
      txCode: string;
      number: string;
      channel: TransferChannel;
      label: string;
    }
  | {
      kind: 'assign_outgoing_wallet_num';
      txId: number;
      txCode: string;
      number: string;
      channel: TransferChannel;
      label: string;
    }
  | { kind: 'navigate'; target: NavTarget; label: string };

export interface AuditFinding {
  id: string;
  severity: FindingSeverity;
  category: FindingCategory;
  title: string;
  analysis: string;
  suggestion: string;
  refs: string[];
  action?: FindingAction;
}

export const FINDING_CATEGORY_LABELS: Record<FindingCategory, string> = {
  duplicate: 'تكرار محتمل',
  overlap: 'تداخل / اختلاط',
  balance_mismatch: 'عدم تطابق أرصدة',
  profit_error: 'خطأ احتساب ربح',
  savings_sync: 'خلل توفير / مزامنة',
  limit_breach: 'تجاوز حد',
  unassigned_number: 'رقم محفظة مفقود',
  pending_stale: 'قيد معلق',
  audit_denied: 'محاولات مرفوضة',
};

export const FINDING_SEVERITY_LABELS: Record<FindingSeverity, string> = {
  critical: 'حرج',
  warning: 'تنبيه',
  info: 'معلومة',
};

function parseCairoToMs(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:\s+|T)(\d{2}):(\d{2})(?::(\d{2}))?/.exec((dateStr || '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0));
}

export interface ScanWorkspaceParams {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  collections: ProfitCollection[];
  adjustments: ReconciliationAdjustment[];
  savingsBoxes: SavingsBox[];
  savingsMovements: SavingsMovement[];
  auditLogs: AuditLogEntry[];
  summary: DashboardSummary;
  canViewProfitTotals: boolean;
}

export interface RolloverAuditSummary {
  totalPairs: number;
  completePairs: number;
  issuePairs: number;
  prevYearPendingIncoming: number;
  prevYearPendingOutgoing: number;
  currentYear: number;
}

export function computeRolloverAuditSummary(params: {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
}): RolloverAuditSummary {
  const { incoming, outgoing } = params;
  const currentYear = Number(getCairoNow().cairoDate.slice(0, 4)) || 2027;

  const pairMap = new Map<
    string,
    { outs: OutgoingTransaction[]; ins: IncomingTransaction[] }
  >();
  const touch = (ref: string) => {
    let entry = pairMap.get(ref);
    if (!entry) {
      entry = { outs: [], ins: [] };
      pairMap.set(ref, entry);
    }
    return entry;
  };

  for (const tx of outgoing) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (key) touch(key).outs.push(tx);
  }
  for (const tx of incoming) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (key) touch(key).ins.push(tx);
  }

  let completePairs = 0;
  let issuePairs = 0;
  for (const { outs, ins } of pairMap.values()) {
    const isComplete =
      outs.length === 1 &&
      ins.length === 1 &&
      outs[0].amountPiasters === ins[0].amountPiasters &&
      Boolean(outs[0].hasReversal) === Boolean(ins[0].hasReversal) &&
      (Boolean(ins[0].hasReversal) ||
        (Number(ins[0].profitPiasters || 0) === 0 && Number(ins[0].bankFeePiasters || 0) === 0));
    if (isComplete) completePairs += 1;
    else issuePairs += 1;
  }

  const getTxYear = (dateStr?: string | null) => {
    const m = /^(\d{4})-/.exec((dateStr || '').trim());
    return m ? Number(m[1]) : 0;
  };
  const prevYearPendingIncoming = incoming.filter((t) => {
    if (t.status !== 'pending') return false;
    const y = getTxYear(t.txDateCairo || t.createdAtCairo);
    return y > 0 && y < currentYear;
  }).length;
  const prevYearPendingOutgoing = outgoing.filter((t) => {
    if (t.status !== 'pending') return false;
    const y = getTxYear(t.txDateCairo || t.createdAtCairo);
    return y > 0 && y < currentYear;
  }).length;

  return {
    totalPairs: pairMap.size,
    completePairs,
    issuePairs,
    prevYearPendingIncoming,
    prevYearPendingOutgoing,
    currentYear,
  };
}

export function runWorkspaceIntegrityScan(params: ScanWorkspaceParams): AuditFinding[] {
  const {
    incoming,
    outgoing,
    wallets,
    collections,
    adjustments,
    savingsBoxes,
    savingsMovements,
    auditLogs,
    summary,
    canViewProfitTotals,
  } = params;

  const findings: AuditFinding[] = [];
  const walletsById = new Map<number, WalletRecord>();
  for (const w of wallets) walletsById.set(w.id, w);

  const incomingById = new Map<number, IncomingTransaction>();
  for (const tx of incoming) incomingById.set(tx.id, tx);
  const outgoingById = new Map<number, OutgoingTransaction>();
  for (const tx of outgoing) outgoingById.set(tx.id, tx);

  const boxById = new Map<number, SavingsBox>();
  for (const b of savingsBoxes) boxById.set(b.id, b);

  const refOptions = buildReferenceWalletOptions(wallets, incoming, outgoing);
  const nowInfo = getCairoNow();
  const todayCairo = nowInfo.cairoDate;
  const nowMs = parseCairoToMs(nowInfo.cairoDisplay) ?? Date.now();

  /* ==================== 1. DUPLICATES (INCOMING & OUTGOING) ==================== */
  const scanDuplicates = (direction: 'incoming' | 'outgoing') => {
    const list = direction === 'incoming' ? incoming : outgoing;
    const seenPairs = new Set<string>();
    const normalTxs = list
      .filter((t) => t.entryKind === 'normal' && !t.hasReversal)
      .sort((a, b) => a.txDateCairo.localeCompare(b.txDateCairo) || a.id - b.id);

    for (let i = 0; i < normalTxs.length; i++) {
      const a = normalTxs[i];
      const dayA = (a.txDateCairo || '').slice(0, 10);
      if (!dayA) continue;
      const nameA = (
        direction === 'incoming'
          ? (a as IncomingTransaction).senderName
          : (a as OutgoingTransaction).recipientName
      )
        .trim()
        .toLowerCase();
      const phoneA = normalizeWalletNumberKey(
        direction === 'incoming'
          ? (a as IncomingTransaction).senderPhone
          : (a as OutgoingTransaction).recipientPhone
      );
      const refA = (a.referenceNumber || '').trim().toLowerCase();
      const checkRefA = Boolean(refA) && !isKnownWalletReference(a.referenceNumber || '', refOptions);

      for (let j = i + 1; j < normalTxs.length; j++) {
        const b = normalTxs[j];
        const dayB = (b.txDateCairo || '').slice(0, 10);
        if (dayB !== dayA) continue;
        if (b.amountPiasters !== a.amountPiasters) continue;

        const nameB = (
          direction === 'incoming'
            ? (b as IncomingTransaction).senderName
            : (b as OutgoingTransaction).recipientName
        )
          .trim()
          .toLowerCase();
        const phoneB = normalizeWalletNumberKey(
          direction === 'incoming'
            ? (b as IncomingTransaction).senderPhone
            : (b as OutgoingTransaction).recipientPhone
        );
        const refB = (b.referenceNumber || '').trim().toLowerCase();

        const phoneMatch = Boolean(phoneA && phoneB && phoneA === phoneB);
        const nameMatch = Boolean(nameA && nameB && nameA === nameB);
        const refMatch = Boolean(checkRefA && refB && refA === refB);
        if (!phoneMatch && !nameMatch && !refMatch) continue;

        const pairKey = `${direction}-${a.id}-${b.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const msA = parseCairoToMs(a.txDateCairo);
        const msB = parseCairoToMs(b.txDateCairo);
        const diffMin = msA !== null && msB !== null ? Math.round(Math.abs(msB - msA) / 60000) : null;
        const reasons: string[] = [];
        if (phoneMatch) reasons.push('نفس رقم الهاتف');
        else if (nameMatch) reasons.push('نفس الاسم');
        if (refMatch) reasons.push('نفس الرقم المرجعي');
        if (diffMin !== null && diffMin <= 30) reasons.push(`فارق ${diffMin} دقيقة فقط`);

        const dirLabel = direction === 'incoming' ? 'الوارد' : 'الصادر';
        const counterpartyDisplay =
          (direction === 'incoming'
            ? (b as IncomingTransaction).senderName || (b as IncomingTransaction).senderPhone
            : (b as OutgoingTransaction).recipientName || (b as OutgoingTransaction).recipientPhone) || '—';

        findings.push({
          id: `dup-${pairKey}`,
          severity: refMatch || (diffMin !== null && diffMin <= 30) ? 'critical' : 'warning',
          category: 'duplicate',
          title: `تكرار محتمل في ${dirLabel}: ${b.txCode} يشبه ${a.txCode}`,
          analysis: `العمليتان في يوم ${dayA} بنفس المبلغ (${formatPiasters(a.amountPiasters)}) ومع نفس الطرف (${counterpartyDisplay}) — أسباب التطابق: ${reasons.join('، ')}.`,
          suggestion: `إذا كانت العملية الثانية مكررة بالخطأ، يُنصح بعمل قيد عكسي لـ ${b.txCode}. أما إذا كانتا عمليتين منفصلتين فعلاً، يمكنك تركها/تجاهل هذا التنبيه.`,
          refs: [a.txCode, b.txCode],
          action:
            direction === 'incoming'
              ? {
                  kind: 'reverse_incoming',
                  txId: b.id,
                  txCode: b.txCode,
                  label: `عكس العملية ${b.txCode}`,
                  confirmText: `سيتم إنشاء قيد عكسي للعملية الواردة ${b.txCode} بمبلغ ${formatPiasters(b.amountPiasters)} لحذف أثر التكرار مع الاحتفاظ بسجل التدقيق.`,
                }
              : {
                  kind: 'reverse_outgoing',
                  txId: b.id,
                  txCode: b.txCode,
                  label: `عكس العملية ${b.txCode}`,
                  confirmText: `سيتم إنشاء قيد عكسي للعملية الصادرة ${b.txCode} بمبلغ ${formatPiasters(b.amountPiasters)} لحذف أثر التكرار مع الاحتفاظ بسجل التدقيق.`,
                },
        });
      }
    }
  };
  scanDuplicates('incoming');
  scanDuplicates('outgoing');

  /* ==================== 2. OVERLAP / MIX-UPS ==================== */
  const checkOverlap = (direction: 'incoming' | 'outgoing') => {
    const list = direction === 'incoming' ? incoming : outgoing;
    for (const tx of list) {
      if (tx.entryKind === 'reversal' || tx.hasReversal || tx.status !== 'approved') continue;
      const w = walletsById.get(tx.walletId);
      const rawNum = cleanWalletNumberInput(tx.limitWalletNumber);
      const isIpa = rawNum.includes('@');

      if (tx.channel === 'vodafone_cash' && isIpa) {
        findings.push({
          id: `overlap-ipa-vf-${direction}-${tx.id}`,
          severity: 'warning',
          category: 'overlap',
          title: `تداخل قناة ورقم محفظة في ${tx.txCode}`,
          analysis: `العملية مسجلة كـ «فودافون كاش» لكن رقم المحفظة المدخل (${rawNum}) يبدو كعنوان إنستاباي (@instapay).`,
          suggestion: 'راجع نوع الوسيلة أو رقم المحفظة في العملية حتى لا تختلط حدود فودافون كاش بحدود إنستاباي.',
          refs: [tx.txCode, rawNum],
          action: {
            kind: 'navigate',
            target: { page: direction === 'incoming' ? 'incoming' : 'outgoing', statusFilter: 'approved' },
            label: 'فتح العملية للمراجعة',
          },
        });
      } else if (w && isLimitChannel(tx.channel) && isLimitChannel(w.walletType) && w.walletType !== tx.channel) {
        findings.push({
          id: `overlap-ch-${direction}-${tx.id}`,
          severity: 'info',
          category: 'overlap',
          title: `اختلاف بين نوع المحفظة ووسيلة العملية (${tx.txCode})`,
          analysis: `العملية مسجلة بوسيلة «${CHANNEL_LIMIT_RULES[tx.channel].shortLabel}» لكنها مربوطة بالمحفظة «${w.name}» من نوع «${CHANNEL_LIMIT_RULES[w.walletType].shortLabel}».`,
          suggestion: 'تأكد أن الربط مقصود (مثلاً تحويل من إنستاباي إلى محفظة فودافون كاش) أو عدّل المحفظة المختارة إن كان خطأً.',
          refs: [tx.txCode, w.name],
          action: {
            kind: 'navigate',
            target: { page: direction === 'incoming' ? 'incoming' : 'outgoing', statusFilter: 'approved' },
            label: 'مراجعة العملية',
          },
        });
      }

      // Unassigned wallet number for limit channels
      if (isLimitChannel(tx.channel)) {
        const resolved = resolveTxLimitWalletNumber(tx, walletsById);
        if (resolved.source === 'none') {
          const sameChannelWithId = wallets.filter(
            (cw) => cw.isActive && cw.walletType === tx.channel && cleanWalletNumberInput(cw.accountIdentifier)
          );
          const suggestedWallet = sameChannelWithId.length === 1 ? sameChannelWithId[0] : null;
          const suggestedNum = suggestedWallet ? cleanWalletNumberInput(suggestedWallet.accountIdentifier) : '';

          findings.push({
            id: `unassigned-${direction}-${tx.id}`,
            severity: 'warning',
            category: 'unassigned_number',
            title: `عملية بدون رقم محفظة لحساب الحدود: ${tx.txCode}`,
            analysis: `العملية (${formatPiasters(tx.amountPiasters)}) عبر ${CHANNEL_LIMIT_RULES[tx.channel].shortLabel} غير مربوطة برقم محفظة، لذلك لا تدخل في حساب حدود الإرسال/الاستقبال ولا في الرصيد الفعلي المتبقي لكل رقم.`,
            suggestion: suggestedNum
              ? `يمكن ربطها مباشرةً بالرقم الوحيد النشط لهذه القناة (${suggestedNum} — ${suggestedWallet!.name}).`
              : 'افتح قسم الحدود لتحديد رقم المحفظة الصحيح لهذه العملية.',
            refs: [tx.txCode],
            action: suggestedNum
              ? direction === 'incoming'
                ? {
                    kind: 'assign_incoming_wallet_num',
                    txId: tx.id,
                    txCode: tx.txCode,
                    number: suggestedNum,
                    channel: tx.channel,
                    label: `ربط بـ ${suggestedNum}`,
                  }
                : {
                    kind: 'assign_outgoing_wallet_num',
                    txId: tx.id,
                    txCode: tx.txCode,
                    number: suggestedNum,
                    channel: tx.channel,
                    label: `ربط بـ ${suggestedNum}`,
                  }
              : {
                  kind: 'navigate',
                  target: { page: 'limits', direction: direction === 'incoming' ? 'receive' : 'send' },
                  label: 'فتح قسم الحدود',
                },
          });
        }
      }
    }
  };
  checkOverlap('incoming');
  checkOverlap('outgoing');

  /* ==================== 3. BALANCE MISMATCHES & NEGATIVE BALANCES ==================== */
  for (const w of wallets) {
    if (w.bookBalancePiasters < 0) {
      findings.push({
        id: `bal-neg-wallet-${w.id}`,
        severity: 'critical',
        category: 'balance_mismatch',
        title: `رصيد سالب في المحفظة «${w.name}»`,
        analysis: `الرصيد المسجل للمحفظة وصل إلى ${formatPiasters(w.bookBalancePiasters)}. قد يرجع ذلك إلى صادر مسجل مرتين أو وارد غير مسجل أو تسجيل تحويل على محفظة خاطئة.`,
        suggestion: 'راجع كشف حركة المحفظة أو نفّذ تسوية مطابقة من قسم المطابقة والتسويات.',
        refs: [w.name],
        action: {
          kind: 'navigate',
          target: { page: 'wallets', selectedWalletId: w.id },
          label: 'فتح كشف المحفظة',
        },
      });
    }
  }

  const numBalances = computeWalletNumberNetBalances({ incoming, outgoing, wallets });
  for (const nb of numBalances) {
    const rem = canViewProfitTotals
      ? nb.netRemainingPiasters
      : nb.totalIncomingPiasters - nb.totalOutgoingPiasters - nb.totalOutgoingBankFeesFromBalancePiasters;
    if (rem < 0) {
      findings.push({
        id: `bal-neg-num-${nb.key}`,
        severity: 'warning',
        category: 'balance_mismatch',
        title: `الرصيد الفعلي المتبقي سالب للرقم ${nb.walletNumberDisplay}`,
        analysis: `صافي المتبقي لهذا الرقم هو ${formatPiasters(rem)} (وارد ${formatPiasters(nb.totalIncomingPiasters)}، صادر ${formatPiasters(nb.totalOutgoingPiasters)}${canViewProfitTotals ? `، ربح ${formatPiasters(nb.totalProfitPiasters)}` : ''}).`,
        suggestion: 'تحقق من عمليات الصادر أو الوارد المسجلة على هذا الرقم أو من ربط التحويل بالرقم الصحيح.',
        refs: [nb.walletNumberDisplay],
        action: {
          kind: 'navigate',
          target: { page: 'limits', direction: 'send' },
          label: 'مراجعة الحدود والأرصدة',
        },
      });
    }
  }

  if (canViewProfitTotals && summary.overCollectedWarning) {
    findings.push({
      id: 'profit-over-collected',
      severity: 'critical',
      category: 'balance_mismatch',
      title: 'زيادة في تحصيل الأرباح عن الربح المستحق',
      analysis: `إجمالي الأرباح المحصلة (${formatPiasters(summary.totalProfitCollectedPiasters)}) يتجاوز صافي الأرباح المستحقة بمقدار ${formatPiasters(Math.abs(summary.uncollectedProfitPiasters))}.`,
      suggestion: 'افتح دفتر تحصيل الأرباح لمراجعة السندات المسجلة أو تعديل/حذف أي سند مكرر.',
      refs: collections.slice(0, 3).map((c) => c.collectionCode),
      action: {
        kind: 'navigate',
        target: { page: 'profits', tab: 'collections' },
        label: 'مراجعة دفتر التحصيل',
      },
    });
  }

  /* ==================== 4. PROFIT CALCULATION ANOMALIES ==================== */
  if (canViewProfitTotals) {
    for (const tx of incoming) {
      if (tx.status !== 'approved' || tx.entryKind === 'reversal' || tx.hasReversal) continue;
      if (tx.profitPiasters < 0) {
        findings.push({
          id: `profit-neg-${tx.id}`,
          severity: 'critical',
          category: 'profit_error',
          title: `ربح سالب غير منطقي في عملية الوارد ${tx.txCode}`,
          analysis: `الربح المسجل (${formatPiasters(tx.profitPiasters)}) أقل من صفر لمبلغ وارد ${formatPiasters(tx.amountPiasters)}.`,
          suggestion: 'راجع العملية في تفاصيل الوارد وصحّح قيمة الربح أو اعكسها وأعد إدخالها.',
          refs: [tx.txCode],
          action: {
            kind: 'navigate',
            target: { page: 'incoming', statusFilter: 'approved' },
            label: 'مراجعة الوارد',
          },
        });
      } else if (tx.profitPiasters > tx.amountPiasters) {
        findings.push({
          id: `profit-gt-amt-${tx.id}`,
          severity: 'critical',
          category: 'profit_error',
          title: `الربح أكبر من مبلغ الوارد في ${tx.txCode}`,
          analysis: `الربح (${formatPiasters(tx.profitPiasters)}) يتجاوز أصل المبلغ الوارد (${formatPiasters(tx.amountPiasters)}). غالباً خطأ في إدخال النسبة أو الفاصلة العشرية.`,
          suggestion: 'افتح تفاصيل الوارد وتأكد من قيمة الربح الثابت أو نسبة الربح.',
          refs: [tx.txCode],
          action: {
            kind: 'navigate',
            target: { page: 'incoming', statusFilter: 'approved' },
            label: 'مراجعة الوارد',
          },
        });
      } else if (tx.profitMethod === 'percentage' && tx.profitPercentThousandths !== null) {
        const expected = calculatePercentageProfit(tx.amountPiasters, tx.profitPercentThousandths).profitPiasters;
        if (Math.abs(tx.profitPiasters - expected) > 100) {
          findings.push({
            id: `profit-drift-${tx.id}`,
            severity: 'warning',
            category: 'profit_error',
            title: `فرق في حساب ربح النسبة للعملية ${tx.txCode}`,
            analysis: `الربح المحفوظ هو ${formatPiasters(tx.profitPiasters)} بينما المحسوب من النسبة على مبلغ ${formatPiasters(tx.amountPiasters)} هو ${formatPiasters(expected)} (فرق ${formatPiasters(Math.abs(tx.profitPiasters - expected))}).`,
            suggestion: 'راجع العملية وتأكد مما إذا كان قد تم تعديلها يدوياً أو هناك خلل في النسبة.',
            refs: [tx.txCode],
            action: {
              kind: 'navigate',
              target: { page: 'incoming', statusFilter: 'approved' },
              label: 'مراجعة الوارد',
            },
          });
        }
      }
    }
  }

  /* ==================== 5. SAVINGS INTEGRITY & SYNC ==================== */
  const reversalAutoKeys = new Set(
    savingsMovements
      .filter((m) => m.entryKind === 'reversal' && Boolean(m.autoKey))
      .map((m) => String(m.autoKey))
  );
  const hasReversalForIncMov = (m: SavingsMovement) =>
    reversalAutoKeys.has(`rev:${m.linkedIncomingTxId}:box:${m.boxId}:mov:${m.id}`);
  const hasReversalForOutMov = (outId: number, m: SavingsMovement) =>
    reversalAutoKeys.has(`rev_out:${outId}:box:${m.boxId}:mov:${m.id}`);
  const seenAutoKeys = new Map<string, SavingsMovement>();
  for (const m of savingsMovements) {
    // Missing box
    if (!boxById.has(m.boxId)) {
      findings.push({
        id: `sav-orphan-box-${m.id}`,
        severity: 'critical',
        category: 'savings_sync',
        title: `حركة توفير (${m.movementCode}) بدون صندوق موجود`,
        analysis: `الحركة بمبلغ ${formatPiasters(m.amountPiasters)} مرتبطة بصندوق توفير محذوف (رقم ${m.boxId}).`,
        suggestion: 'يُنصح بحذف هذه الحركة اليتيمة لضمان دقة إجمالي صناديق التوفير.',
        refs: [m.movementCode],
        action: {
          kind: 'delete_savings_movement',
          movementId: m.id,
          code: m.movementCode,
          label: 'حذف الحركة اليتيمة',
          confirmText: `سيتم حذف حركة التوفير ${m.movementCode} (${formatPiasters(m.amountPiasters)}) المرتبطة بصندوق غير موجود.`,
        },
      });
    }

    // Linked to reversed or missing incoming (legacy auto-savings)
    if (m.linkedIncomingTxId && m.type === 'deposit' && m.entryKind === 'auto_deposit') {
      const inc = incomingById.get(m.linkedIncomingTxId);
      if ((!inc || inc.hasReversal || inc.entryKind === 'reversal') && !hasReversalForIncMov(m)) {
        findings.push({
          id: `sav-orphan-inc-${m.id}`,
          severity: 'warning',
          category: 'savings_sync',
          title: `حركة توفير (${m.movementCode}) مرتبطة بوارد محذوف أو معكوس`,
          analysis: `هذه الحركة التلقائية (${formatPiasters(m.amountPiasters)}) تشير إلى عملية وارد ${!inc ? 'غير موجودة' : `معكوسة (${inc.txCode})`} ولا يوجد لها قيد عكسي في التوفير.`,
          suggestion: 'يمكن حذف حركة التوفير هذه حتى لا يُحتسب خصم توفير على عملية تم إلغاؤها/عكسها.',
          refs: [m.movementCode, inc?.txCode || `#${m.linkedIncomingTxId}`],
          action: {
            kind: 'delete_savings_movement',
            movementId: m.id,
            code: m.movementCode,
            label: 'حذف حركة التوفير',
            confirmText: `سيتم حذف حركة التوفير ${m.movementCode} (${formatPiasters(m.amountPiasters)}) المرتبطة بعملية وارد معكوسة أو غير موجودة.`,
          },
        });
      }

      // Duplicate auto deduction for the same box + incoming tx
      const autoKey = `inc:${m.boxId}::${m.linkedIncomingTxId}`;
      const prev = seenAutoKeys.get(autoKey);
      if (prev) {
        findings.push({
          id: `sav-dup-auto-${m.id}`,
          severity: 'critical',
          category: 'savings_sync',
          title: `تكرار خصم توفير تلقائي لنفس العملية (${m.movementCode})`,
          analysis: `تم تسجيل إيداعين تلقائيين (${prev.movementCode} و ${m.movementCode}) على نفس الصندوق ونفس عملية الوارد.`,
          suggestion: 'احذف الحركة المكررة لتصحيح رصيد صندوق التوفير والربح المستحق.',
          refs: [prev.movementCode, m.movementCode],
          action: {
            kind: 'delete_savings_movement',
            movementId: m.id,
            code: m.movementCode,
            label: `حذف ${m.movementCode}`,
            confirmText: `سيتم حذف إيداع التوفير المكرر ${m.movementCode} بمبلغ ${formatPiasters(m.amountPiasters)}.`,
          },
        });
      } else {
        seenAutoKeys.set(autoKey, m);
      }
    }

    // Linked to outgoing auto-savings (autoKey: out:<id>:box:<boxId>)
    if (m.type === 'deposit' && m.entryKind === 'auto_deposit' && m.autoKey?.startsWith('out:')) {
      const match = /^out:(\d+):box:(\d+)$/.exec(m.autoKey);
      if (match) {
        const outId = Number(match[1]);
        const outTx = outgoingById.get(outId);
        if ((!outTx || outTx.hasReversal || outTx.entryKind === 'reversal') && !hasReversalForOutMov(outId, m)) {
          findings.push({
            id: `sav-orphan-out-${m.id}`,
            severity: 'warning',
            category: 'savings_sync',
            title: `حركة توفير (${m.movementCode}) مرتبطة بصادر محذوف أو معكوس`,
            analysis: `هذه الحركة التلقائية (${formatPiasters(m.amountPiasters)}) تشير إلى عملية صادر ${!outTx ? 'غير موجودة' : `معكوسة (${outTx.txCode})`} ولا يوجد لها قيد عكسي في التوفير.`,
            suggestion: 'يمكن حذف حركة التوفير هذه حتى لا يُحتسب خصم توفير على عملية صادر معكوسة.',
            refs: [m.movementCode, outTx?.txCode || `#${outId}`],
            action: {
              kind: 'delete_savings_movement',
              movementId: m.id,
              code: m.movementCode,
              label: 'حذف حركة التوفير',
              confirmText: `سيتم حذف حركة التوفير ${m.movementCode} (${formatPiasters(m.amountPiasters)}) المرتبطة بعملية صادر معكوسة أو غير موجودة.`,
            },
          });
        }
        const dupKey = `out:${m.boxId}::${outId}`;
        const prevOut = seenAutoKeys.get(dupKey);
        if (prevOut) {
          findings.push({
            id: `sav-dup-auto-out-${m.id}`,
            severity: 'critical',
            category: 'savings_sync',
            title: `تكرار خصم توفير تلقائي لنفس الصادر (${m.movementCode})`,
            analysis: `تم تسجيل إيداعين تلقائيين (${prevOut.movementCode} و ${m.movementCode}) على نفس الصندوق ونفس عملية الصادر.`,
            suggestion: 'احذف الحركة المكررة لتصحيح رصيد صندوق التوفير والربح المستحق.',
            refs: [prevOut.movementCode, m.movementCode],
            action: {
              kind: 'delete_savings_movement',
              movementId: m.id,
              code: m.movementCode,
              label: `حذف ${m.movementCode}`,
              confirmText: `سيتم حذف إيداع التوفير المكرر ${m.movementCode} بمبلغ ${formatPiasters(m.amountPiasters)}.`,
            },
          });
        } else {
          seenAutoKeys.set(dupKey, m);
        }
      }
    }
  }

  // Check if any active scheduled savings box hasn't synced recently
  const hasActiveScheduledBox = savingsBoxes.some((b) => {
    const mode = b.autoMode || (b.autoPercentThousandths > 0 ? 'percent' : 'none');
    const enabled = mode !== 'none' && (b.autoEnabled !== undefined ? b.autoEnabled : true);
    return b.isActive && enabled && (b.autoSchedule === 'daily' || b.autoSchedule === 'weekly');
  });
  if (hasActiveScheduledBox) {
    findings.push({
      id: `sav-sync-check-${todayCairo}`,
      severity: 'info',
      category: 'savings_sync',
      title: 'تأكيد مزامنة الاستقطاع الدوري لصناديق التوفير',
      analysis: 'لديك صندوق توفير نشط مضبوط على جدول يومي أو أسبوعي. تشغيل المزامنة يضمن تسجيل أي استقطاعات مستحقة لليوم/الأسبوع.',
      suggestion: 'اضغط «مزامنة التوفير الآن» للتحقق وتطبيق أي حركات مستحقة تلقائياً.',
      refs: ['صناديق التوفير'],
      action: { kind: 'sync_savings', label: 'مزامنة التوفير الآن' },
    });
  }

  /* ==================== 6. LIMIT BREACHES ==================== */
  for (const dir of ['send', 'receive'] as const) {
    const report = computeDirectionLimitReport({
      direction: dir,
      incoming,
      outgoing,
      wallets,
      targetDateCairo: todayCairo,
    });
    for (const wl of report.wallets) {
      if (wl.status === 'exceeded') {
        const maxPct = Math.max(wl.dailyPercent ?? 0, wl.monthlyPercent ?? 0);
        findings.push({
          id: `limit-exceeded-${dir}-${wl.key}`,
          severity: 'warning',
          category: 'limit_breach',
          title: `تجاوز حد ${dir === 'send' ? 'الإرسال' : 'الاستقبال'} للرقم ${wl.walletNumberDisplay}`,
          analysis: `الاستخدام وصل إلى ${maxPct}% (${CHANNEL_LIMIT_RULES[wl.channel].shortLabel}). ${wl.dailyRemainingPiasters !== null && wl.dailyRemainingPiasters < 0 ? `تجاوز يومي: ${formatPiasters(Math.abs(wl.dailyRemainingPiasters))}. ` : ''}${wl.monthlyRemainingPiasters !== null && wl.monthlyRemainingPiasters < 0 ? `تجاوز شهري: ${formatPiasters(Math.abs(wl.monthlyRemainingPiasters))}.` : ''}`,
          suggestion: 'راجع قسم الحدود واستخدم رقماً بديلاً أقل استخداماً على نفس القناة.',
          refs: [wl.walletNumberDisplay],
          action: {
            kind: 'navigate',
            target: { page: 'limits', direction: dir },
            label: 'فتح قسم الحدود',
          },
        });
      }
    }
  }

  /* ==================== 7. INTERNAL TRANSFER / ROLLOVER (XFER-*) INTEGRITY ==================== */
  const currentYear = Number(todayCairo.slice(0, 4)) || 2027;
  const xferMap = new Map<string, { outs: OutgoingTransaction[]; ins: IncomingTransaction[] }>();
  const touchXfer = (ref: string) => {
    let e = xferMap.get(ref);
    if (!e) {
      e = { outs: [], ins: [] };
      xferMap.set(ref, e);
    }
    return e;
  };
  for (const tx of outgoing) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (key) touchXfer(key).outs.push(tx);
  }
  for (const tx of incoming) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (key) touchXfer(key).ins.push(tx);
  }

  const completeActivePairs: {
    refCode: string;
    date: string;
    amountPiasters: number;
    fromWalletId: number;
    toWalletId: number;
    fromWalletName: string;
    toWalletName: string;
  }[] = [];

  for (const [refCode, { outs, ins }] of xferMap.entries()) {
    if (outs.length > 1 || ins.length > 1) {
      const refs = [...outs.map((o) => o.txCode), ...ins.map((i) => i.txCode)];
      findings.push({
        id: `xfer-dup-leg-${refCode}`,
        severity: 'critical',
        category: 'duplicate',
        title: `تكرار طرف داخل تحويل الترحيل (${refCode})`,
        analysis: `وُجد ${outs.length} قيد صادر و${ins.length} قيد وارد لنفس المرجع ${refCode}. هذا يسبب تضخماً أو نقصاً غير حقيقي في أرصدة الخزن.`,
        suggestion: 'افتح سجل المحافظ والتحويلات الداخلية وراجع القيود المرتبطة بهذا المرجع لعكس أي قيد مكرر.',
        refs: [refCode, ...refs],
        action: {
          kind: 'navigate',
          target: { page: 'wallets' },
          label: 'مراجعة المحافظ والتحويلات',
        },
      });
      continue;
    }

    const outTx = outs[0] ?? null;
    const inTx = ins[0] ?? null;
    if (!outTx || !inTx) {
      const onlyTx = outTx ?? inTx!;
      const missingSide = outTx ? 'الوارد (الخزنة المستلمة)' : 'الصادر (الخزنة المصدر)';
      findings.push({
        id: `xfer-orphan-${refCode}`,
        severity: 'critical',
        category: 'balance_mismatch',
        title: `تحويل ترحيل / داخلي غير مكتمل (${refCode})`,
        analysis: `تم تسجيل ${outTx ? 'الطرف الصادر' : 'الطرف الوارد'} فقط (${onlyTx.txCode}) بمبلغ ${formatPiasters(onlyTx.amountPiasters)} بتاريخ ${onlyTx.txDateCairo}، لكن طرف ${missingSide} مفقود.`,
        suggestion: 'تحقق من سبب غياب الطرف المقابل وقم بعكس القيد غير المكتمل أو استكماله حتى تتطابق أرصدة الخزائن.',
        refs: [refCode, onlyTx.txCode],
        action: {
          kind: 'navigate',
          target: { page: 'wallets', selectedWalletId: onlyTx.walletId },
          label: 'فتح كشف الخزنة',
        },
      });
      continue;
    }

    if (outTx.amountPiasters !== inTx.amountPiasters) {
      findings.push({
        id: `xfer-amt-mismatch-${refCode}`,
        severity: 'critical',
        category: 'balance_mismatch',
        title: `اختلاف مبلغ طرفي التحويل الداخلي (${refCode})`,
        analysis: `الطرف الصادر (${outTx.txCode}) بمبلغ ${formatPiasters(outTx.amountPiasters)} بينما الطرف الوارد (${inTx.txCode}) بمبلغ ${formatPiasters(inTx.amountPiasters)}.`,
        suggestion: 'يجب أن يتطابق مبلغ الطرفين تماماً (عمولة البنك تُسجل في حقل العمولة فقط). راجع القيدين وعالج الفرق.',
        refs: [refCode, outTx.txCode, inTx.txCode],
        action: {
          kind: 'navigate',
          target: { page: 'wallets', selectedWalletId: inTx.walletId },
          label: 'مراجعة التحويل',
        },
      });
    }

    if (Boolean(outTx.hasReversal) !== Boolean(inTx.hasReversal)) {
      const reversedSide = outTx.hasReversal ? outTx.txCode : inTx.txCode;
      const activeSide = outTx.hasReversal ? inTx.txCode : outTx.txCode;
      findings.push({
        id: `xfer-half-rev-${refCode}`,
        severity: 'critical',
        category: 'balance_mismatch',
        title: `عكس جزئي غير مكتمل للتحويل الداخلي (${refCode})`,
        analysis: `تم عكس الطرف (${reversedSide}) فقط بينما الطرف الآخر (${activeSide}) ما زال فعالاً، مما يخلّ بتطابق الأرصدة بين الخزنتين.`,
        suggestion: 'اعكس الطرف المتبقي حتى يُلغى التحويل بالكامل وتعود الأرصدة متوازنة.',
        refs: [refCode, reversedSide, activeSide],
        action: {
          kind: 'navigate',
          target: { page: 'wallets' },
          label: 'فتح المحافظ للمراجعة',
        },
      });
    }

    if (!inTx.hasReversal && (Number(inTx.profitPiasters || 0) !== 0 || Number(inTx.bankFeePiasters || 0) !== 0)) {
      findings.push({
        id: `xfer-fee-profit-${refCode}`,
        severity: 'critical',
        category: 'profit_error',
        title: `خصم ربح أو عمولة بالخطأ على وارد الترحيل (${inTx.txCode})`,
        analysis: `الطرف الوارد من التحويل الداخلي (${refCode}) يحتوي على ربح ${formatPiasters(Number(inTx.profitPiasters || 0))} أو عمولة ${formatPiasters(Number(inTx.bankFeePiasters || 0))}، بينما الترحيل يجب أن يكون بصفر عمولات وصفر ربح.`,
        suggestion: 'راجع هذا القيد أو اعكس التحويل وأعد تنفيذه عبر «تحويل بين الحسابات» حتى لا يُحتسب خصم مزدوج.',
        refs: [refCode, inTx.txCode],
        action: {
          kind: 'navigate',
          target: { page: 'incoming', statusFilter: 'approved' },
          label: 'مراجعة الوارد',
        },
      });
    }

    if (!outTx.hasReversal && !inTx.hasReversal && outTx.amountPiasters === inTx.amountPiasters) {
      completeActivePairs.push({
        refCode,
        date: (outTx.txDateCairo || inTx.txDateCairo || '').slice(0, 10),
        amountPiasters: outTx.amountPiasters,
        fromWalletId: outTx.walletId,
        toWalletId: inTx.walletId,
        fromWalletName: walletsById.get(outTx.walletId)?.name || outTx.walletName || '—',
        toWalletName: walletsById.get(inTx.walletId)?.name || inTx.walletName || '—',
      });
    }
  }

  // Flag potential duplicate XFER pairs (same day + same amount + same source & destination wallets)
  for (let i = 0; i < completeActivePairs.length; i++) {
    const a = completeActivePairs[i];
    for (let j = i + 1; j < completeActivePairs.length; j++) {
      const b = completeActivePairs[j];
      if (
        a.date &&
        a.date === b.date &&
        a.amountPiasters === b.amountPiasters &&
        a.fromWalletId === b.fromWalletId &&
        a.toWalletId === b.toWalletId
      ) {
        findings.push({
          id: `xfer-dup-pair-${a.refCode}-${b.refCode}`,
          severity: 'warning',
          category: 'duplicate',
          title: `احتمال تكرار تحويل ترحيل: ${b.refCode} يشبه ${a.refCode}`,
          analysis: `تحويلان داخليان بتاريخ ${a.date} بنفس المبلغ (${formatPiasters(a.amountPiasters)}) من «${a.fromWalletName}» إلى «${a.toWalletName}».`,
          suggestion: 'راجع سجل التحويلات الداخلية في صفحة المحافظ؛ إذا كان أحدهما مكرراً بالخطأ يمكنك عكسه مباشرة من هناك.',
          refs: [a.refCode, b.refCode],
          action: {
            kind: 'navigate',
            target: { page: 'wallets' },
            label: 'فتح سجل التحويلات',
          },
        });
      }
    }
  }

  // Check active previous-year vaults (e.g. 2026) that still hold un-rolled net available balance
  if (canViewProfitTotals) {
    for (const w of wallets) {
      if (!w.isActive) continue;
      const yearMatch = /\b(20\d{2})\b/.exec(w.name || '');
      if (!yearMatch) continue;
      const wYear = Number(yearMatch[1]);
      if (wYear >= currentYear) continue;
      if (w.netBalanceAfterProfitPiasters > 0) {
        findings.push({
          id: `rollover-residual-${w.id}`,
          severity: 'warning',
          category: 'balance_mismatch',
          title: `رصيد متبقٍ غير مرحَّل في «${w.name}»`,
          analysis: `لا يزال هناك رصيد متاح بعد الخصومات قدره ${formatPiasters(w.netBalanceAfterProfitPiasters)} في خزنة عام ${wYear}.`,
          suggestion: `إذا كنت قد أنهيت الترحيل لعام ${currentYear}، نفّذ تحويلاً داخلياً من «${w.name}» إلى خزنة ${currentYear} دون أي عمولات جديدة.`,
          refs: [w.name, String(wYear)],
          action: {
            kind: 'navigate',
            target: { page: 'wallets', selectedWalletId: w.id },
            label: 'فتح كشف الخزنة',
          },
        });
      }
    }
  }

  /* ==================== 8. PENDING ITEMS (PREVIOUS YEAR PRIORITY & STALE >24h) ==================== */
  const getTxYear = (dateStr?: string | null) => {
    const m = /^(\d{4})-/.exec((dateStr || '').trim());
    return m ? Number(m[1]) : 0;
  };

  for (const tx of incoming) {
    if (tx.status !== 'pending') continue;
    const txYear = getTxYear(tx.txDateCairo || tx.createdAtCairo);
    if (txYear > 0 && txYear < currentYear) {
      findings.push({
        id: `pending-prev-year-in-${tx.id}`,
        severity: 'warning',
        category: 'pending_stale',
        title: `عملية وارد معلقة من عام ${txYear} (${tx.txCode})`,
        analysis: `بمبلغ ${formatPiasters(tx.amountPiasters)} بتاريخ ${tx.txDateCairo} — لم تُعتمد بعد. عند اعتمادها الآن ستدخل خزنة وإحصائيات عام ${currentYear} مع خصم العمولة بشكل طبيعي.`,
        suggestion: `راجع العملية في «الوارد ← في الانتظار» واعتمدها إن كانت مؤكدة لتسويتها ضمن ${currentYear}.`,
        refs: [tx.txCode, String(txYear)],
        action: { kind: 'approve_incoming', txId: tx.id, txCode: tx.txCode, label: 'اعتماد الآن' },
      });
      continue;
    }
    const txMs = parseCairoToMs(tx.createdAtCairo || tx.txDateCairo);
    if (txMs !== null && nowMs - txMs > 24 * 60 * 60 * 1000) {
      findings.push({
        id: `pending-in-${tx.id}`,
        severity: 'info',
        category: 'pending_stale',
        title: `عملية وارد معلقة منذ أكثر من 24 ساعة (${tx.txCode})`,
        analysis: `بمبلغ ${formatPiasters(tx.amountPiasters)} بتاريخ ${tx.txDateCairo} — لم تُعتمد بعد فلا تدخل في الأرصدة أو الحدود.`,
        suggestion: 'اعتمد العملية إذا كانت مؤكدة، أو اتركها معلقة لحين التحقق.',
        refs: [tx.txCode],
        action: { kind: 'approve_incoming', txId: tx.id, txCode: tx.txCode, label: 'اعتماد الآن' },
      });
    }
  }

  for (const tx of outgoing) {
    if (tx.status !== 'pending') continue;
    const txYear = getTxYear(tx.txDateCairo || tx.createdAtCairo);
    if (txYear > 0 && txYear < currentYear) {
      findings.push({
        id: `pending-prev-year-out-${tx.id}`,
        severity: 'warning',
        category: 'pending_stale',
        title: `عملية صادر معلقة من عام ${txYear} (${tx.txCode})`,
        analysis: `بمبلغ ${formatPiasters(tx.amountPiasters)} للمستلم ${tx.recipientName} بتاريخ ${tx.txDateCairo} — ما زالت معلّقة من العام السابق ولم تؤثر على الأرصدة بعد.`,
        suggestion: 'اعتمد التحويل إذا تم تنفيذه فعلياً، أو راجعه في «الصادر ← في الانتظار».',
        refs: [tx.txCode, String(txYear)],
        action: { kind: 'approve_outgoing', txId: tx.id, txCode: tx.txCode, label: 'اعتماد الآن' },
      });
      continue;
    }
    const txMs = parseCairoToMs(tx.createdAtCairo || tx.txDateCairo);
    if (txMs !== null && nowMs - txMs > 24 * 60 * 60 * 1000) {
      findings.push({
        id: `pending-out-${tx.id}`,
        severity: 'info',
        category: 'pending_stale',
        title: `عملية صادر معلقة منذ أكثر من 24 ساعة (${tx.txCode})`,
        analysis: `بمبلغ ${formatPiasters(tx.amountPiasters)} للمستلم ${tx.recipientName} بتاريخ ${tx.txDateCairo} — لم تُعتمد بعد.`,
        suggestion: 'اعتمد التحويل إذا تم تنفيذه فعلياً، أو راجعه في قسم الصادر.',
        refs: [tx.txCode],
        action: { kind: 'approve_outgoing', txId: tx.id, txCode: tx.txCode, label: 'اعتماد الآن' },
      });
    }
  }

  for (const adj of adjustments) {
    if (adj.status !== 'pending') continue;
    const adjMs = parseCairoToMs(adj.createdAtCairo);
    if (adjMs !== null && nowMs - adjMs > 24 * 60 * 60 * 1000) {
      findings.push({
        id: `pending-adj-${adj.id}`,
        severity: 'info',
        category: 'pending_stale',
        title: `تسوية مطابقة معلقة (${adj.adjustmentCode})`,
        analysis: `تسوية للمحفظة «${adj.walletName}» بمقدار ${formatPiasters(adj.adjustmentPiasters)} بتاريخ ${adj.createdAtCairo}.`,
        suggestion: 'راجع سبب التسوية في قسم المطابقة ثم اعتمدها إذا كانت صحيحة.',
        refs: [adj.adjustmentCode],
        action: { kind: 'approve_adjustment', adjId: adj.id, code: adj.adjustmentCode, label: 'اعتماد التسوية' },
      });
    }
  }

  /* ==================== 9. DENIED AUDIT ATTEMPTS ==================== */
  const recentDenied = auditLogs.filter((l) => l.outcome === 'denied');
  if (recentDenied.length >= 3) {
    findings.push({
      id: `audit-denied-${recentDenied.length}-${recentDenied[0]?.id ?? 0}`,
      severity: 'info',
      category: 'audit_denied',
      title: `رُصدت ${recentDenied.length} محاولات مرفوضة في سجل التدقيق`,
      analysis: `آخر محاولة مرفوضة: المستخدم «${recentDenied[0].username}» للعملية «${recentDenied[0].actionType}» بتاريخ ${recentDenied[0].createdAtCairo}.`,
      suggestion: 'راجع صلاحيات المشرفين أو أسباب الرفض في جدول سجل التدقيق أدناه.',
      refs: recentDenied.slice(0, 3).map((d) => d.username),
    });
  }

  // Sort: critical first, then warning, then info
  const sevRank: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  return findings;
}
