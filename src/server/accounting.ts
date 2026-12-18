import crypto from 'crypto';
import Database from 'better-sqlite3';
import { calculatePercentageProfit, getCairoNow } from '../shared/money.ts';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '../shared/permissions.ts';
import type {
  AccountScope,
  AppSettings,
  AuditLogEntry,
  AuthUser,
  DashboardSummary,
  IncomingTransaction,
  OutgoingTransaction,
  ProfitCollection,
  ProfitMethod,
  RecipientRecord,
  ReconciliationAdjustment,
  TransferChannel,
  WalletRecord,
  WalletType,
} from '../shared/types.ts';
import { db } from './db.ts';

export class AccountingError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getSettings(): AppSettings {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    defaultProfitPercentThousandths: Number(map.get('default_profit_percent_thousandths') ?? '2500'),
    dualApprovalEnabled: map.get('dual_approval_enabled') === '1',
    roundingRuleDoc: 'التقريب القياسي لأقرب جنيه مصري (نصف الجنيه 0.50 فأكثر يُقرّب للأعلى على مستوى كل عملية وارد مستقلة)',
  };
}

export function userHasPermission(user: AuthUser, perm: PermissionKey): boolean {
  if (user.isSuperAdmin) return true;
  return user.permissions.includes(perm);
}

export function mapUserRow(row: any): AuthUser {
  let perms: PermissionKey[] = [];
  if (row.is_super_admin) {
    perms = [...ALL_PERMISSION_KEYS];
  } else {
    try {
      const parsed = JSON.parse(row.permissions_json || '[]');
      if (Array.isArray(parsed)) {
        perms = parsed.filter((p): p is PermissionKey => ALL_PERMISSION_KEYS.includes(p));
      }
    } catch {
      perms = [];
    }
  }
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    contactInfo: row.contact_info || '',
    isSuperAdmin: Boolean(row.is_super_admin),
    isActive: Boolean(row.is_active),
    mustChangePassword: Boolean(row.must_change_password),
    accountScope: (row.account_scope === 'isolated_branch' ? 'isolated_branch' : 'shared_main') as AccountScope,
    workspaceId: Number(row.workspace_id || 1),
    permissions: perms,
    lastLoginCairo: row.last_login_cairo || null,
    createdAtCairo: row.created_at_cairo,
  };
}

export function writeAuditLog(params: {
  workspaceId?: number;
  userId: number | null;
  username: string;
  actionType: string;
  targetType: string;
  targetRef: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  clientInfo?: string;
  outcome?: 'success' | 'denied';
}): void {
  const nowCairo = getCairoNow().cairoDisplay;
  db.prepare(`
    INSERT INTO audit_logs (
      workspace_id, user_id, username, action_type, target_type, target_ref,
      before_json, after_json, reason, client_info, outcome, created_at_cairo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.workspaceId ?? 1,
    params.userId,
    params.username,
    params.actionType,
    params.targetType,
    params.targetRef,
    params.before !== undefined ? JSON.stringify(params.before) : null,
    params.after !== undefined ? JSON.stringify(params.after) : null,
    params.reason ?? null,
    params.clientInfo ?? '',
    params.outcome ?? 'success',
    nowCairo
  );
}

function getWalletBookBalanceRaw(walletId: number, workspaceId: number): number {
  const wallet = db
    .prepare(`SELECT opening_balance_piasters, workspace_id FROM wallets WHERE id = ? AND workspace_id = ?`)
    .get(walletId, workspaceId) as { opening_balance_piasters: number; workspace_id: number } | undefined;
  if (!wallet) throw new AccountingError('المحفظة أو الحساب غير موجود في نطاق هذا الحساب', 404);

  const inc = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM incoming_transactions WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
      )
      .get(walletId, workspaceId) as { s: number }
  ).s;
  const out = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM outgoing_transactions WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
      )
      .get(walletId, workspaceId) as { s: number }
  ).s;
  const adj = (
    db
      .prepare(
        `SELECT COALESCE(SUM(adjustment_piasters), 0) AS s FROM reconciliation_adjustments WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
      )
      .get(walletId, workspaceId) as { s: number }
  ).s;

  return wallet.opening_balance_piasters + inc - out + adj;
}

export function getTotalIncomingApprovedRaw(workspaceId: number): number {
  return (
    db
      .prepare(`SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved'`)
      .get(workspaceId) as { s: number }
  ).s;
}

export function getTotalOutgoingApprovedRaw(workspaceId: number): number {
  return (
    db
      .prepare(`SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM outgoing_transactions WHERE workspace_id = ? AND status = 'approved'`)
      .get(workspaceId) as { s: number }
  ).s;
}

export function getTotalProfitDueRaw(workspaceId: number): number {
  return (
    db
      .prepare(`SELECT COALESCE(SUM(profit_piasters), 0) AS s FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved'`)
      .get(workspaceId) as { s: number }
  ).s;
}

export function getTotalBookBalanceRaw(workspaceId: number): number {
  const openSum = (
    db.prepare(`SELECT COALESCE(SUM(opening_balance_piasters), 0) AS s FROM wallets WHERE workspace_id = ?`).get(workspaceId) as { s: number }
  ).s;
  const incSum = getTotalIncomingApprovedRaw(workspaceId);
  const outSum = getTotalOutgoingApprovedRaw(workspaceId);
  const adjSum = (
    db
      .prepare(`SELECT COALESCE(SUM(adjustment_piasters), 0) AS s FROM reconciliation_adjustments WHERE workspace_id = ? AND status = 'approved'`)
      .get(workspaceId) as { s: number }
  ).s;
  return openSum + incSum - outSum + adjSum;
}

export function getDashboardSummary(workspaceId: number): DashboardSummary {
  const { cairoDate } = getCairoNow();
  const monthPrefix = cairoDate.slice(0, 7);
  const yearPrefix = cairoDate.slice(0, 4);

  const openSum = (
    db.prepare(`SELECT COALESCE(SUM(opening_balance_piasters), 0) AS s FROM wallets WHERE workspace_id = ?`).get(workspaceId) as { s: number }
  ).s;
  const incSum = getTotalIncomingApprovedRaw(workspaceId);
  const outSum = getTotalOutgoingApprovedRaw(workspaceId);
  const adjSum = (
    db
      .prepare(`SELECT COALESCE(SUM(adjustment_piasters), 0) AS s FROM reconciliation_adjustments WHERE workspace_id = ? AND status = 'approved'`)
      .get(workspaceId) as { s: number }
  ).s;
  const availableBookBalancePiasters = openSum + incSum - outSum + adjSum;

  const totalProfitDuePiasters = getTotalProfitDueRaw(workspaceId);
  const totalProfitCollectedPiasters = (
    db.prepare(`SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM profit_collections WHERE workspace_id = ?`).get(workspaceId) as { s: number }
  ).s;
  const uncollectedProfitPiasters = totalProfitDuePiasters - totalProfitCollectedPiasters;

  const incomingCount = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal'`)
      .get(workspaceId) as { c: number }
  ).c;
  const outgoingCount = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM outgoing_transactions WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal'`)
      .get(workspaceId) as { c: number }
  ).c;
  const pendingIncomingCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM incoming_transactions WHERE workspace_id = ? AND status = 'pending'`).get(workspaceId) as { c: number }
  ).c;
  const pendingOutgoingCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM outgoing_transactions WHERE workspace_id = ? AND status = 'pending'`).get(workspaceId) as { c: number }
  ).c;
  const pendingAdjustmentsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM reconciliation_adjustments WHERE workspace_id = ? AND status = 'pending'`).get(workspaceId) as { c: number }
  ).c;

  const todayProfitPiasters = (
    db
      .prepare(
        `SELECT COALESCE(SUM(profit_piasters), 0) AS s FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND substr(tx_date_cairo, 1, 10) = ?`
      )
      .get(workspaceId, cairoDate) as { s: number }
  ).s;
  const monthProfitPiasters = (
    db
      .prepare(
        `SELECT COALESCE(SUM(profit_piasters), 0) AS s FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND substr(tx_date_cairo, 1, 7) = ?`
      )
      .get(workspaceId, monthPrefix) as { s: number }
  ).s;
  const yearProfitPiasters = (
    db
      .prepare(
        `SELECT COALESCE(SUM(profit_piasters), 0) AS s FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND substr(tx_date_cairo, 1, 4) = ?`
      )
      .get(workspaceId, yearPrefix) as { s: number }
  ).s;

  const percentageCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal' AND has_reversal = 0 AND profit_method = 'percentage'`
      )
      .get(workspaceId) as { c: number }
  ).c;
  const fixedCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal' AND has_reversal = 0 AND profit_method = 'fixed'`
      )
      .get(workspaceId) as { c: number }
  ).c;
  const noneCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM incoming_transactions WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal' AND has_reversal = 0 AND profit_method = 'none'`
      )
      .get(workspaceId) as { c: number }
  ).c;

  return {
    totalOpeningBalancePiasters: openSum,
    totalIncomingPiasters: incSum,
    totalOutgoingPiasters: outSum,
    totalAdjustmentsPiasters: adjSum,
    availableBookBalancePiasters,
    netAvailableAfterProfitPiasters: availableBookBalancePiasters - totalProfitDuePiasters,
    grossProfitDuePiasters: totalProfitDuePiasters,
    totalProfitDuePiasters,
    totalIncomingBankFeesPiasters: 0,
    totalOutgoingBankFeesPiasters: 0,
    totalOutgoingBankFeesFromBalancePiasters: 0,
    totalOutgoingBankFeesFromProfitPiasters: 0,
    totalBankFeesPiasters: 0,
    netProfitAfterBankFeesPiasters: totalProfitDuePiasters,
    totalProfitCollectedPiasters,
    uncollectedProfitPiasters,
    overCollectedWarning: uncollectedProfitPiasters < 0,
    incomingCount,
    outgoingCount,
    pendingIncomingCount,
    pendingOutgoingCount,
    pendingAdjustmentsCount,
    profitStats: {
      todayProfitPiasters,
      monthProfitPiasters,
      yearProfitPiasters,
      percentageCount,
      fixedCount,
      noneCount,
    },
  };
}

export function listWallets(workspaceId: number): WalletRecord[] {
  const rows = db.prepare(`SELECT * FROM wallets WHERE workspace_id = ? ORDER BY id ASC`).all(workspaceId) as any[];
  return rows.map((w) => {
    const totalIncomingPiasters = (
      db
        .prepare(
          `SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM incoming_transactions WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
        )
        .get(w.id, workspaceId) as { s: number }
    ).s;
    const totalOutgoingPiasters = (
      db
        .prepare(
          `SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM outgoing_transactions WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
        )
        .get(w.id, workspaceId) as { s: number }
    ).s;
    const totalAdjustmentsPiasters = (
      db
        .prepare(
          `SELECT COALESCE(SUM(adjustment_piasters), 0) AS s FROM reconciliation_adjustments WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
        )
        .get(w.id, workspaceId) as { s: number }
    ).s;
    const totalProfitDuePiasters = (
      db
        .prepare(
          `SELECT COALESCE(SUM(profit_piasters), 0) AS s FROM incoming_transactions WHERE wallet_id = ? AND workspace_id = ? AND status = 'approved'`
        )
        .get(w.id, workspaceId) as { s: number }
    ).s;
    const collectedProfitPiasters = (
      db
        .prepare(`SELECT COALESCE(SUM(amount_piasters), 0) AS s FROM profit_collections WHERE wallet_id = ? AND workspace_id = ?`)
        .get(w.id, workspaceId) as { s: number }
    ).s;
    const bookBalancePiasters = w.opening_balance_piasters + totalIncomingPiasters - totalOutgoingPiasters + totalAdjustmentsPiasters;

    return {
      id: w.id,
      workspaceId: w.workspace_id,
      name: w.name,
      walletType: w.wallet_type as WalletType,
      bankOrNetwork: w.bank_or_network || '',
      ownerName: w.owner_name,
      accountIdentifier: w.account_identifier,
      openingBalancePiasters: w.opening_balance_piasters,
      totalIncomingPiasters,
      totalOutgoingPiasters,
      totalOutgoingBankFeesPiasters: 0,
      totalOutgoingBankFeesFromBalancePiasters: 0,
      totalOutgoingBankFeesFromProfitPiasters: 0,
      totalAdjustmentsPiasters,
      bookBalancePiasters,
      grossProfitDuePiasters: totalProfitDuePiasters,
      totalProfitDuePiasters,
      netBalanceAfterProfitPiasters: bookBalancePiasters - totalProfitDuePiasters,
      collectedProfitPiasters,
      isActive: Boolean(w.is_active),
      createdAtCairo: w.created_at_cairo,
    };
  });
}

function mapIncomingRow(row: any): IncomingTransaction {
  return {
    id: row.id,
    txCode: row.tx_code,
    entryKind: row.entry_kind,
    reversedTxId: row.reversed_tx_id,
    reversalReason: row.reversal_reason,
    amountPiasters: row.amount_piasters,
    txDateCairo: row.tx_date_cairo,
    channel: row.channel,
    senderName: row.sender_name,
    senderPhone: row.sender_phone,
    walletId: row.wallet_id,
    walletName: row.wallet_name,
    referenceNumber: row.reference_number,
    attachmentData: row.attachment_data,
    notes: row.notes,
    profitMethod: row.profit_method,
    profitPercentThousandths: row.profit_percent_thousandths,
    profitFixedPiasters: row.profit_fixed_piasters,
    rawProfitDisplay: row.raw_profit_display,
    profitFormulaText: row.profit_formula_text,
    profitPiasters: row.profit_piasters,
    bankFeePiasters: Number(row.bank_fee_piasters || 0),
    noProfitReason: row.no_profit_reason,
    status: row.status,
    walletBalanceBeforePiasters: row.wallet_balance_before_piasters,
    walletBalanceAfterPiasters: row.wallet_balance_after_piasters,
    cumulativeIncomingBeforePiasters: row.cumulative_incoming_before_piasters,
    cumulativeIncomingAfterPiasters: row.cumulative_incoming_after_piasters,
    cumulativeProfitBeforePiasters: row.cumulative_profit_before_piasters,
    cumulativeProfitAfterPiasters: row.cumulative_profit_after_piasters,
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    createdAtCairo: row.created_at_cairo,
    approvedByUserId: row.approved_by_user_id,
    approvedByUsername: row.approved_by_username,
    approvedAtCairo: row.approved_at_cairo,
    hasReversal: Boolean(row.has_reversal),
  };
}

function mapOutgoingRow(row: any): OutgoingTransaction {
  return {
    id: row.id,
    txCode: row.tx_code,
    entryKind: row.entry_kind,
    reversedTxId: row.reversed_tx_id,
    reversalReason: row.reversal_reason,
    amountPiasters: row.amount_piasters,
    bankFeePiasters: Number(row.bank_fee_piasters || 0),
    bankFeeSource: row.bank_fee_source === 'profit' ? 'profit' : 'balance',
    txDateCairo: row.tx_date_cairo,
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    channel: row.channel,
    walletId: row.wallet_id,
    walletName: row.wallet_name,
    referenceNumber: row.reference_number,
    attachmentData: row.attachment_data,
    notes: row.notes,
    status: row.status,
    walletBalanceBeforePiasters: row.wallet_balance_before_piasters,
    walletBalanceAfterPiasters: row.wallet_balance_after_piasters,
    totalBalanceBeforePiasters: row.total_balance_before_piasters,
    totalBalanceAfterPiasters: row.total_balance_after_piasters,
    cumulativeIncomingAtTxPiasters: row.cumulative_incoming_at_tx_piasters,
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    createdAtCairo: row.created_at_cairo,
    approvedByUserId: row.approved_by_user_id,
    approvedByUsername: row.approved_by_username,
    approvedAtCairo: row.approved_at_cairo,
    hasReversal: Boolean(row.has_reversal),
  };
}

export function listIncomingTransactions(workspaceId: number): IncomingTransaction[] {
  const rows = db
    .prepare(`
      SELECT t.*, w.name AS wallet_name
      FROM incoming_transactions t
      JOIN wallets w ON w.id = t.wallet_id
      WHERE t.workspace_id = ?
      ORDER BY t.tx_date_cairo DESC, t.id DESC
    `)
    .all(workspaceId);
  return rows.map(mapIncomingRow);
}

export function listOutgoingTransactions(workspaceId: number): OutgoingTransaction[] {
  const rows = db
    .prepare(`
      SELECT t.*, w.name AS wallet_name
      FROM outgoing_transactions t
      JOIN wallets w ON w.id = t.wallet_id
      WHERE t.workspace_id = ?
      ORDER BY t.tx_date_cairo DESC, t.id DESC
    `)
    .all(workspaceId);
  return rows.map(mapOutgoingRow);
}

export function listProfitCollections(workspaceId: number): ProfitCollection[] {
  const rows = db
    .prepare(`
      SELECT p.*, w.name AS wallet_name
      FROM profit_collections p
      JOIN wallets w ON w.id = p.wallet_id
      WHERE p.workspace_id = ?
      ORDER BY p.collected_at_cairo DESC, p.id DESC
    `)
    .all(workspaceId) as any[];
  return rows.map((r) => ({
    id: r.id,
    collectionCode: r.collection_code,
    amountPiasters: r.amount_piasters,
    walletId: r.wallet_id,
    walletName: r.wallet_name,
    collectionMethod: r.collection_method,
    referenceNumber: r.reference_number,
    notes: r.notes,
    collectedAtCairo: r.collected_at_cairo,
    createdByUserId: r.created_by_user_id,
    createdByUsername: r.created_by_username,
    createdAtCairo: r.created_at_cairo,
  }));
}

export function listAdjustments(workspaceId: number): ReconciliationAdjustment[] {
  const rows = db
    .prepare(`
      SELECT a.*, w.name AS wallet_name
      FROM reconciliation_adjustments a
      JOIN wallets w ON w.id = a.wallet_id
      WHERE a.workspace_id = ?
      ORDER BY a.id DESC
    `)
    .all(workspaceId) as any[];
  return rows.map((r) => ({
    id: r.id,
    adjustmentCode: r.adjustment_code,
    walletId: r.wallet_id,
    walletName: r.wallet_name,
    bookBalanceAtCheckPiasters: r.book_balance_at_check_piasters,
    actualBalancePiasters: r.actual_balance_piasters,
    differencePiasters: r.difference_piasters,
    adjustmentPiasters: r.adjustment_piasters,
    reason: r.reason,
    status: r.status,
    createdByUserId: r.created_by_user_id,
    createdByUsername: r.created_by_username,
    createdAtCairo: r.created_at_cairo,
    approvedByUserId: r.approved_by_user_id,
    approvedByUsername: r.approved_by_username,
    approvedAtCairo: r.approved_at_cairo,
  }));
}

export function listRecipients(workspaceId: number): RecipientRecord[] {
  const rows = db.prepare(`SELECT * FROM recipients WHERE workspace_id = ? ORDER BY id DESC`).all(workspaceId) as any[];
  return rows.map((r) => {
    const stats = db
      .prepare(`
        SELECT COALESCE(SUM(amount_piasters), 0) AS total, COUNT(*) AS cnt
        FROM outgoing_transactions
        WHERE workspace_id = ? AND status = 'approved' AND entry_kind = 'normal' AND (recipient_name = ? OR (recipient_phone != '' AND recipient_phone = ?))
      `)
      .get(workspaceId, r.name, r.phone) as { total: number; cnt: number };
    return {
      id: r.id,
      name: r.name,
      phone: r.phone,
      preferredChannel: r.preferred_channel,
      notes: r.notes,
      totalSentPiasters: stats.total,
      transferCount: stats.cnt,
      createdAtCairo: r.created_at_cairo,
    };
  });
}

export function listAuditLogs(workspaceId: number, limit = 300): AuditLogEntry[] {
  const rows = db.prepare(`SELECT * FROM audit_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT ?`).all(workspaceId, limit) as any[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    actionType: r.action_type,
    targetType: r.target_type,
    targetRef: r.target_ref,
    beforeJson: r.before_json,
    afterJson: r.after_json,
    reason: r.reason,
    clientInfo: r.client_info,
    outcome: r.outcome,
    createdAtCairo: r.created_at_cairo,
  }));
}

export function computeProfitDetails(params: {
  amountPiasters: number;
  profitMethod: ProfitMethod;
  profitPercentThousandths?: number | null;
  profitFixedPiasters?: number | null;
  noProfitReason?: string | null;
}): {
  profitMethod: ProfitMethod;
  profitPercentThousandths: number | null;
  profitFixedPiasters: number | null;
  rawProfitDisplay: string | null;
  profitFormulaText: string;
  profitPiasters: number;
  noProfitReason: string | null;
} {
  if (params.profitMethod === 'percentage') {
    const pct = params.profitPercentThousandths;
    if (pct === null || pct === undefined || !Number.isInteger(pct) || pct < 0 || pct > 100000) {
      throw new AccountingError('يرجى إدخال نسبة ربح صحيحة بين 0% و 100%');
    }
    const res = calculatePercentageProfit(params.amountPiasters, pct);
    return {
      profitMethod: 'percentage',
      profitPercentThousandths: pct,
      profitFixedPiasters: null,
      rawProfitDisplay: res.rawProfitEgpStr,
      profitFormulaText: res.formulaText,
      profitPiasters: res.profitPiasters,
      noProfitReason: null,
    };
  }
  if (params.profitMethod === 'fixed') {
    const fixed = params.profitFixedPiasters;
    if (fixed === null || fixed === undefined || !Number.isInteger(fixed) || fixed < 0) {
      throw new AccountingError('يرجى إدخال مبلغ ربح ثابت صحيح بالجنيه');
    }
    return {
      profitMethod: 'fixed',
      profitPercentThousandths: null,
      profitFixedPiasters: fixed,
      rawProfitDisplay: null,
      profitFormulaText: `مبلغ ربح ثابت محفوظ مباشرة: ${(fixed / 100).toLocaleString('en-US')} ج.م`,
      profitPiasters: fixed,
      noProfitReason: null,
    };
  }
  if (params.profitMethod === 'none') {
    const reason = (params.noProfitReason || '').trim();
    return {
      profitMethod: 'none',
      profitPercentThousandths: null,
      profitFixedPiasters: null,
      rawProfitDisplay: null,
      profitFormulaText: reason ? `بدون ربح (${reason})` : 'بدون ربح (0 ج.م)',
      profitPiasters: 0,
      noProfitReason: reason || null,
    };
  }
  throw new AccountingError('طريقة احتساب الربح غير صالحة');
}

export function validateAttachmentData(data: string | null | undefined): string | null {
  if (!data) return null;
  const trimmed = data.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2_800_000) {
    throw new AccountingError('حجم صورة الإيصال يتجاوز الحد المسموح (2 ميجابايت)');
  }
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    throw new AccountingError('صيغة المرفق غير مدعومة (يُسمح فقط بصور PNG / JPG / WebP)');
  }
  return trimmed;
}

export const createIncomingTx = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    input: {
      idempotencyKey?: string;
      amountPiasters: number;
      txDateCairo?: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      referenceNumber?: string;
      attachmentData?: string | null;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
      approveImmediately?: boolean;
    },
    clientInfo: string
  ): IncomingTransaction => {
    if (input.idempotencyKey) {
      const dup = db
        .prepare(
          `SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.idempotency_key = ? AND t.workspace_id = ?`
        )
        .get(input.idempotencyKey, workspaceId);
      if (dup) return mapIncomingRow(dup);
    }

    if (!Number.isInteger(input.amountPiasters) || input.amountPiasters <= 0) {
      throw new AccountingError('مبلغ الوارد يجب أن يكون أكبر من صفر');
    }

    const wallet = db.prepare(`SELECT * FROM wallets WHERE id = ? AND workspace_id = ?`).get(input.walletId, workspaceId) as any;
    if (!wallet || !wallet.is_active) {
      throw new AccountingError('المحفظة أو الحساب المستلم غير متاح');
    }

    const attachment = validateAttachmentData(input.attachmentData);
    if (attachment && !userHasPermission(actor, 'op.attachments.upload')) {
      throw new AccountingError('ليس لديك صلاحية رفع الإيصالات والمرفقات', 403);
    }

    const profitInfo = computeProfitDetails({
      amountPiasters: input.amountPiasters,
      profitMethod: input.profitMethod,
      profitPercentThousandths: input.profitPercentThousandths,
      profitFixedPiasters: input.profitFixedPiasters,
      noProfitReason: input.noProfitReason,
    });

    const settings = getSettings();
    const canApproveDirectly =
      Boolean(input.approveImmediately) &&
      userHasPermission(actor, 'op.incoming.approve') &&
      (!settings.dualApprovalEnabled || actor.isSuperAdmin);

    const nowCairo = getCairoNow().cairoDisplay;
    const txDateCairo = (input.txDateCairo || '').trim() || nowCairo;

    const nextSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM incoming_transactions`).get() as { m: number }).m || 0) + 1;
    const txCode = `IN-${String(nextSeq).padStart(6, '0')}`;

    let status: 'approved' | 'pending' = 'pending';
    let walletBefore: number | null = null;
    let walletAfter: number | null = null;
    let cumIncBefore: number | null = null;
    let cumIncAfter: number | null = null;
    let cumProfBefore: number | null = null;
    let cumProfAfter: number | null = null;
    let approvedById: number | null = null;
    let approvedByUsername: string | null = null;
    let approvedAtCairo: string | null = null;

    if (canApproveDirectly) {
      status = 'approved';
      walletBefore = getWalletBookBalanceRaw(input.walletId, workspaceId);
      walletAfter = walletBefore + input.amountPiasters;
      cumIncBefore = getTotalIncomingApprovedRaw(workspaceId);
      cumIncAfter = cumIncBefore + input.amountPiasters;
      cumProfBefore = getTotalProfitDueRaw(workspaceId);
      cumProfAfter = cumProfBefore + profitInfo.profitPiasters;
      approvedById = actor.id;
      approvedByUsername = actor.username;
      approvedAtCairo = nowCairo;
    }

    const info = db
      .prepare(`
        INSERT INTO incoming_transactions (
          workspace_id, tx_code, idempotency_key, entry_kind, amount_piasters, tx_date_cairo, channel,
          sender_name, sender_phone, wallet_id, reference_number, attachment_data, notes,
          profit_method, profit_percent_thousandths, profit_fixed_piasters,
          raw_profit_display, profit_formula_text, profit_piasters, no_profit_reason,
          status, wallet_balance_before_piasters, wallet_balance_after_piasters,
          cumulative_incoming_before_piasters, cumulative_incoming_after_piasters,
          cumulative_profit_before_piasters, cumulative_profit_after_piasters,
          created_by_user_id, created_by_username, created_at_cairo,
          approved_by_user_id, approved_by_username, approved_at_cairo
        ) VALUES (?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        txCode,
        input.idempotencyKey || crypto.randomUUID(),
        input.amountPiasters,
        txDateCairo,
        input.channel,
        (input.senderName || '').trim(),
        (input.senderPhone || '').trim(),
        input.walletId,
        (input.referenceNumber || '').trim(),
        attachment,
        (input.notes || '').trim(),
        profitInfo.profitMethod,
        profitInfo.profitPercentThousandths,
        profitInfo.profitFixedPiasters,
        profitInfo.rawProfitDisplay,
        profitInfo.profitFormulaText,
        profitInfo.profitPiasters,
        profitInfo.noProfitReason,
        status,
        walletBefore,
        walletAfter,
        cumIncBefore,
        cumIncAfter,
        cumProfBefore,
        cumProfAfter,
        actor.id,
        actor.username,
        nowCairo,
        approvedById,
        approvedByUsername,
        approvedAtCairo
      );

    const row = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(info.lastInsertRowid);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: status === 'approved' ? 'incoming.create_and_approve' : 'incoming.create_pending',
      targetType: 'incoming_transaction',
      targetRef: txCode,
      after: {
        amountPiasters: input.amountPiasters,
        profitMethod: profitInfo.profitMethod,
        profitPiasters: profitInfo.profitPiasters,
        walletId: input.walletId,
        status,
      },
      clientInfo,
    });

    return mapIncomingRow(row);
  }
);

export const approveIncomingTx = db.transaction(
  (actor: AuthUser, workspaceId: number, txId: number, clientInfo: string): IncomingTransaction => {
    const row = db.prepare(`SELECT * FROM incoming_transactions WHERE id = ? AND workspace_id = ?`).get(txId, workspaceId) as any;
    if (!row) throw new AccountingError('عملية الوارد غير موجودة', 404);
    if (row.status === 'approved') throw new AccountingError('العملية معتمدة بالفعل');

    const settings = getSettings();
    if (settings.dualApprovalEnabled && row.created_by_user_id === actor.id && !actor.isSuperAdmin) {
      throw new AccountingError('وضع الاعتماد المزدوج مفعّل: يجب أن يعتمد العملية مشرف آخر غير مسجل العملية', 403);
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const walletBefore = getWalletBookBalanceRaw(row.wallet_id, workspaceId);
    const walletAfter = walletBefore + row.amount_piasters;
    const cumIncBefore = getTotalIncomingApprovedRaw(workspaceId);
    const cumIncAfter = cumIncBefore + row.amount_piasters;
    const cumProfBefore = getTotalProfitDueRaw(workspaceId);
    const cumProfAfter = cumProfBefore + row.profit_piasters;

    db.prepare(`
      UPDATE incoming_transactions
      SET status = 'approved',
          wallet_balance_before_piasters = ?,
          wallet_balance_after_piasters = ?,
          cumulative_incoming_before_piasters = ?,
          cumulative_incoming_after_piasters = ?,
          cumulative_profit_before_piasters = ?,
          cumulative_profit_after_piasters = ?,
          approved_by_user_id = ?,
          approved_by_username = ?,
          approved_at_cairo = ?
      WHERE id = ? AND workspace_id = ?
    `).run(walletBefore, walletAfter, cumIncBefore, cumIncAfter, cumProfBefore, cumProfAfter, actor.id, actor.username, nowCairo, txId, workspaceId);

    const updated = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(txId);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'incoming.approve',
      targetType: 'incoming_transaction',
      targetRef: row.tx_code,
      before: { status: 'pending' },
      after: { status: 'approved', walletAfter, cumIncAfter, cumProfAfter },
      clientInfo,
    });

    return mapIncomingRow(updated);
  }
);

export const updateIncomingPendingTx = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    txId: number,
    input: {
      amountPiasters: number;
      txDateCairo: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      referenceNumber?: string;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
    },
    clientInfo: string
  ): IncomingTransaction => {
    const existing = db.prepare(`SELECT * FROM incoming_transactions WHERE id = ? AND workspace_id = ?`).get(txId, workspaceId) as any;
    if (!existing) throw new AccountingError('العملية غير موجودة', 404);
    if (existing.status !== 'pending') {
      throw new AccountingError('لا يمكن تعديل العملية بعد اعتمادها؛ استخدم القيد العكسي أو صلاحية تعديل الربح', 400);
    }
    if (!Number.isInteger(input.amountPiasters) || input.amountPiasters <= 0) {
      throw new AccountingError('مبلغ الوارد يجب أن يكون أكبر من صفر');
    }

    const wallet = db.prepare(`SELECT id FROM wallets WHERE id = ? AND workspace_id = ?`).get(input.walletId, workspaceId);
    if (!wallet) throw new AccountingError('المحفظة غير موجودة في نطاق الحساب', 404);

    const profitInfo = computeProfitDetails({
      amountPiasters: input.amountPiasters,
      profitMethod: input.profitMethod,
      profitPercentThousandths: input.profitPercentThousandths,
      profitFixedPiasters: input.profitFixedPiasters,
      noProfitReason: input.noProfitReason,
    });

    db.prepare(`
      UPDATE incoming_transactions
      SET amount_piasters = ?, tx_date_cairo = ?, channel = ?, sender_name = ?, sender_phone = ?,
          wallet_id = ?, reference_number = ?, notes = ?,
          profit_method = ?, profit_percent_thousandths = ?, profit_fixed_piasters = ?,
          raw_profit_display = ?, profit_formula_text = ?, profit_piasters = ?, no_profit_reason = ?
      WHERE id = ? AND workspace_id = ?
    `).run(
      input.amountPiasters,
      input.txDateCairo,
      input.channel,
      (input.senderName || '').trim(),
      (input.senderPhone || '').trim(),
      input.walletId,
      (input.referenceNumber || '').trim(),
      (input.notes || '').trim(),
      profitInfo.profitMethod,
      profitInfo.profitPercentThousandths,
      profitInfo.profitFixedPiasters,
      profitInfo.rawProfitDisplay,
      profitInfo.profitFormulaText,
      profitInfo.profitPiasters,
      profitInfo.noProfitReason,
      txId,
      workspaceId
    );

    const updated = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(txId);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'incoming.edit_pending',
      targetType: 'incoming_transaction',
      targetRef: existing.tx_code,
      before: { amountPiasters: existing.amount_piasters, profitPiasters: existing.profit_piasters, profitMethod: existing.profit_method },
      after: { amountPiasters: input.amountPiasters, profitPiasters: profitInfo.profitPiasters, profitMethod: profitInfo.profitMethod },
      clientInfo,
    });

    return mapIncomingRow(updated);
  }
);

export const updateIncomingProfitPostApproval = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    txId: number,
    input: {
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
      reason: string;
    },
    clientInfo: string
  ): IncomingTransaction => {
    const existing = db.prepare(`SELECT * FROM incoming_transactions WHERE id = ? AND workspace_id = ?`).get(txId, workspaceId) as any;
    if (!existing) throw new AccountingError('العملية غير موجودة', 404);
    if (existing.entry_kind !== 'normal' || existing.has_reversal) {
      throw new AccountingError('لا يمكن تعديل ربح عملية معكوسة');
    }
    const reason = (input.reason || '').trim();
    if (!reason) throw new AccountingError('يجب إدخال سبب تعديل طريقة الربح لتوثيقه في سجل التدقيق');

    const profitInfo = computeProfitDetails({
      amountPiasters: existing.amount_piasters,
      profitMethod: input.profitMethod,
      profitPercentThousandths: input.profitPercentThousandths,
      profitFixedPiasters: input.profitFixedPiasters,
      noProfitReason: input.noProfitReason,
    });

    db.prepare(`
      UPDATE incoming_transactions
      SET profit_method = ?, profit_percent_thousandths = ?, profit_fixed_piasters = ?,
          raw_profit_display = ?, profit_formula_text = ?, profit_piasters = ?, no_profit_reason = ?
      WHERE id = ? AND workspace_id = ?
    `).run(
      profitInfo.profitMethod,
      profitInfo.profitPercentThousandths,
      profitInfo.profitFixedPiasters,
      profitInfo.rawProfitDisplay,
      profitInfo.profitFormulaText,
      profitInfo.profitPiasters,
      profitInfo.noProfitReason,
      txId,
      workspaceId
    );

    const updated = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(txId);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'incoming.edit_profit_post_approval',
      targetType: 'incoming_transaction',
      targetRef: existing.tx_code,
      before: {
        profitMethod: existing.profit_method,
        profitPercentThousandths: existing.profit_percent_thousandths,
        profitFixedPiasters: existing.profit_fixed_piasters,
        profitPiasters: existing.profit_piasters,
      },
      after: {
        profitMethod: profitInfo.profitMethod,
        profitPercentThousandths: profitInfo.profitPercentThousandths,
        profitFixedPiasters: profitInfo.profitFixedPiasters,
        profitPiasters: profitInfo.profitPiasters,
      },
      reason,
      clientInfo,
    });

    return mapIncomingRow(updated);
  }
);

export const createIncomingReversal = db.transaction(
  (actor: AuthUser, workspaceId: number, origTxId: number, reason: string, clientInfo: string): IncomingTransaction => {
    const cleanReason = (reason || '').trim();
    if (!cleanReason) throw new AccountingError('يجب إدخال سبب التصحيح / القيد العكسي');

    const orig = db.prepare(`SELECT * FROM incoming_transactions WHERE id = ? AND workspace_id = ?`).get(origTxId, workspaceId) as any;
    if (!orig) throw new AccountingError('العملية الأصلية غير موجودة', 404);
    if (orig.status !== 'approved') throw new AccountingError('لا يمكن عكس عملية غير معتمدة');
    if (orig.entry_kind !== 'normal') throw new AccountingError('لا يمكن عكس قيد عكسي');
    if (orig.has_reversal) throw new AccountingError('تم إنشاء قيد عكسي لهذه العملية مسبقاً');

    const nowCairo = getCairoNow().cairoDisplay;
    const revAmount = -orig.amount_piasters;
    const revProfit = -orig.profit_piasters;

    const walletBefore = getWalletBookBalanceRaw(orig.wallet_id, workspaceId);
    const walletAfter = walletBefore + revAmount;
    const cumIncBefore = getTotalIncomingApprovedRaw(workspaceId);
    const cumIncAfter = cumIncBefore + revAmount;
    const cumProfBefore = getTotalProfitDueRaw(workspaceId);
    const cumProfAfter = cumProfBefore + revProfit;

    const nextSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM incoming_transactions`).get() as { m: number }).m || 0) + 1;
    const txCode = `IN-REV-${String(nextSeq).padStart(5, '0')}`;

    const info = db
      .prepare(`
        INSERT INTO incoming_transactions (
          workspace_id, tx_code, idempotency_key, entry_kind, reversed_tx_id, reversal_reason,
          amount_piasters, tx_date_cairo, channel, sender_name, sender_phone, wallet_id,
          reference_number, notes, profit_method, profit_percent_thousandths, profit_fixed_piasters,
          raw_profit_display, profit_formula_text, profit_piasters, no_profit_reason,
          status, wallet_balance_before_piasters, wallet_balance_after_piasters,
          cumulative_incoming_before_piasters, cumulative_incoming_after_piasters,
          cumulative_profit_before_piasters, cumulative_profit_after_piasters,
          created_by_user_id, created_by_username, created_at_cairo,
          approved_by_user_id, approved_by_username, approved_at_cairo
        ) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        txCode,
        crypto.randomUUID(),
        orig.id,
        cleanReason,
        revAmount,
        nowCairo,
        orig.channel,
        orig.sender_name,
        orig.sender_phone,
        orig.wallet_id,
        orig.tx_code,
        `قيد عكسي للعملية ${orig.tx_code}: ${cleanReason}`,
        orig.profit_method,
        orig.profit_percent_thousandths,
        orig.profit_fixed_piasters,
        orig.raw_profit_display ? `-${orig.raw_profit_display}` : null,
        `عكس ربح العملية ${orig.tx_code} (${(revProfit / 100).toLocaleString('en-US')} ج.م)`,
        revProfit,
        cleanReason,
        walletBefore,
        walletAfter,
        cumIncBefore,
        cumIncAfter,
        cumProfBefore,
        cumProfAfter,
        actor.id,
        actor.username,
        nowCairo,
        actor.id,
        actor.username,
        nowCairo
      );

    db.prepare(`UPDATE incoming_transactions SET has_reversal = 1 WHERE id = ?`).run(orig.id);

    const created = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM incoming_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(info.lastInsertRowid);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'incoming.reversal',
      targetType: 'incoming_transaction',
      targetRef: orig.tx_code,
      before: { amountPiasters: orig.amount_piasters, profitPiasters: orig.profit_piasters },
      after: { reversalCode: txCode, reversalAmountPiasters: revAmount, reversalProfitPiasters: revProfit },
      reason: cleanReason,
      clientInfo,
    });

    return mapIncomingRow(created);
  }
);

export const createOutgoingTx = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    input: {
      idempotencyKey?: string;
      amountPiasters: number;
      txDateCairo?: string;
      recipientName: string;
      recipientPhone?: string;
      channel: TransferChannel;
      walletId: number;
      referenceNumber?: string;
      attachmentData?: string | null;
      notes?: string;
      approveImmediately?: boolean;
    },
    clientInfo: string
  ): OutgoingTransaction => {
    if (input.idempotencyKey) {
      const dup = db
        .prepare(
          `SELECT t.*, w.name AS wallet_name FROM outgoing_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.idempotency_key = ? AND t.workspace_id = ?`
        )
        .get(input.idempotencyKey, workspaceId);
      if (dup) return mapOutgoingRow(dup);
    }

    if (!Number.isInteger(input.amountPiasters) || input.amountPiasters <= 0) {
      throw new AccountingError('مبلغ التحويل الصادر يجب أن يكون أكبر من صفر');
    }
    const recipientName = (input.recipientName || '').trim();
    if (!recipientName) {
      throw new AccountingError('اسم المستلم مطلوب');
    }

    const wallet = db.prepare(`SELECT * FROM wallets WHERE id = ? AND workspace_id = ?`).get(input.walletId, workspaceId) as any;
    if (!wallet || !wallet.is_active) {
      throw new AccountingError('المحفظة أو الحساب المصدر غير متاح');
    }

    const attachment = validateAttachmentData(input.attachmentData);
    if (attachment && !userHasPermission(actor, 'op.attachments.upload')) {
      throw new AccountingError('ليس لديك صلاحية رفع الإيصالات والمرفقات', 403);
    }

    const walletBefore = getWalletBookBalanceRaw(input.walletId, workspaceId);
    if (input.amountPiasters > walletBefore) {
      throw new AccountingError(
        `رصيد الحساب "${wallet.name}" غير كافٍ. الرصيد المتاح حالياً ${(walletBefore / 100).toLocaleString('en-US')} ج.م`,
        400
      );
    }

    const settings = getSettings();
    const canApproveDirectly =
      Boolean(input.approveImmediately) &&
      userHasPermission(actor, 'op.outgoing.approve') &&
      (!settings.dualApprovalEnabled || actor.isSuperAdmin);

    const nowCairo = getCairoNow().cairoDisplay;
    const txDateCairo = (input.txDateCairo || '').trim() || nowCairo;

    const nextSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM outgoing_transactions`).get() as { m: number }).m || 0) + 1;
    const txCode = `OUT-${String(nextSeq).padStart(6, '0')}`;

    let status: 'approved' | 'pending' = 'pending';
    let wBefore: number | null = null;
    let wAfter: number | null = null;
    let tBefore: number | null = null;
    let tAfter: number | null = null;
    let cumIncomingAtTx: number | null = null;
    let approvedById: number | null = null;
    let approvedByUsername: string | null = null;
    let approvedAtCairo: string | null = null;

    if (canApproveDirectly) {
      status = 'approved';
      wBefore = walletBefore;
      wAfter = walletBefore - input.amountPiasters;
      tBefore = getTotalBookBalanceRaw(workspaceId);
      tAfter = tBefore - input.amountPiasters;
      cumIncomingAtTx = getTotalIncomingApprovedRaw(workspaceId);
      approvedById = actor.id;
      approvedByUsername = actor.username;
      approvedAtCairo = nowCairo;
    }

    const info = db
      .prepare(`
        INSERT INTO outgoing_transactions (
          workspace_id, tx_code, idempotency_key, entry_kind, amount_piasters, tx_date_cairo,
          recipient_name, recipient_phone, channel, wallet_id, reference_number,
          attachment_data, notes, status,
          wallet_balance_before_piasters, wallet_balance_after_piasters,
          total_balance_before_piasters, total_balance_after_piasters,
          cumulative_incoming_at_tx_piasters,
          created_by_user_id, created_by_username, created_at_cairo,
          approved_by_user_id, approved_by_username, approved_at_cairo
        ) VALUES (?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        txCode,
        input.idempotencyKey || crypto.randomUUID(),
        input.amountPiasters,
        txDateCairo,
        recipientName,
        (input.recipientPhone || '').trim(),
        input.channel,
        input.walletId,
        (input.referenceNumber || '').trim(),
        attachment,
        (input.notes || '').trim(),
        status,
        wBefore,
        wAfter,
        tBefore,
        tAfter,
        cumIncomingAtTx,
        actor.id,
        actor.username,
        nowCairo,
        approvedById,
        approvedByUsername,
        approvedAtCairo
      );

    const existingRecip = db
      .prepare(`SELECT id FROM recipients WHERE workspace_id = ? AND name = ? AND phone = ?`)
      .get(workspaceId, recipientName, (input.recipientPhone || '').trim());
    if (!existingRecip) {
      db.prepare(`INSERT INTO recipients (workspace_id, name, phone, preferred_channel, notes, created_at_cairo) VALUES (?, ?, ?, ?, '', ?)`).run(
        workspaceId,
        recipientName,
        (input.recipientPhone || '').trim(),
        input.channel,
        nowCairo
      );
    }

    const created = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM outgoing_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(info.lastInsertRowid);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: status === 'approved' ? 'outgoing.create_and_approve' : 'outgoing.create_pending',
      targetType: 'outgoing_transaction',
      targetRef: txCode,
      after: { amountPiasters: input.amountPiasters, recipientName, walletId: input.walletId, status },
      clientInfo,
    });

    return mapOutgoingRow(created);
  }
);

export const approveOutgoingTx = db.transaction(
  (actor: AuthUser, workspaceId: number, txId: number, clientInfo: string): OutgoingTransaction => {
    const row = db.prepare(`SELECT * FROM outgoing_transactions WHERE id = ? AND workspace_id = ?`).get(txId, workspaceId) as any;
    if (!row) throw new AccountingError('التحويل الصادر غير موجود', 404);
    if (row.status === 'approved') throw new AccountingError('التحويل معتمد بالفعل');

    const settings = getSettings();
    if (settings.dualApprovalEnabled && row.created_by_user_id === actor.id && !actor.isSuperAdmin) {
      throw new AccountingError('وضع الاعتماد المزدوج مفعّل: يجب أن يعتمد التحويل مشرف آخر غير مسجل العملية', 403);
    }

    const walletBefore = getWalletBookBalanceRaw(row.wallet_id, workspaceId);
    if (row.amount_piasters > walletBefore) {
      throw new AccountingError(
        `لا يمكن الاعتماد: رصيد المحفظة الحالي (${(walletBefore / 100).toLocaleString('en-US')} ج.م) أقل من مبلغ التحويل`,
        400
      );
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const walletAfter = walletBefore - row.amount_piasters;
    const totalBefore = getTotalBookBalanceRaw(workspaceId);
    const totalAfter = totalBefore - row.amount_piasters;
    const cumIncoming = getTotalIncomingApprovedRaw(workspaceId);

    db.prepare(`
      UPDATE outgoing_transactions
      SET status = 'approved',
          wallet_balance_before_piasters = ?,
          wallet_balance_after_piasters = ?,
          total_balance_before_piasters = ?,
          total_balance_after_piasters = ?,
          cumulative_incoming_at_tx_piasters = ?,
          approved_by_user_id = ?,
          approved_by_username = ?,
          approved_at_cairo = ?
      WHERE id = ? AND workspace_id = ?
    `).run(walletBefore, walletAfter, totalBefore, totalAfter, cumIncoming, actor.id, actor.username, nowCairo, txId, workspaceId);

    const updated = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM outgoing_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(txId);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'outgoing.approve',
      targetType: 'outgoing_transaction',
      targetRef: row.tx_code,
      before: { status: 'pending' },
      after: { status: 'approved', walletAfter, totalAfter },
      clientInfo,
    });

    return mapOutgoingRow(updated);
  }
);

export const createOutgoingReversal = db.transaction(
  (actor: AuthUser, workspaceId: number, origTxId: number, reason: string, clientInfo: string): OutgoingTransaction => {
    const cleanReason = (reason || '').trim();
    if (!cleanReason) throw new AccountingError('يجب إدخال سبب التصحيح / القيد العكسي');

    const orig = db.prepare(`SELECT * FROM outgoing_transactions WHERE id = ? AND workspace_id = ?`).get(origTxId, workspaceId) as any;
    if (!orig) throw new AccountingError('التحويل الأصلي غير موجود', 404);
    if (orig.status !== 'approved') throw new AccountingError('لا يمكن عكس تحويل غير معتمد');
    if (orig.entry_kind !== 'normal') throw new AccountingError('لا يمكن عكس قيد عكسي');
    if (orig.has_reversal) throw new AccountingError('تم إنشاء قيد عكسي لهذا التحويل مسبقاً');

    const nowCairo = getCairoNow().cairoDisplay;
    const revAmount = -orig.amount_piasters;
    const walletBefore = getWalletBookBalanceRaw(orig.wallet_id, workspaceId);
    const walletAfter = walletBefore - revAmount;
    const totalBefore = getTotalBookBalanceRaw(workspaceId);
    const totalAfter = totalBefore - revAmount;
    const cumIncoming = getTotalIncomingApprovedRaw(workspaceId);

    const nextSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM outgoing_transactions`).get() as { m: number }).m || 0) + 1;
    const txCode = `OUT-REV-${String(nextSeq).padStart(5, '0')}`;

    const info = db
      .prepare(`
        INSERT INTO outgoing_transactions (
          workspace_id, tx_code, idempotency_key, entry_kind, reversed_tx_id, reversal_reason,
          amount_piasters, tx_date_cairo, recipient_name, recipient_phone, channel, wallet_id,
          reference_number, notes, status,
          wallet_balance_before_piasters, wallet_balance_after_piasters,
          total_balance_before_piasters, total_balance_after_piasters,
          cumulative_incoming_at_tx_piasters,
          created_by_user_id, created_by_username, created_at_cairo,
          approved_by_user_id, approved_by_username, approved_at_cairo
        ) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        txCode,
        crypto.randomUUID(),
        orig.id,
        cleanReason,
        revAmount,
        nowCairo,
        orig.recipient_name,
        orig.recipient_phone,
        orig.channel,
        orig.wallet_id,
        orig.tx_code,
        `قيد عكسي للتحويل ${orig.tx_code}: ${cleanReason}`,
        walletBefore,
        walletAfter,
        totalBefore,
        totalAfter,
        cumIncoming,
        actor.id,
        actor.username,
        nowCairo,
        actor.id,
        actor.username,
        nowCairo
      );

    db.prepare(`UPDATE outgoing_transactions SET has_reversal = 1 WHERE id = ?`).run(orig.id);

    const created = db
      .prepare(`SELECT t.*, w.name AS wallet_name FROM outgoing_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = ?`)
      .get(info.lastInsertRowid);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'outgoing.reversal',
      targetType: 'outgoing_transaction',
      targetRef: orig.tx_code,
      before: { amountPiasters: orig.amount_piasters },
      after: { reversalCode: txCode, reversalAmountPiasters: revAmount, walletAfter },
      reason: cleanReason,
      clientInfo,
    });

    return mapOutgoingRow(created);
  }
);

export const createProfitCollection = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    input: {
      idempotencyKey?: string;
      amountPiasters: number;
      walletId: number;
      collectionMethod?: string;
      referenceNumber?: string;
      notes?: string;
      collectedAtCairo?: string;
    },
    clientInfo: string
  ): ProfitCollection => {
    if (input.idempotencyKey) {
      const dup = db
        .prepare(
          `SELECT p.*, w.name AS wallet_name FROM profit_collections p JOIN wallets w ON w.id = p.wallet_id WHERE p.idempotency_key = ? AND p.workspace_id = ?`
        )
        .get(input.idempotencyKey, workspaceId) as any;
      if (dup) {
        return {
          id: dup.id,
          collectionCode: dup.collection_code,
          amountPiasters: dup.amount_piasters,
          walletId: dup.wallet_id,
          walletName: dup.wallet_name,
          collectionMethod: dup.collection_method,
          referenceNumber: dup.reference_number,
          notes: dup.notes,
          collectedAtCairo: dup.collected_at_cairo,
          createdByUserId: dup.created_by_user_id,
          createdByUsername: dup.created_by_username,
          createdAtCairo: dup.created_at_cairo,
        };
      }
    }

    if (!Number.isInteger(input.amountPiasters) || input.amountPiasters <= 0) {
      throw new AccountingError('مبلغ تحصيل الربح يجب أن يكون أكبر من صفر');
    }

    const wallet = db.prepare(`SELECT * FROM wallets WHERE id = ? AND workspace_id = ?`).get(input.walletId, workspaceId) as any;
    if (!wallet || !wallet.is_active) {
      throw new AccountingError('الحساب أو المحفظة غير متاحة');
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const collectedAtCairo = (input.collectedAtCairo || '').trim() || nowCairo;
    const nextSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM profit_collections`).get() as { m: number }).m || 0) + 1;
    const collectionCode = `PC-${String(nextSeq).padStart(6, '0')}`;

    const info = db
      .prepare(`
        INSERT INTO profit_collections (
          workspace_id, collection_code, idempotency_key, amount_piasters, wallet_id,
          collection_method, reference_number, notes, collected_at_cairo,
          created_by_user_id, created_by_username, created_at_cairo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        collectionCode,
        input.idempotencyKey || crypto.randomUUID(),
        input.amountPiasters,
        input.walletId,
        (input.collectionMethod || 'استلام فعلي').trim(),
        (input.referenceNumber || '').trim(),
        (input.notes || '').trim(),
        collectedAtCairo,
        actor.id,
        actor.username,
        nowCairo
      );

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'profit.collect',
      targetType: 'profit_collection',
      targetRef: collectionCode,
      after: { amountPiasters: input.amountPiasters, walletId: input.walletId },
      clientInfo,
    });

    const row = db
      .prepare(`SELECT p.*, w.name AS wallet_name FROM profit_collections p JOIN wallets w ON w.id = p.wallet_id WHERE p.id = ?`)
      .get(info.lastInsertRowid) as any;

    return {
      id: row.id,
      collectionCode: row.collection_code,
      amountPiasters: row.amount_piasters,
      walletId: row.wallet_id,
      walletName: row.wallet_name,
      collectionMethod: row.collection_method,
      referenceNumber: row.reference_number,
      notes: row.notes,
      collectedAtCairo: row.collected_at_cairo,
      createdByUserId: row.created_by_user_id,
      createdByUsername: row.created_by_username,
      createdAtCairo: row.created_at_cairo,
    };
  }
);

export const createReconciliationAdjustment = db.transaction(
  (
    actor: AuthUser,
    workspaceId: number,
    input: { walletId: number; actualBalancePiasters: number; reason: string; approveImmediately?: boolean },
    clientInfo: string
  ): ReconciliationAdjustment => {
    const cleanReason = (input.reason || '').trim();
    if (!cleanReason) throw new AccountingError('يجب إدخال سبب قيد التسوية والمطابقة');
    if (!Number.isInteger(input.actualBalancePiasters)) throw new AccountingError('الرصيد الفعلي غير صالح');

    const bookBalance = getWalletBookBalanceRaw(input.walletId, workspaceId);
    const difference = input.actualBalancePiasters - bookBalance;
    const settings = getSettings();
    const canApprove =
      Boolean(input.approveImmediately) &&
      userHasPermission(actor, 'fin.adjustment.approve') &&
      (!settings.dualApprovalEnabled || actor.isSuperAdmin);

    const nowCairo = getCairoNow().cairoDisplay;
    const nextSeq =
      ((db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM reconciliation_adjustments`).get() as { m: number }).m || 0) + 1;
    const adjustmentCode = `ADJ-${String(nextSeq).padStart(6, '0')}`;

    const status = canApprove ? 'approved' : 'pending';
    const info = db
      .prepare(`
        INSERT INTO reconciliation_adjustments (
          workspace_id, adjustment_code, wallet_id, book_balance_at_check_piasters, actual_balance_piasters,
          difference_piasters, adjustment_piasters, reason, status,
          created_by_user_id, created_by_username, created_at_cairo,
          approved_by_user_id, approved_by_username, approved_at_cairo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workspaceId,
        adjustmentCode,
        input.walletId,
        bookBalance,
        input.actualBalancePiasters,
        difference,
        difference,
        cleanReason,
        status,
        actor.id,
        actor.username,
        nowCairo,
        canApprove ? actor.id : null,
        canApprove ? actor.username : null,
        canApprove ? nowCairo : null
      );

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: canApprove ? 'reconciliation.create_and_approve' : 'reconciliation.create_pending',
      targetType: 'reconciliation_adjustment',
      targetRef: adjustmentCode,
      before: { bookBalance },
      after: { actualBalance: input.actualBalancePiasters, adjustmentPiasters: difference, status },
      reason: cleanReason,
      clientInfo,
    });

    const row = db
      .prepare(`SELECT a.*, w.name AS wallet_name FROM reconciliation_adjustments a JOIN wallets w ON w.id = a.wallet_id WHERE a.id = ?`)
      .get(info.lastInsertRowid) as any;

    return {
      id: row.id,
      adjustmentCode: row.adjustment_code,
      walletId: row.wallet_id,
      walletName: row.wallet_name,
      bookBalanceAtCheckPiasters: row.book_balance_at_check_piasters,
      actualBalancePiasters: row.actual_balance_piasters,
      differencePiasters: row.difference_piasters,
      adjustmentPiasters: row.adjustment_piasters,
      reason: row.reason,
      status: row.status,
      createdByUserId: row.created_by_user_id,
      createdByUsername: row.created_by_username,
      createdAtCairo: row.created_at_cairo,
      approvedByUserId: row.approved_by_user_id,
      approvedByUsername: row.approved_by_username,
      approvedAtCairo: row.approved_at_cairo,
    };
  }
);

export const approveAdjustment = db.transaction(
  (actor: AuthUser, workspaceId: number, adjId: number, clientInfo: string): ReconciliationAdjustment => {
    const existing = db.prepare(`SELECT * FROM reconciliation_adjustments WHERE id = ? AND workspace_id = ?`).get(adjId, workspaceId) as any;
    if (!existing) throw new AccountingError('قيد التسوية غير موجود', 404);
    if (existing.status === 'approved') throw new AccountingError('قيد التسوية معتمد بالفعل');

    const settings = getSettings();
    if (settings.dualApprovalEnabled && existing.created_by_user_id === actor.id && !actor.isSuperAdmin) {
      throw new AccountingError('وضع الاعتماد المزدوج مفعّل: يجب اعتماد التسوية من مشرف آخر', 403);
    }

    const nowCairo = getCairoNow().cairoDisplay;
    db.prepare(`
      UPDATE reconciliation_adjustments
      SET status = 'approved', approved_by_user_id = ?, approved_by_username = ?, approved_at_cairo = ?
      WHERE id = ? AND workspace_id = ?
    `).run(actor.id, actor.username, nowCairo, adjId, workspaceId);

    writeAuditLog({
      workspaceId,
      userId: actor.id,
      username: actor.username,
      actionType: 'reconciliation.approve',
      targetType: 'reconciliation_adjustment',
      targetRef: existing.adjustment_code,
      before: { status: 'pending' },
      after: { status: 'approved', adjustmentPiasters: existing.adjustment_piasters },
      clientInfo,
    });

    const row = db
      .prepare(`SELECT a.*, w.name AS wallet_name FROM reconciliation_adjustments a JOIN wallets w ON w.id = a.wallet_id WHERE a.id = ?`)
      .get(adjId) as any;

    return {
      id: row.id,
      adjustmentCode: row.adjustment_code,
      walletId: row.wallet_id,
      walletName: row.wallet_name,
      bookBalanceAtCheckPiasters: row.book_balance_at_check_piasters,
      actualBalancePiasters: row.actual_balance_piasters,
      differencePiasters: row.difference_piasters,
      adjustmentPiasters: row.adjustment_piasters,
      reason: row.reason,
      status: row.status,
      createdByUserId: row.created_by_user_id,
      createdByUsername: row.created_by_username,
      createdAtCairo: row.created_at_cairo,
      approvedByUserId: row.approved_by_user_id,
      approvedByUsername: row.approved_by_username,
      approvedAtCairo: row.approved_at_cairo,
    };
  }
);

export interface BackupPayload {
  version: string;
  exportedAtCairo: string;
  checksumSha256: string;
  tables: {
    users: any[];
    settings: any[];
    wallets: any[];
    recipients: any[];
    incoming_transactions: any[];
    outgoing_transactions: any[];
    profit_collections: any[];
    reconciliation_adjustments: any[];
    audit_logs: any[];
  };
}

export function exportFullBackup(): BackupPayload {
  const tables = {
    users: db.prepare(`SELECT * FROM users ORDER BY id ASC`).all(),
    settings: db.prepare(`SELECT * FROM settings ORDER BY key ASC`).all(),
    wallets: db.prepare(`SELECT * FROM wallets ORDER BY id ASC`).all(),
    recipients: db.prepare(`SELECT * FROM recipients ORDER BY id ASC`).all(),
    incoming_transactions: db.prepare(`SELECT * FROM incoming_transactions ORDER BY id ASC`).all(),
    outgoing_transactions: db.prepare(`SELECT * FROM outgoing_transactions ORDER BY id ASC`).all(),
    profit_collections: db.prepare(`SELECT * FROM profit_collections ORDER BY id ASC`).all(),
    reconciliation_adjustments: db.prepare(`SELECT * FROM reconciliation_adjustments ORDER BY id ASC`).all(),
    audit_logs: db.prepare(`SELECT * FROM audit_logs ORDER BY id ASC`).all(),
  };
  const checksumSha256 = crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
  return {
    version: 'tahweelat-v2.1',
    exportedAtCairo: getCairoNow().cairoDisplay,
    checksumSha256,
    tables,
  };
}

export function verifyBackupPayload(payload: BackupPayload): {
  valid: boolean;
  counts: Record<string, number>;
  checksumMatch: boolean;
} {
  if (!payload || !payload.tables || typeof payload.checksumSha256 !== 'string') {
    throw new AccountingError('ملف النسخة الاحتياطية غير صالح أو تالف');
  }
  const computed = crypto.createHash('sha256').update(JSON.stringify(payload.tables)).digest('hex');
  if (computed !== payload.checksumSha256) {
    throw new AccountingError('فشل التحقق من سلامة النسخة الاحتياطية (Checksum غير مطابق)');
  }

  const mem = new Database(':memory:');
  try {
    mem.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT UNIQUE, full_name TEXT, contact_info TEXT, password_hash TEXT, is_super_admin INTEGER, is_active INTEGER, must_change_password INTEGER, account_scope TEXT, workspace_id INTEGER, permissions_json TEXT, last_login_cairo TEXT, created_at_cairo TEXT);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE wallets (id INTEGER PRIMARY KEY, workspace_id INTEGER, name TEXT, wallet_type TEXT, bank_or_network TEXT, owner_name TEXT, account_identifier TEXT, opening_balance_piasters INTEGER, is_active INTEGER, created_at_cairo TEXT);
      CREATE TABLE recipients (id INTEGER PRIMARY KEY, workspace_id INTEGER, name TEXT, phone TEXT, preferred_channel TEXT, notes TEXT, created_at_cairo TEXT);
      CREATE TABLE incoming_transactions (id INTEGER PRIMARY KEY, workspace_id INTEGER, tx_code TEXT UNIQUE, idempotency_key TEXT, entry_kind TEXT, reversed_tx_id INTEGER, reversal_reason TEXT, has_reversal INTEGER, amount_piasters INTEGER, tx_date_cairo TEXT, channel TEXT, sender_name TEXT, sender_phone TEXT, wallet_id INTEGER, reference_number TEXT, attachment_data TEXT, notes TEXT, profit_method TEXT, profit_percent_thousandths INTEGER, profit_fixed_piasters INTEGER, raw_profit_display TEXT, profit_formula_text TEXT, profit_piasters INTEGER, no_profit_reason TEXT, status TEXT, wallet_balance_before_piasters INTEGER, wallet_balance_after_piasters INTEGER, cumulative_incoming_before_piasters INTEGER, cumulative_incoming_after_piasters INTEGER, cumulative_profit_before_piasters INTEGER, cumulative_profit_after_piasters INTEGER, created_by_user_id INTEGER, created_by_username TEXT, created_at_cairo TEXT, approved_by_user_id INTEGER, approved_by_username TEXT, approved_at_cairo TEXT);
      CREATE TABLE outgoing_transactions (id INTEGER PRIMARY KEY, workspace_id INTEGER, tx_code TEXT UNIQUE, idempotency_key TEXT, entry_kind TEXT, reversed_tx_id INTEGER, reversal_reason TEXT, has_reversal INTEGER, amount_piasters INTEGER, tx_date_cairo TEXT, recipient_name TEXT, recipient_phone TEXT, channel TEXT, wallet_id INTEGER, reference_number TEXT, attachment_data TEXT, notes TEXT, status TEXT, wallet_balance_before_piasters INTEGER, wallet_balance_after_piasters INTEGER, total_balance_before_piasters INTEGER, total_balance_after_piasters INTEGER, cumulative_incoming_at_tx_piasters INTEGER, created_by_user_id INTEGER, created_by_username TEXT, created_at_cairo TEXT, approved_by_user_id INTEGER, approved_by_username TEXT, approved_at_cairo TEXT);
      CREATE TABLE profit_collections (id INTEGER PRIMARY KEY, workspace_id INTEGER, collection_code TEXT UNIQUE, idempotency_key TEXT, amount_piasters INTEGER, wallet_id INTEGER, collection_method TEXT, reference_number TEXT, notes TEXT, collected_at_cairo TEXT, created_by_user_id INTEGER, created_by_username TEXT, created_at_cairo TEXT);
      CREATE TABLE reconciliation_adjustments (id INTEGER PRIMARY KEY, workspace_id INTEGER, adjustment_code TEXT UNIQUE, wallet_id INTEGER, book_balance_at_check_piasters INTEGER, actual_balance_piasters INTEGER, difference_piasters INTEGER, adjustment_piasters INTEGER, reason TEXT, status TEXT, created_by_user_id INTEGER, created_by_username TEXT, created_at_cairo TEXT, approved_by_user_id INTEGER, approved_by_username TEXT, approved_at_cairo TEXT);
      CREATE TABLE audit_logs (id INTEGER PRIMARY KEY, workspace_id INTEGER, user_id INTEGER, username TEXT, action_type TEXT, target_type TEXT, target_ref TEXT, before_json TEXT, after_json TEXT, reason TEXT, client_info TEXT, outcome TEXT, created_at_cairo TEXT);
    `);

    const t = payload.tables;
    if (!Array.isArray(t.users) || t.users.length === 0) {
      throw new AccountingError('النسخة الاحتياطية لا تحتوي على أي مستخدمين');
    }

    const insertRow = (table: string, rows: any[], defaults: Record<string, any> = {}) => {
      if (!rows.length) return;
      const mergedCols = Array.from(new Set([...Object.keys(rows[0]), ...Object.keys(defaults)]));
      const placeholders = mergedCols.map(() => '?').join(', ');
      const stmt = mem.prepare(`INSERT INTO ${table} (${mergedCols.join(', ')}) VALUES (${placeholders})`);
      for (const r of rows) {
        stmt.run(...mergedCols.map((c) => (r[c] !== undefined ? r[c] : defaults[c] ?? null)));
      }
    };

    insertRow('users', t.users, { account_scope: 'shared_main', workspace_id: 1 });
    insertRow('settings', t.settings || []);
    insertRow('wallets', t.wallets || [], { workspace_id: 1, bank_or_network: '' });
    insertRow('recipients', t.recipients || [], { workspace_id: 1 });
    insertRow('incoming_transactions', t.incoming_transactions || [], { workspace_id: 1 });
    insertRow('outgoing_transactions', t.outgoing_transactions || [], { workspace_id: 1 });
    insertRow('profit_collections', t.profit_collections || [], { workspace_id: 1 });
    insertRow('reconciliation_adjustments', t.reconciliation_adjustments || [], { workspace_id: 1 });
    insertRow('audit_logs', t.audit_logs || [], { workspace_id: 1 });

    return {
      valid: true,
      checksumMatch: true,
      counts: {
        users: t.users.length,
        wallets: (t.wallets || []).length,
        incoming: (t.incoming_transactions || []).length,
        outgoing: (t.outgoing_transactions || []).length,
        profitCollections: (t.profit_collections || []).length,
        adjustments: (t.reconciliation_adjustments || []).length,
        auditLogs: (t.audit_logs || []).length,
      },
    };
  } finally {
    mem.close();
  }
}

export function restoreBackupPayload(actor: AuthUser, payload: BackupPayload, clientInfo: string): void {
  verifyBackupPayload(payload);
  const t = payload.tables;

  db.pragma('foreign_keys = OFF');
  try {
    const runRestore = db.transaction(() => {
      db.exec(`
        DELETE FROM sessions;
        DELETE FROM audit_logs;
        DELETE FROM reconciliation_adjustments;
        DELETE FROM profit_collections;
        DELETE FROM outgoing_transactions;
        DELETE FROM incoming_transactions;
        DELETE FROM recipients;
        DELETE FROM wallets;
        DELETE FROM settings;
        DELETE FROM users;
      `);

      const insertRows = (table: string, rows: any[], defaults: Record<string, any> = {}) => {
        if (!rows || !rows.length) return;
        const mergedCols = Array.from(new Set([...Object.keys(rows[0]), ...Object.keys(defaults)]));
        const placeholders = mergedCols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${table} (${mergedCols.join(', ')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...mergedCols.map((c) => (r[c] !== undefined ? r[c] : defaults[c] ?? null)));
        }
      };

      insertRows('users', t.users, { account_scope: 'shared_main', workspace_id: 1 });
      insertRows('settings', t.settings || []);
      insertRows('wallets', t.wallets || [], { workspace_id: 1, bank_or_network: '' });
      insertRows('recipients', t.recipients || [], { workspace_id: 1 });
      insertRows('incoming_transactions', t.incoming_transactions || [], { workspace_id: 1 });
      insertRows('outgoing_transactions', t.outgoing_transactions || [], { workspace_id: 1 });
      insertRows('profit_collections', t.profit_collections || [], { workspace_id: 1 });
      insertRows('reconciliation_adjustments', t.reconciliation_adjustments || [], { workspace_id: 1 });
      insertRows('audit_logs', t.audit_logs || [], { workspace_id: 1 });

      writeAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'backup.restore',
        targetType: 'system',
        targetRef: payload.exportedAtCairo,
        after: { restoredVersion: payload.version },
        clientInfo,
      });
    });

    runRestore();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
