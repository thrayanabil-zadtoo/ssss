import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import {
  AccountingError,
  approveAdjustment,
  approveIncomingTx,
  approveOutgoingTx,
  createIncomingReversal,
  createIncomingTx,
  createOutgoingReversal,
  createOutgoingTx,
  createProfitCollection,
  createReconciliationAdjustment,
  exportFullBackup,
  getDashboardSummary,
  getSettings,
  listAdjustments,
  listAuditLogs,
  listIncomingTransactions,
  listOutgoingTransactions,
  listProfitCollections,
  listRecipients,
  listWallets,
  mapUserRow,
  restoreBackupPayload,
  updateIncomingPendingTx,
  updateIncomingProfitPostApproval,
  userHasPermission,
  verifyBackupPayload,
  writeAuditLog,
} from './src/server/accounting.ts';
import { db, hashPassword, hashToken, initDatabase, verifyPassword } from './src/server/db.ts';
import { getCairoNow } from './src/shared/money.ts';
import { ALL_PERMISSION_KEYS, type PermissionKey } from './src/shared/permissions.ts';
import type { AccountScope, AuthUser, ProfitMethod, TransferChannel, WalletType } from './src/shared/types.ts';

dotenv.config();
initDatabase();

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  authTokenHash?: string;
}

function getClientInfo(req: Request): string {
  const ua = (req.headers['user-agent'] || '').toString().slice(0, 120);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  return `${ip}${ua ? ` | ${ua}` : ''}`;
}

function resolveWorkspaceId(req: AuthedRequest): number {
  const user = req.authUser!;
  if (!user.isSuperAdmin) {
    return user.workspaceId;
  }
  const requested = Number(req.headers['x-workspace-id']);
  if (Number.isInteger(requested) && requested > 0) {
    const exists = db.prepare(`SELECT id FROM users WHERE workspace_id = ? LIMIT 1`).get(requested);
    if (exists) return requested;
  }
  return user.workspaceId;
}

function createSession(userId: number): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAtMs = Date.now() + 12 * 60 * 60 * 1000;
  const nowCairo = getCairoNow().cairoDisplay;
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at_ms, created_at_cairo) VALUES (?, ?, ?, ?)`).run(
    tokenHash,
    userId,
    expiresAtMs,
    nowCairo
  );
  return rawToken;
}

function authenticateRequest(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+([A-Za-z0-9]+)$/.exec(header);
  if (!match) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
    return;
  }
  const tokenHash = hashToken(match[1]);
  const session = db.prepare(`SELECT * FROM sessions WHERE token_hash = ?`).get(tokenHash) as
    | { token_hash: string; user_id: number; expires_at_ms: number }
    | undefined;

  if (!session || session.expires_at_ms < Date.now()) {
    if (session) db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول' });
    return;
  }

  const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(session.user_id) as any;
  if (!userRow || !userRow.is_active) {
    res.status(403).json({ error: 'هذا الحساب موقوف حالياً، تواصل مع المدير الرئيسي' });
    return;
  }

  req.authUser = mapUserRow(userRow);
  req.authTokenHash = tokenHash;
  next();
}

function requireActiveAccount(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'غير مصرح' });
    return;
  }
  if (req.authUser.mustChangePassword) {
    res.status(403).json({ error: 'يجب تغيير كلمة المرور الأولية قبل متابعة العمل', mustChangePassword: true });
    return;
  }
  next();
}

function requireAnyPermission(perms: PermissionKey[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'غير مصرح' });
      return;
    }
    const allowed = perms.some((p) => userHasPermission(user, p));
    if (!allowed) {
      writeAuditLog({
        workspaceId: user.workspaceId,
        userId: user.id,
        username: user.username,
        actionType: 'access.denied',
        targetType: 'route',
        targetRef: `${req.method} ${req.path}`,
        reason: `Missing permissions: ${perms.join(', ')}`,
        clientInfo: getClientInfo(req),
        outcome: 'denied',
      });
      res.status(403).json({ error: 'ليس لديك الصلاحية المطلوبة لتنفيذ هذا الإجراء' });
      return;
    }
    next();
  };
}

const VALID_CHANNELS: TransferChannel[] = [
  'instapay',
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'bank_account',
  'usdt',
  'other',
];
const VALID_WALLET_TYPES: WalletType[] = VALID_CHANNELS;
const VALID_PROFIT_METHODS: ProfitMethod[] = ['percentage', 'fixed', 'none'];

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set<string>(['https://s.zadtoo.com']);
  for (const raw of [process.env.APP_URL || '', ...(process.env.ALLOWED_ORIGINS || '').split(',')]) {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (trimmed) allowedOrigins.add(trimmed);
  }

  app.use('/api', (req, res, next) => {
    const origin = (req.headers.origin || '').toString().replace(/\/+$/, '');
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Workspace-Id');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ==================== AUTH ROUTES ====================
  app.get('/api/auth/status', (_req, res) => {
    const userCount = (db.prepare(`SELECT COUNT(*) AS c FROM users`).get() as { c: number }).c;
    const envPassConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
    const defaultUsername = (process.env.ADMIN_USERNAME || 'zadtoo').trim();
    res.json({
      needsBootstrap: userCount === 0 && !envPassConfigured,
      defaultUsername,
    });
  });

  app.post('/api/auth/bootstrap', (req, res) => {
    const envPassConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
    const userCount = (db.prepare(`SELECT COUNT(*) AS c FROM users`).get() as { c: number }).c;
    if (envPassConfigured || userCount > 0) {
      res.status(403).json({ error: 'تم إعداد حساب المدير الرئيسي مسبقاً' });
      return;
    }

    const defaultUsername = (process.env.ADMIN_USERNAME || 'zadtoo').trim();
    const username = String(req.body?.username || defaultUsername).trim();
    const fullName = String(req.body?.fullName || 'المدير الرئيسي').trim();
    const password = String(req.body?.password || '');

    if (!username || username.length < 3) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
      return;
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const hashed = hashPassword(password);
    const info = db
      .prepare(`
        INSERT INTO users (
          username, full_name, contact_info, password_hash, is_super_admin, is_active,
          must_change_password, account_scope, workspace_id, permissions_json, last_login_cairo, created_at_cairo
        ) VALUES (?, ?, '', ?, 1, 1, 0, 'shared_main', 1, '[]', ?, ?)
      `)
      .run(username, fullName || 'المدير الرئيسي', hashed, nowCairo, nowCairo);

    const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(info.lastInsertRowid);
    const user = mapUserRow(userRow);
    const token = createSession(user.id);

    writeAuditLog({
      workspaceId: 1,
      userId: user.id,
      username: user.username,
      actionType: 'auth.bootstrap_admin',
      targetType: 'user',
      targetRef: user.username,
      clientInfo: getClientInfo(req),
    });

    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const clientInfo = getClientInfo(req);

    if (!username || !password) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
      return;
    }

    const row = db.prepare(`SELECT * FROM users WHERE username = ?`).get(username) as any;
    if (!row || !verifyPassword(password, row.password_hash)) {
      writeAuditLog({
        workspaceId: row ? Number(row.workspace_id || 1) : 1,
        userId: row ? row.id : null,
        username,
        actionType: 'auth.login_failed',
        targetType: 'user',
        targetRef: username,
        clientInfo,
        outcome: 'denied',
      });
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      return;
    }

    if (!row.is_active) {
      writeAuditLog({
        workspaceId: Number(row.workspace_id || 1),
        userId: row.id,
        username: row.username,
        actionType: 'auth.login_blocked_inactive',
        targetType: 'user',
        targetRef: row.username,
        clientInfo,
        outcome: 'denied',
      });
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل المدير الرئيسي' });
      return;
    }

    const nowCairo = getCairoNow().cairoDisplay;
    db.prepare(`UPDATE users SET last_login_cairo = ? WHERE id = ?`).run(nowCairo, row.id);
    const updatedRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(row.id);
    const user = mapUserRow(updatedRow);
    const token = createSession(user.id);

    writeAuditLog({
      workspaceId: user.workspaceId,
      userId: user.id,
      username: user.username,
      actionType: 'auth.login_success',
      targetType: 'user',
      targetRef: user.username,
      clientInfo,
    });

    res.json({ token, user });
  });

  app.get('/api/auth/me', authenticateRequest, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/change-password', authenticateRequest, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (newPassword.length < 6) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
      return;
    }

    const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(user.id) as any;
    if (!verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة' });
      return;
    }

    const newHash = hashPassword(newPassword);
    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(newHash, user.id);

    writeAuditLog({
      workspaceId: user.workspaceId,
      userId: user.id,
      username: user.username,
      actionType: 'auth.change_password',
      targetType: 'user',
      targetRef: user.username,
      clientInfo: getClientInfo(req),
    });

    const updated = mapUserRow(db.prepare(`SELECT * FROM users WHERE id = ?`).get(user.id));
    res.json({ user: updated });
  });

  app.post('/api/auth/logout', authenticateRequest, (req: AuthedRequest, res) => {
    if (req.authTokenHash) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.authTokenHash);
    }
    res.json({ ok: true });
  });

  // ==================== DASHBOARD & SETTINGS ====================
  app.get('/api/dashboard', authenticateRequest, requireActiveAccount, requireAnyPermission(['view.dashboard']), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const wsId = resolveWorkspaceId(req);
    const summary = getDashboardSummary(wsId);
    const settings = getSettings();
    const wallets = userHasPermission(user, 'view.wallets') ? listWallets(wsId) : [];
    const canViewProfitTotals = userHasPermission(user, 'fin.profits.view_totals') || userHasPermission(user, 'view.profits');

    res.json({
      workspaceId: wsId,
      summary: canViewProfitTotals
        ? summary
        : {
            ...summary,
            totalProfitDuePiasters: 0,
            totalProfitCollectedPiasters: 0,
            uncollectedProfitPiasters: 0,
            overCollectedWarning: false,
          },
      canViewProfitTotals,
      settings,
      wallets,
    });
  });

  app.get('/api/settings', authenticateRequest, requireActiveAccount, (_req, res) => {
    res.json({ settings: getSettings() });
  });

  app.patch('/api/settings', authenticateRequest, requireActiveAccount, requireAnyPermission(['admin.settings']), (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.accountScope !== 'shared_main') {
      res.status(403).json({ error: 'تعديل إعدادات النظام العامة متاح في نطاق الإدارة الرئيسية فقط' });
      return;
    }
    const before = getSettings();
    const { defaultProfitPercentThousandths, dualApprovalEnabled } = req.body || {};

    if (defaultProfitPercentThousandths !== undefined) {
      const pct = Number(defaultProfitPercentThousandths);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100000) {
        res.status(400).json({ error: 'النسبة الافتراضية المقترحة غير صالحة' });
        return;
      }
      db.prepare(`INSERT INTO settings (key, value) VALUES ('default_profit_percent_thousandths', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
        String(pct)
      );
    }

    if (dualApprovalEnabled !== undefined) {
      db.prepare(`INSERT INTO settings (key, value) VALUES ('dual_approval_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
        dualApprovalEnabled ? '1' : '0'
      );
    }

    const after = getSettings();
    writeAuditLog({
      workspaceId: 1,
      userId: actor.id,
      username: actor.username,
      actionType: 'settings.update',
      targetType: 'settings',
      targetRef: 'global',
      before,
      after,
      clientInfo: getClientInfo(req),
    });

    res.json({ settings: after });
  });

  // ==================== INCOMING TRANSACTIONS ====================
  app.get(
    '/api/incoming',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.incoming', 'view.profits', 'view.reports']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      res.json({ transactions: listIncomingTransactions(wsId) });
    }
  );

  app.post(
    '/api/incoming',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.incoming.create']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const channel = VALID_CHANNELS.includes(body.channel) ? body.channel : 'instapay';
      const canSetProfit = userHasPermission(actor, 'fin.profit.set');
      const settings = getSettings();

      let profitMethod: ProfitMethod = VALID_PROFIT_METHODS.includes(body.profitMethod) ? body.profitMethod : 'percentage';
      let profitPercentThousandths =
        body.profitPercentThousandths !== undefined && body.profitPercentThousandths !== null
          ? Number(body.profitPercentThousandths)
          : settings.defaultProfitPercentThousandths;
      let profitFixedPiasters =
        body.profitFixedPiasters !== undefined && body.profitFixedPiasters !== null ? Number(body.profitFixedPiasters) : null;
      let noProfitReason = body.noProfitReason;

      if (!canSetProfit) {
        profitMethod = 'percentage';
        profitPercentThousandths = settings.defaultProfitPercentThousandths;
        profitFixedPiasters = null;
        noProfitReason = null;
      }

      const tx = createIncomingTx(
        actor,
        wsId,
        {
          idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
          amountPiasters: Number(body.amountPiasters),
          txDateCairo: body.txDateCairo ? String(body.txDateCairo) : undefined,
          channel,
          senderName: body.senderName,
          senderPhone: body.senderPhone,
          walletId: Number(body.walletId),
          referenceNumber: body.referenceNumber,
          attachmentData: body.attachmentData ?? null,
          notes: body.notes,
          profitMethod,
          profitPercentThousandths,
          profitFixedPiasters,
          noProfitReason,
          approveImmediately: Boolean(body.approveImmediately),
        },
        getClientInfo(req)
      );

      res.status(201).json({ transaction: tx });
    }
  );

  app.patch(
    '/api/incoming/:id/pending',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.incoming.edit_pending']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const txId = Number(req.params.id);
      const body = req.body || {};
      const tx = updateIncomingPendingTx(
        actor,
        wsId,
        txId,
        {
          amountPiasters: Number(body.amountPiasters),
          txDateCairo: String(body.txDateCairo || getCairoNow().cairoDisplay),
          channel: VALID_CHANNELS.includes(body.channel) ? body.channel : 'instapay',
          senderName: body.senderName,
          senderPhone: body.senderPhone,
          walletId: Number(body.walletId),
          referenceNumber: body.referenceNumber,
          notes: body.notes,
          profitMethod: VALID_PROFIT_METHODS.includes(body.profitMethod) ? body.profitMethod : 'percentage',
          profitPercentThousandths:
            body.profitPercentThousandths !== undefined && body.profitPercentThousandths !== null
              ? Number(body.profitPercentThousandths)
              : null,
          profitFixedPiasters:
            body.profitFixedPiasters !== undefined && body.profitFixedPiasters !== null ? Number(body.profitFixedPiasters) : null,
          noProfitReason: body.noProfitReason,
        },
        getClientInfo(req)
      );
      res.json({ transaction: tx });
    }
  );

  app.post(
    '/api/incoming/:id/approve',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.incoming.approve']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const tx = approveIncomingTx(req.authUser!, wsId, Number(req.params.id), getClientInfo(req));
      res.json({ transaction: tx });
    }
  );

  app.post(
    '/api/incoming/:id/profit',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.profit.edit_method']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const tx = updateIncomingProfitPostApproval(
        req.authUser!,
        wsId,
        Number(req.params.id),
        {
          profitMethod: VALID_PROFIT_METHODS.includes(body.profitMethod) ? body.profitMethod : 'percentage',
          profitPercentThousandths:
            body.profitPercentThousandths !== undefined && body.profitPercentThousandths !== null
              ? Number(body.profitPercentThousandths)
              : null,
          profitFixedPiasters:
            body.profitFixedPiasters !== undefined && body.profitFixedPiasters !== null ? Number(body.profitFixedPiasters) : null,
          noProfitReason: body.noProfitReason,
          reason: String(body.reason || ''),
        },
        getClientInfo(req)
      );
      res.json({ transaction: tx });
    }
  );

  app.post(
    '/api/incoming/:id/reverse',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.reversal.create', 'fin.tx.correct']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const tx = createIncomingReversal(req.authUser!, wsId, Number(req.params.id), String(req.body?.reason || ''), getClientInfo(req));
      res.status(201).json({ transaction: tx });
    }
  );

  // ==================== OUTGOING TRANSACTIONS ====================
  app.get(
    '/api/outgoing',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.outgoing', 'view.reports']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      res.json({ transactions: listOutgoingTransactions(wsId) });
    }
  );

  app.post(
    '/api/outgoing',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.outgoing.create']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const tx = createOutgoingTx(
        req.authUser!,
        wsId,
        {
          idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
          amountPiasters: Number(body.amountPiasters),
          txDateCairo: body.txDateCairo ? String(body.txDateCairo) : undefined,
          recipientName: String(body.recipientName || ''),
          recipientPhone: body.recipientPhone,
          channel: VALID_CHANNELS.includes(body.channel) ? body.channel : 'instapay',
          walletId: Number(body.walletId),
          referenceNumber: body.referenceNumber,
          attachmentData: body.attachmentData ?? null,
          notes: body.notes,
          approveImmediately: Boolean(body.approveImmediately),
        },
        getClientInfo(req)
      );
      res.status(201).json({ transaction: tx });
    }
  );

  app.post(
    '/api/outgoing/:id/approve',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.outgoing.approve']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const tx = approveOutgoingTx(req.authUser!, wsId, Number(req.params.id), getClientInfo(req));
      res.json({ transaction: tx });
    }
  );

  app.post(
    '/api/outgoing/:id/reverse',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.reversal.create', 'fin.tx.correct']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const tx = createOutgoingReversal(req.authUser!, wsId, Number(req.params.id), String(req.body?.reason || ''), getClientInfo(req));
      res.status(201).json({ transaction: tx });
    }
  );

  // ==================== PROFITS & COLLECTIONS ====================
  app.get(
    '/api/profits',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.profits', 'view.reports', 'fin.profits.view_totals']),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const summary = getDashboardSummary(wsId);
      const incoming = listIncomingTransactions(wsId);
      const collections = listProfitCollections(wsId);
      const canViewTotals = userHasPermission(user, 'fin.profits.view_totals') || user.isSuperAdmin || userHasPermission(user, 'view.profits');

      res.json({
        summary,
        incoming,
        collections,
        canViewTotals,
      });
    }
  );

  app.post(
    '/api/profits/collect',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.profit.collect']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const collection = createProfitCollection(
        req.authUser!,
        wsId,
        {
          idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
          amountPiasters: Number(body.amountPiasters),
          walletId: Number(body.walletId),
          collectionMethod: body.collectionMethod,
          referenceNumber: body.referenceNumber,
          notes: body.notes,
          collectedAtCairo: body.collectedAtCairo,
        },
        getClientInfo(req)
      );
      res.status(201).json({ collection });
    }
  );

  // ==================== WALLETS & RECIPIENTS ====================
  app.get(
    '/api/wallets',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.wallets', 'view.dashboard', 'view.reconciliation', 'fin.reversal.create', 'fin.adjustment.approve', 'op.incoming.create', 'op.outgoing.create', 'op.profit.collect', 'view.reports']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      res.json({ wallets: listWallets(wsId) });
    }
  );

  app.post(
    '/api/wallets',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.wallets.manage']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'اسم الحساب أو المحفظة مطلوب' });
        return;
      }
      const walletType = VALID_WALLET_TYPES.includes(body.walletType) ? body.walletType : 'instapay';
      const bankOrNetwork = String(body.bankOrNetwork || '').trim();
      const openingBalancePiasters = Number(body.openingBalancePiasters ?? 0);
      if (!Number.isInteger(openingBalancePiasters) || openingBalancePiasters < 0) {
        res.status(400).json({ error: 'الرصيد الافتتاحي غير صالح' });
        return;
      }

      const nowCairo = getCairoNow().cairoDisplay;
      const info = db
        .prepare(`
          INSERT INTO wallets (workspace_id, name, wallet_type, bank_or_network, owner_name, account_identifier, opening_balance_piasters, is_active, created_at_cairo)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
        `)
        .run(
          wsId,
          name,
          walletType,
          bankOrNetwork,
          String(body.ownerName || '').trim(),
          String(body.accountIdentifier || '').trim(),
          openingBalancePiasters,
          nowCairo
        );

      writeAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.create',
        targetType: 'wallet',
        targetRef: name,
        after: { id: info.lastInsertRowid, walletType, bankOrNetwork, openingBalancePiasters },
        clientInfo: getClientInfo(req),
      });

      const created = listWallets(wsId).find((w) => w.id === Number(info.lastInsertRowid));
      res.status(201).json({ wallet: created });
    }
  );

  app.patch(
    '/api/wallets/:id',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.wallets.manage']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const walletId = Number(req.params.id);
      const existing = db.prepare(`SELECT * FROM wallets WHERE id = ? AND workspace_id = ?`).get(walletId, wsId) as any;
      if (!existing) {
        res.status(404).json({ error: 'المحفظة غير موجودة في نطاق الحساب' });
        return;
      }

      const body = req.body || {};
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      const walletType = body.walletType && VALID_WALLET_TYPES.includes(body.walletType) ? body.walletType : existing.wallet_type;
      const bankOrNetwork = body.bankOrNetwork !== undefined ? String(body.bankOrNetwork).trim() : existing.bank_or_network || '';
      const ownerName = body.ownerName !== undefined ? String(body.ownerName).trim() : existing.owner_name;
      const accountIdentifier = body.accountIdentifier !== undefined ? String(body.accountIdentifier).trim() : existing.account_identifier;
      const openingBalancePiasters =
        body.openingBalancePiasters !== undefined ? Number(body.openingBalancePiasters) : existing.opening_balance_piasters;
      const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;

      if (!name || !Number.isInteger(openingBalancePiasters) || openingBalancePiasters < 0) {
        res.status(400).json({ error: 'بيانات الحساب غير صالحة' });
        return;
      }

      db.prepare(`
        UPDATE wallets
        SET name = ?, wallet_type = ?, bank_or_network = ?, owner_name = ?, account_identifier = ?, opening_balance_piasters = ?, is_active = ?
        WHERE id = ? AND workspace_id = ?
      `).run(name, walletType, bankOrNetwork, ownerName, accountIdentifier, openingBalancePiasters, isActive, walletId, wsId);

      writeAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.update',
        targetType: 'wallet',
        targetRef: name,
        before: {
          name: existing.name,
          bankOrNetwork: existing.bank_or_network,
          openingBalancePiasters: existing.opening_balance_piasters,
          isActive: Boolean(existing.is_active),
        },
        after: { name, bankOrNetwork, openingBalancePiasters, isActive: Boolean(isActive) },
        clientInfo: getClientInfo(req),
      });

      const updated = listWallets(wsId).find((w) => w.id === walletId);
      res.json({ wallet: updated });
    }
  );

  app.get(
    '/api/recipients',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.outgoing', 'op.outgoing.create', 'op.recipient.manage', 'view.reports']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      res.json({ recipients: listRecipients(wsId) });
    }
  );

  app.post(
    '/api/recipients',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['op.recipient.manage']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'اسم المستلم مطلوب' });
        return;
      }
      const channel = VALID_CHANNELS.includes(body.preferredChannel) ? body.preferredChannel : 'instapay';
      const nowCairo = getCairoNow().cairoDisplay;
      const info = db
        .prepare(`INSERT INTO recipients (workspace_id, name, phone, preferred_channel, notes, created_at_cairo) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(wsId, name, String(body.phone || '').trim(), channel, String(body.notes || '').trim(), nowCairo);

      writeAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'recipient.create',
        targetType: 'recipient',
        targetRef: name,
        after: { id: info.lastInsertRowid, phone: body.phone || '', channel },
        clientInfo: getClientInfo(req),
      });

      const created = listRecipients(wsId).find((r) => r.id === Number(info.lastInsertRowid));
      res.status(201).json({ recipient: created });
    }
  );

  // ==================== RECONCILIATION & ADJUSTMENTS ====================
  app.get(
    '/api/adjustments',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['view.wallets', 'view.reconciliation', 'view.reports', 'fin.reversal.create', 'fin.adjustment.approve']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      res.json({ adjustments: listAdjustments(wsId) });
    }
  );

  app.post(
    '/api/adjustments',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.reversal.create']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const body = req.body || {};
      const adj = createReconciliationAdjustment(
        req.authUser!,
        wsId,
        {
          walletId: Number(body.walletId),
          actualBalancePiasters: Number(body.actualBalancePiasters),
          reason: String(body.reason || ''),
          approveImmediately: Boolean(body.approveImmediately),
        },
        getClientInfo(req)
      );
      res.status(201).json({ adjustment: adj });
    }
  );

  app.post(
    '/api/adjustments/:id/approve',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['fin.adjustment.approve']),
    (req: AuthedRequest, res) => {
      const wsId = resolveWorkspaceId(req);
      const adj = approveAdjustment(req.authUser!, wsId, Number(req.params.id), getClientInfo(req));
      res.json({ adjustment: adj });
    }
  );

  // ==================== AUDIT LOG ====================
  app.get('/api/audit-logs', authenticateRequest, requireActiveAccount, requireAnyPermission(['view.audit']), (req: AuthedRequest, res) => {
    const wsId = resolveWorkspaceId(req);
    res.json({ logs: listAuditLogs(wsId, 400) });
  });

  // ==================== USERS & SUPERVISORS RBAC ====================
  app.get(
    '/api/users',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['admin.users.create', 'admin.users.permissions', 'admin.users.toggle']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (actor.accountScope !== 'shared_main') {
        res.status(403).json({ error: 'إدارة المشرفين متاحة في الحساب الرئيسي فقط' });
        return;
      }
      const rows = db.prepare(`SELECT * FROM users ORDER BY is_super_admin DESC, id ASC`).all();
      const users = rows.map((row: any) => {
        const mapped = mapUserRow(row);
        if (mapped.accountScope === 'isolated_branch') {
          const summary = getDashboardSummary(mapped.workspaceId);
          const branchWallets = listWallets(mapped.workspaceId);
          return {
            ...mapped,
            branchStats: {
              walletCount: branchWallets.length,
              bookBalancePiasters: summary.availableBookBalancePiasters,
              incomingPiasters: summary.totalIncomingPiasters,
              outgoingPiasters: summary.totalOutgoingPiasters,
            },
          };
        }
        return mapped;
      });
      res.json({ users });
    }
  );

  app.post(
    '/api/users',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['admin.users.create']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (actor.accountScope !== 'shared_main') {
        res.status(403).json({ error: 'إضافة مشرفين فرعيين متاحة من الحساب الرئيسي فقط' });
        return;
      }

      const body = req.body || {};
      const username = String(body.username || '').trim();
      const fullName = String(body.fullName || '').trim();
      const contactInfo = String(body.contactInfo || '').trim();
      const password = String(body.password || '');
      const mustChangePassword = body.mustChangePassword !== false;
      const accountScope: AccountScope = body.accountScope === 'isolated_branch' ? 'isolated_branch' : 'shared_main';

      if (!username || username.length < 3 || !/^[A-Za-z0-9_.-]+$/.test(username)) {
        res.status(400).json({ error: 'اسم المستخدم يجب أن يتكون من أحرف إنجليزية وأرقام فقط (3 أحرف على الأقل)' });
        return;
      }
      if (!fullName) {
        res.status(400).json({ error: 'الاسم الكامل للمشرف مطلوب' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'كلمة المرور الأولية يجب أن تكون 6 أحرف على الأقل' });
        return;
      }

      const dup = db.prepare(`SELECT id FROM users WHERE username = ?`).get(username);
      if (dup) {
        res.status(400).json({ error: 'اسم المستخدم مسجل مسبقاً' });
        return;
      }

      let grantedPermissions: PermissionKey[] = [];
      if (Array.isArray(body.permissions) && userHasPermission(actor, 'admin.users.permissions')) {
        grantedPermissions = body.permissions.filter((p: unknown): p is PermissionKey => {
          if (typeof p !== 'string' || !ALL_PERMISSION_KEYS.includes(p as PermissionKey)) return false;
          if (!userHasPermission(actor, p as PermissionKey)) return false;
          // Isolated branches cannot hold global system user/backup/settings permissions
          if (accountScope === 'isolated_branch' && p.startsWith('admin.')) return false;
          return true;
        });
      }

      const nowCairo = getCairoNow().cairoDisplay;
      const createUserTx = db.transaction(() => {
        let workspaceId = 1;
        if (accountScope === 'isolated_branch') {
          const maxUserWs = (db.prepare(`SELECT COALESCE(MAX(workspace_id), 1) AS m FROM users`).get() as { m: number }).m;
          const maxWalletWs = (db.prepare(`SELECT COALESCE(MAX(workspace_id), 1) AS m FROM wallets`).get() as { m: number }).m;
          workspaceId = Math.max(maxUserWs, maxWalletWs, 1) + 1;
        }

        const info = db
          .prepare(`
            INSERT INTO users (
              username, full_name, contact_info, password_hash, is_super_admin,
              is_active, must_change_password, account_scope, workspace_id, permissions_json, created_at_cairo
            ) VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?, ?, ?)
          `)
          .run(
            username,
            fullName,
            contactInfo,
            hashPassword(password),
            mustChangePassword ? 1 : 0,
            accountScope,
            workspaceId,
            JSON.stringify(grantedPermissions),
            nowCairo
          );

        if (accountScope === 'isolated_branch') {
          db.prepare(`
            INSERT INTO wallets (workspace_id, name, wallet_type, bank_or_network, owner_name, account_identifier, opening_balance_piasters, is_active, created_at_cairo)
            VALUES (?, ?, 'instapay', 'InstaPay', ?, '', 0, 1, ?)
          `).run(workspaceId, `حساب ${fullName} الرئيسي`, fullName, nowCairo);
        }

        return info.lastInsertRowid;
      });

      const newUserId = createUserTx();
      const created = mapUserRow(db.prepare(`SELECT * FROM users WHERE id = ?`).get(newUserId));
      writeAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.create',
        targetType: 'user',
        targetRef: username,
        after: { fullName, accountScope, workspaceId: created.workspaceId, permissions: grantedPermissions, mustChangePassword },
        clientInfo: getClientInfo(req),
      });

      res.status(201).json({ user: created });
    }
  );

  app.patch(
    '/api/users/:id/permissions',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['admin.users.permissions']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (actor.accountScope !== 'shared_main') {
        res.status(403).json({ error: 'تعديل الصلاحيات متاح من الحساب الرئيسي فقط' });
        return;
      }
      const targetId = Number(req.params.id);
      const targetRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId) as any;
      if (!targetRow) {
        res.status(404).json({ error: 'المستخدم غير موجود' });
        return;
      }
      if (targetRow.is_super_admin) {
        res.status(403).json({ error: 'لا يمكن تعديل صلاحيات المدير الرئيسي' });
        return;
      }
      if (targetId === actor.id) {
        res.status(403).json({ error: 'لا يمكن للمشرف تعديل صلاحياته الشخصية' });
        return;
      }

      const rawPerms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
      const isIsolated = targetRow.account_scope === 'isolated_branch';
      const sanitized: PermissionKey[] = rawPerms.filter((p: unknown): p is PermissionKey => {
        if (typeof p !== 'string' || !ALL_PERMISSION_KEYS.includes(p as PermissionKey)) return false;
        if (!actor.isSuperAdmin && !userHasPermission(actor, p as PermissionKey)) return false;
        if (isIsolated && p.startsWith('admin.')) return false;
        return true;
      });

      const beforeUser = mapUserRow(targetRow);
      db.prepare(`UPDATE users SET permissions_json = ? WHERE id = ?`).run(JSON.stringify(sanitized), targetId);
      const afterUser = mapUserRow(db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId));

      writeAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.update_permissions',
        targetType: 'user',
        targetRef: targetRow.username,
        before: { permissions: beforeUser.permissions },
        after: { permissions: afterUser.permissions },
        clientInfo: getClientInfo(req),
      });

      res.json({ user: afterUser });
    }
  );

  app.patch(
    '/api/users/:id/status',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['admin.users.toggle']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (actor.accountScope !== 'shared_main') {
        res.status(403).json({ error: 'تعديل حالة الحسابات متاح من الحساب الرئيسي فقط' });
        return;
      }
      const targetId = Number(req.params.id);
      const targetRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId) as any;
      if (!targetRow) {
        res.status(404).json({ error: 'المستخدم غير موجود' });
        return;
      }
      if (targetRow.is_super_admin) {
        res.status(403).json({ error: 'لا يمكن إيقاف حساب المدير الرئيسي' });
        return;
      }
      if (targetId === actor.id) {
        res.status(403).json({ error: 'لا يمكنك إيقاف حسابك الحالي' });
        return;
      }

      const isActive = Boolean(req.body?.isActive);
      db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(isActive ? 1 : 0, targetId);
      if (!isActive) {
        db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetId);
      }

      const afterUser = mapUserRow(db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId));
      writeAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: isActive ? 'user.activate' : 'user.deactivate',
        targetType: 'user',
        targetRef: targetRow.username,
        before: { isActive: Boolean(targetRow.is_active) },
        after: { isActive },
        clientInfo: getClientInfo(req),
      });

      res.json({ user: afterUser });
    }
  );

  app.post(
    '/api/users/:id/reset-password',
    authenticateRequest,
    requireActiveAccount,
    requireAnyPermission(['admin.users.create', 'admin.users.toggle']),
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (actor.accountScope !== 'shared_main') {
        res.status(403).json({ error: 'إعادة تعيين كلمات المرور متاحة من الحساب الرئيسي فقط' });
        return;
      }
      const targetId = Number(req.params.id);
      const targetRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId) as any;
      if (!targetRow) {
        res.status(404).json({ error: 'المستخدم غير موجود' });
        return;
      }
      if (targetRow.is_super_admin && !actor.isSuperAdmin) {
        res.status(403).json({ error: 'لا يمكن إعادة تعيين كلمة مرور المدير الرئيسي' });
        return;
      }

      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
        return;
      }

      const mustChange = targetId === actor.id ? 0 : 1;
      db.prepare(`UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?`).run(
        hashPassword(newPassword),
        mustChange,
        targetId
      );
      if (targetId !== actor.id) {
        db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetId);
      }

      writeAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.reset_password',
        targetType: 'user',
        targetRef: targetRow.username,
        clientInfo: getClientInfo(req),
      });

      res.json({ ok: true });
    }
  );

  // ==================== BACKUPS & RESTORE ====================
  app.get('/api/backups/export', authenticateRequest, requireActiveAccount, requireAnyPermission(['admin.backups']), (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.accountScope !== 'shared_main') {
      res.status(403).json({ error: 'النسخ الاحتياطي الشامل متاح للإدارة الرئيسية فقط' });
      return;
    }
    const backup = exportFullBackup();
    writeAuditLog({
      workspaceId: 1,
      userId: actor.id,
      username: actor.username,
      actionType: 'backup.export',
      targetType: 'system',
      targetRef: backup.exportedAtCairo,
      after: { checksumSha256: backup.checksumSha256 },
      clientInfo: getClientInfo(req),
    });
    res.json({ backup });
  });

  app.post('/api/backups/test-restore', authenticateRequest, requireActiveAccount, requireAnyPermission(['admin.backups']), (req: AuthedRequest, res) => {
    if (req.authUser!.accountScope !== 'shared_main') {
      res.status(403).json({ error: 'اختبار الاستعادة متاح للإدارة الرئيسية فقط' });
      return;
    }
    const result = verifyBackupPayload(req.body?.backup);
    writeAuditLog({
      workspaceId: 1,
      userId: req.authUser!.id,
      username: req.authUser!.username,
      actionType: 'backup.test_restore',
      targetType: 'system',
      targetRef: 'verification',
      after: result,
      clientInfo: getClientInfo(req),
    });
    res.json(result);
  });

  app.post('/api/backups/restore', authenticateRequest, requireActiveAccount, requireAnyPermission(['admin.backups']), (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!actor.isSuperAdmin) {
      res.status(403).json({ error: 'استعادة النسخة الاحتياطية الكاملة متاحة للمدير الرئيسي فقط' });
      return;
    }
    restoreBackupPayload(actor, req.body?.backup, getClientInfo(req));
    const adminRow = db.prepare(`SELECT * FROM users WHERE username = ?`).get(actor.username) as any;
    const token = adminRow ? createSession(adminRow.id) : null;
    res.json({ ok: true, token, user: adminRow ? mapUserRow(adminRow) : null });
  });

  app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AccountingError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[API Error]', err);
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not built');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Tahweelat server running on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
