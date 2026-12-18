import React, { useEffect, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatPiasters } from '../shared/money.ts';
import {
  PERMISSIONS,
  ROLE_TEMPLATES,
  SECTION_ACCESS_CONFIG,
  applyAllSectionsLevel,
  getSectionAccessLevel,
  isSectionCustom,
  setSectionAccessLevel,
  summarizeSectionAccess,
  type PermissionCategory,
  type PermissionKey,
  type SectionAccessLevel,
} from '../shared/permissions.ts';
import type { AccountScope, AuthUser } from '../shared/types.ts';

type UserWithStats = AuthUser & {
  branchStats?: {
    walletCount: number;
    bookBalancePiasters: number;
    netBalanceAfterProfitPiasters: number;
    incomingPiasters: number;
    outgoingPiasters: number;
  };
};

interface SupervisorsViewProps {
  currentUser: AuthUser;
  onInspectBranch?: (branchUser: AuthUser) => void;
}

const SUB_SUPERVISOR_CATEGORIES: { key: PermissionCategory; label: string }[] = [
  { key: 'view', label: '1. صلاحيات الاطلاع' },
  { key: 'operations', label: '2. صلاحيات العمليات' },
  { key: 'finance', label: '3. صلاحيات الإدارة المالية الحساسة' },
];

const SUB_SUPERVISOR_PERMS = PERMISSIONS.filter((p) => p.category !== 'admin');

interface SectionAccessMatrixProps {
  perms: PermissionKey[];
  onChange: (next: PermissionKey[]) => void;
  accountScope: AccountScope;
  allowedPermissions?: PermissionKey[];
}

const SectionAccessMatrix: React.FC<SectionAccessMatrixProps> = ({
  perms,
  onChange,
  accountScope,
  allowedPermissions,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const allowedSet = allowedPermissions
    ? new Set<PermissionKey>(allowedPermissions.filter((p) => !p.startsWith('admin.')))
    : null;
  const clampPerms = (list: PermissionKey[]): PermissionKey[] =>
    allowedSet
      ? list.filter((p) => allowedSet.has(p))
      : list.filter((p) => !p.startsWith('admin.'));

  const summary = summarizeSectionAccess(perms);
  const selectedNonAdminCount = perms.filter((p) => !p.startsWith('admin.')).length;
  const totalAvailableCount = allowedSet
    ? SUB_SUPERVISOR_PERMS.filter((p) => allowedSet.has(p.key)).length
    : SUB_SUPERVISOR_PERMS.length;

  const visibleTemplates = ROLE_TEMPLATES.filter((t) => {
    if (allowedSet) {
      return t.id !== 'branch_full' && t.permissions.some((p) => allowedSet.has(p));
    }
    return accountScope === 'isolated_branch' || t.id !== 'branch_full';
  });

  const handleSetLevel = (sectionId: (typeof SECTION_ACCESS_CONFIG)[number]['id'], level: SectionAccessLevel) => {
    onChange(clampPerms(setSectionAccessLevel(perms, sectionId, level)));
  };

  const handleTogglePerm = (perm: PermissionKey) => {
    if (perms.includes(perm)) {
      onChange(perms.filter((p) => p !== perm));
    } else {
      if (allowedSet && !allowedSet.has(perm)) return;
      onChange([...perms, perm]);
    }
  };

  return (
    <div className="space-y-4">
      {/* Quick Role Templates */}
      {visibleTemplates.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">قوالب صلاحيات سريعة (اختياري — قابلة للتعديل لكل قسم)</div>
          <div className="flex flex-wrap gap-1.5">
            {visibleTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onChange(clampPerms([...tpl.permissions]))}
                className="px-3 py-1.5 text-xs text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                title={tpl.description}
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bulk Controls & Live Summary */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-slate-900">تحديد صلاحية كل قسم (حجب / مشاهدة / تعديل)</div>
            <div className="text-[11px] flex flex-wrap items-center gap-2.5 text-slate-600">
              <span>
                تعديل: <strong className="text-emerald-700 font-mono-num">{summary.editCount}</strong>
              </span>
              <span>·</span>
              <span>
                مشاهدة: <strong className="text-sky-700 font-mono-num">{summary.viewCount}</strong>
              </span>
              <span>·</span>
              <span>
                محجوب: <strong className="text-rose-700 font-mono-num">{summary.hiddenCount}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChange(applyAllSectionsLevel('hidden'))}
              className="px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-md cursor-pointer"
            >
              حجب الكل
            </button>
            <button
              type="button"
              onClick={() => onChange(clampPerms(applyAllSectionsLevel('view')))}
              className="px-2.5 py-1 text-[11px] font-medium text-sky-700 bg-white border border-sky-200 hover:bg-sky-50 rounded-md cursor-pointer"
            >
              مشاهدة الكل
            </button>
            <button
              type="button"
              onClick={() => onChange(clampPerms(applyAllSectionsLevel('edit')))}
              className="px-2.5 py-1 text-[11px] font-medium text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md cursor-pointer"
            >
              تعديل الكل
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {SECTION_ACCESS_CONFIG.map((section) => {
            const level = getSectionAccessLevel(perms, section.id);
            const custom = isSectionCustom(perms, section.id);
            const canGrantView = !allowedSet || section.viewPerms.some((p) => allowedSet.has(p));
            const canGrantEdit = section.supportsEdit && (!allowedSet || section.editPerms.some((p) => allowedSet.has(p)));
            return (
              <div
                key={section.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/60 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs sm:text-sm font-semibold text-slate-900">{section.label}</span>
                    {!section.supportsEdit && (
                      <span className="text-[11px] text-slate-500 border border-slate-200 bg-slate-50 rounded px-1.5 py-0.5">
                        قسم للعرض فقط
                      </span>
                    )}
                    {custom && (
                      <span className="text-[11px] font-medium text-amber-800 border border-amber-200 bg-amber-50 rounded px-1.5 py-0.5">
                        مخصص
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{section.description}</p>
                </div>

                <div
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 gap-0.5 shrink-0 self-start sm:self-center"
                  role="group"
                  aria-label={`صلاحية قسم ${section.label}`}
                >
                  <button
                    type="button"
                    aria-pressed={level === 'hidden'}
                    onClick={() => handleSetLevel(section.id, 'hidden')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      level === 'hidden'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>حجب</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canGrantView}
                    aria-pressed={level === 'view'}
                    title={canGrantView ? 'السماح بمشاهدة هذا القسم فقط' : 'لا يملك حسابك المستقل صلاحية مشاهدة هذا القسم'}
                    onClick={() => handleSetLevel(section.id, 'view')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                      !canGrantView
                        ? 'text-slate-300 cursor-not-allowed'
                        : level === 'view'
                        ? 'bg-sky-600 text-white shadow-xs cursor-pointer'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>مشاهدة</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canGrantEdit}
                    aria-pressed={level === 'edit'}
                    title={
                      !section.supportsEdit
                        ? 'هذا القسم للعرض فقط ولا يحتوي على عمليات تعديل'
                        : !canGrantEdit
                        ? 'لا يملك حسابك المستقل صلاحية تعديل هذا القسم'
                        : 'السماح بالعرض والإضافة والتعديل والاعتماد في هذا القسم'
                    }
                    onClick={() => handleSetLevel(section.id, 'edit')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                      !canGrantEdit
                        ? 'text-slate-300 cursor-not-allowed'
                        : level === 'edit'
                        ? 'bg-emerald-600 text-white shadow-xs cursor-pointer'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer'
                    }`}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2 text-[11px] text-slate-600">
          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>
            {allowedSet
              ? 'يمكنك منح المشرف الفرعي صلاحيات من ضمن صلاحيات حسابك المستقل فقط؛ ولا يمكنه إضافة مشرفين أو الوصول لأي حسابات أخرى.'
              : 'قسما «إدارة المشرفين» و«الإعدادات والنسخ» محجوبان تلقائياً عن المشرفين الفرعيين، بينما يمكن لصاحب الحساب المستقل إضافة مشرفين فرعيين داخل حسابه فقط.'}
          </span>
        </div>
      </div>

      {/* Collapsible Advanced Fine-Grained Permissions */}
      <div className="border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="w-full px-4 py-2.5 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-xs font-medium text-slate-700 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>
              صلاحيات تفصيلية متقدمة ({selectedNonAdminCount} من {totalAvailableCount})
            </span>
          </span>
          {showAdvanced ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
        </button>

        {showAdvanced && (
          <div className="p-3.5 bg-white border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-3">
            {SUB_SUPERVISOR_CATEGORIES.map((cat) => (
              <div key={cat.key} className="border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="text-xs font-bold text-slate-900">{cat.label}</div>
                <div className="space-y-1.5">
                  {SUB_SUPERVISOR_PERMS.filter((p) => p.category === cat.key).map((p) => {
                    const isAllowed = !allowedSet || allowedSet.has(p.key);
                    return (
                      <label
                        key={p.key}
                        className={`flex items-center gap-2 text-xs ${
                          isAllowed ? 'text-slate-700 cursor-pointer' : 'text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!isAllowed && !perms.includes(p.key)}
                          checked={perms.includes(p.key)}
                          onChange={() => handleTogglePerm(p.key)}
                        />
                        <span>{p.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const SupervisorsView: React.FC<SupervisorsViewProps> = ({ currentUser, onInspectBranch }) => {
  const isMainAdmin = currentUser.isSuperAdmin && currentUser.accountScope === 'shared_main';
  const isBranchAdmin = Boolean(currentUser.isBranchOwner && !currentUser.isSuperAdmin);
  const canCreate = isMainAdmin || isBranchAdmin;
  const canEditPerms = isMainAdmin || isBranchAdmin;
  const canToggle = isMainAdmin || isBranchAdmin;
  const canDelete = isMainAdmin || isBranchAdmin;

  const [users, setUsers] = useState<UserWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<AuthUser | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [password, setPassword] = useState('');
  const [mustChange, setMustChange] = useState(true);
  const [accountScope, setAccountScope] = useState<AccountScope>(isBranchAdmin ? 'isolated_branch' : 'shared_main');
  const [newPerms, setNewPerms] = useState<PermissionKey[]>([]);

  // Edit permissions form
  const [editPerms, setEditPerms] = useState<PermissionKey[]>([]);
  const [resetPassModal, setResetPassModal] = useState<AuthUser | null>(null);
  const [newResetPass, setNewResetPass] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<UserWithStats | null>(null);
  const [deleteBranchData, setDeleteBranchData] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setAccountScope(isBranchAdmin ? 'isolated_branch' : 'shared_main');
    void loadUsers();
  }, [currentUser.id, currentUser.workspaceId, isBranchAdmin]);



  const handleScopeChange = (scope: AccountScope) => {
    setAccountScope(scope);
    if (scope === 'isolated_branch') {
      // Remove global admin.* permissions if any were selected, and pre-suggest branch_full if empty
      const filtered = newPerms.filter((p) => !p.startsWith('admin.'));
      if (filtered.length === 0) {
        const tpl = ROLE_TEMPLATES.find((t) => t.id === 'branch_full');
        setNewPerms(tpl ? [...tpl.permissions] : []);
      } else {
        setNewPerms(filtered);
      }
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const effectiveScope: AccountScope = isBranchAdmin ? 'isolated_branch' : accountScope;
    const ownerPermSet = isBranchAdmin ? new Set<PermissionKey>(currentUser.permissions) : null;
    const safePerms = canEditPerms
      ? newPerms.filter((p) => !p.startsWith('admin.') && (!ownerPermSet || ownerPermSet.has(p)))
      : [];
    try {
      await api.createUser({
        username: username.trim(),
        fullName: fullName.trim(),
        contactInfo: contactInfo.trim(),
        password,
        mustChangePassword: mustChange,
        accountScope: effectiveScope,
        permissions: safePerms,
      });
      setShowCreate(false);
      setUsername('');
      setFullName('');
      setContactInfo('');
      setPassword('');
      setAccountScope(isBranchAdmin ? 'isolated_branch' : 'shared_main');
      setNewPerms([]);
      setNotice(
        isBranchAdmin
          ? 'تم إنشاء حساب المشرف الفرعي داخل حسابك المستقل بنجاح'
          : effectiveScope === 'isolated_branch'
          ? 'تم إنشاء حساب المشرف الفرعي المستقل تماماً بمحفظته المنفصلة بنجاح'
          : 'تم إنشاء حساب المشرف الفرعي على البيانات الرئيسية بنجاح'
      );
      await loadUsers();
    } catch (err: any) {
      setError(err.message || 'تعذر إنشاء الحساب');
    } finally {
      setBusy(false);
    }
  };

  const openPermEditor = (u: AuthUser) => {
    setSelectedUser(u);
    setEditPerms(u.permissions.filter((p) => !p.startsWith('admin.')));
    setError(null);
    setNotice(null);
  };

  const handleSavePermissions = async () => {
    if (!selectedUser) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const ownerPermSet = isBranchAdmin ? new Set<PermissionKey>(currentUser.permissions) : null;
    const safePerms = editPerms.filter((p) => !p.startsWith('admin.') && (!ownerPermSet || ownerPermSet.has(p)));
    try {
      await api.updateUserPermissions(selectedUser.id, safePerms);
      setSelectedUser(null);
      setNotice('تم تحديث صلاحيات المشرف وتطبيقها فوراً');
      await loadUsers();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ الصلاحيات');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (u: AuthUser) => {
    setError(null);
    setNotice(null);
    try {
      await api.updateUserStatus(u.id, !u.isActive);
      setNotice(u.isActive ? `تم إيقاف حساب ${u.username}` : `تم تفعيل حساب ${u.username}`);
      await loadUsers();
    } catch (err: any) {
      setError(err.message || 'تعذر تغيير حالة الحساب');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPassModal) return;
    setError(null);
    setBusy(true);
    try {
      await api.resetUserPassword(resetPassModal.id, newResetPass);
      setResetPassModal(null);
      setNewResetPass('');
      setNotice('تم إعادة تعيين كلمة المرور بنجاح');
    } catch (err: any) {
      setError(err.message || 'تعذر تحديث كلمة المرور');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const shouldWipeBranch = isMainAdmin && Boolean(deleteTarget.isBranchOwner) && deleteBranchData;
      await api.deleteUser(deleteTarget.id, shouldWipeBranch);
      const removedName = deleteTarget.username;
      setDeleteTarget(null);
      setDeleteBranchData(false);
      setNotice(`تم حذف المشرف (${removedName}) وإلغاء وصوله للنظام نهائياً`);
      await loadUsers();
    } catch (err: any) {
      setError(err.message || 'تعذر حذف المشرف');
    } finally {
      setBusy(false);
    }
  };



  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {isBranchAdmin ? 'إدارة المشرفين الفرعيين' : 'إدارة المشرفين الفرعيين والصلاحيات'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            {isBranchAdmin
              ? 'أضف مشرفين فرعيين للعمل داخل حسابك المستقل فقط مع تحديد صلاحيات المشاهدة أو التعديل لكل قسم، دون أي وصول لحسابات الآخرين. يمكن لكل مشرف تغيير كلمة مروره بالضغط على اسمه أعلى لوحة التحكم.'
              : 'يمكنك تحديد ما إذا كان المشرف الفرعي مطلعاً على بيانات الموقع الرئيسية بصلاحيات محدودة أو يمتلك حساباً فرعياً مستقلاً تماماً'}
          </p>
        </div>
        {canCreate && (
          <button
            onClick={() => {
              setShowCreate(!showCreate);
              setError(null);
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>إضافة مشرف فرعي جديد</span>
          </button>
        )}
      </div>

      {error && <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}
      {notice && <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}

      {showCreate && (
        <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <h3 className="text-base font-bold text-slate-900">إنشاء حساب مشرف فرعي جديد</h3>

          {/* Scope Mode Selection (Super Admin only) */}
          {isMainAdmin ? (
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">نطاق عمل المشرف الفرعي *</label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleScopeChange('shared_main')}
                  className={`text-right p-4 rounded-xl border transition-colors cursor-pointer ${
                    accountScope === 'shared_main'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Eye className="w-4 h-4 shrink-0" />
                    <span>مطلع على بيانات الموقع الرئيسية (تحت إشرافك)</span>
                  </div>
                  <p className={`text-xs mt-1.5 leading-relaxed ${accountScope === 'shared_main' ? 'text-slate-200' : 'text-slate-600'}`}>
                    يعمل على بيانات الموقع الرئيسية وفق الصلاحيات المحدودة التي تحددها له فقط (عرض أو تسجيل أو مراجعة).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleScopeChange('isolated_branch')}
                  className={`text-right p-4 rounded-xl border transition-colors cursor-pointer ${
                    accountScope === 'isolated_branch'
                      ? 'border-indigo-700 bg-indigo-700 text-white'
                      : 'border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Building2 className="w-4 h-4 shrink-0" />
                    <span>حساب فرعي مستقل تماماً (معزول كلياً)</span>
                  </div>
                  <p className={`text-xs mt-1.5 leading-relaxed ${accountScope === 'isolated_branch' ? 'text-indigo-100' : 'text-slate-600'}`}>
                    يُفتح له حساب مستقل بجميع حساباته وأمواله وإيداعاته ومصروفاته وأرباحه دون أي تداخل مع حساب المدير العام الأصلي.
                  </p>
                </button>
              </div>
            </div>
          ) : (
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>يُنشأ هذا المشرف الفرعي للعمل داخل حسابك المستقل فقط، ولن يتمكن من رؤية أي حسابات أو فروع أخرى.</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">اسم المشرف الكامل *</label>
              <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">اسم المستخدم للدخول (إنجليزي) *</label>
              <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">وسيلة التواصل (اختياري)</label>
              <input type="text" value={contactInfo} onChange={(e) => setContactInfo(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">كلمة المرور الأولية *</label>
              <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input id="must-chg" type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
            <label htmlFor="must-chg" className="text-xs text-slate-700">
              إلزام المشرف بتغيير كلمة المرور عند أول تسجيل دخول
            </label>
          </div>

          {canEditPerms && (
            <div className="border-t border-slate-200 pt-4">
              <SectionAccessMatrix
                perms={newPerms}
                onChange={setNewPerms}
                accountScope={isBranchAdmin ? 'isolated_branch' : accountScope}
                allowedPermissions={isBranchAdmin ? currentUser.permissions : undefined}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
              إلغاء
            </button>
            <button type="submit" disabled={busy} className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
              {busy ? 'جارٍ الإنشاء...' : 'حفظ حساب المشرف'}
            </button>
          </div>
        </form>
      )}

      {/* Users Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-4 py-3">اسم المشرف</th>
                <th className="text-right font-medium px-4 py-3">اسم المستخدم</th>
                <th className="text-right font-medium px-4 py-3">نوع النطاق</th>
                <th className="text-right font-medium px-4 py-3">{isBranchAdmin ? 'الصلاحيات' : 'الصلاحيات / ملخص الفرع'}</th>
                <th className="text-right font-medium px-4 py-3">آخر دخول</th>
                <th className="text-right font-medium px-4 py-3">الحالة</th>
                <th className="text-right font-medium px-4 py-3">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    جارٍ تحميل المشرفين...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {isBranchAdmin ? 'لم تقم بإضافة أي مشرف فرعي داخل حسابك بعد.' : 'لا توجد حسابات مشرفين مسجلة حالياً.'}
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.fullName}</div>
                      {u.contactInfo && <div className="text-xs text-slate-500">{u.contactInfo}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">{u.username}</td>
                    <td className="px-4 py-3 text-xs">
                      {u.isSuperAdmin ? (
                        <span className="font-bold text-slate-900">الحساب الأصلي للمدير العام</span>
                      ) : u.isBranchOwner ? (
                        <span className="font-semibold text-indigo-700">حساب فرعي مستقل تماماً</span>
                      ) : u.accountScope === 'isolated_branch' ? (
                        <div>
                          <div className="font-medium text-slate-800">مشرف فرعي</div>
                          <div className="text-[11px] text-slate-500">
                            {u.branchOwnerName ? `تابع لـ: ${u.branchOwnerName}` : 'داخل الحساب المستقل'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-700">مطلع على الرئيسي (محدود)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {u.isSuperAdmin ? (
                        <span className="font-bold text-indigo-700">صلاحيات كاملة</span>
                      ) : (() => {
                        const secSummary = summarizeSectionAccess(u.permissions);
                        return (
                          <div className="space-y-0.5 max-w-xs">
                            <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
                              <span className="text-emerald-700 font-medium">تعديل: {secSummary.editCount}</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-sky-700 font-medium">مشاهدة: {secSummary.viewCount}</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-rose-700 font-medium">محجوب: {secSummary.hiddenCount}</span>
                            </div>
                            {secSummary.hiddenCount === SECTION_ACCESS_CONFIG.length ? (
                              <div className="text-[11px] text-rose-600">جميع الأقسام محجوبة حالياً</div>
                            ) : secSummary.hiddenCount > 0 ? (
                              <div className="text-[11px] text-slate-500 leading-snug">
                                محجوب: <span className="text-rose-700">{secSummary.hiddenLabels.join('، ')}</span>
                              </div>
                            ) : null}
                            {u.isBranchOwner && u.branchStats && (
                              <div className="text-slate-500 font-mono-num pt-0.5">
                                {u.branchStats.walletCount} حساب · الرصيد المتاح بعد الخصومات:{' '}
                                <span className="text-teal-700 font-semibold">
                                  {formatPiasters(u.branchStats.netBalanceAfterProfitPiasters)}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{u.lastLoginCairo || 'لم يسجل دخول'}</td>
                    <td className="px-4 py-3 text-xs">
                      {u.isActive ? <span className="text-emerald-700 font-medium">نشط</span> : <span className="text-rose-700 font-medium">موقوف</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {isMainAdmin && u.isBranchOwner && onInspectBranch && (
                          <button
                            onClick={() => onInspectBranch(u)}
                            className="px-2.5 py-1 text-xs font-medium text-indigo-700 border border-indigo-200 hover:bg-indigo-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Building2 className="w-3.5 h-3.5" />
                            <span>استعراض الفرع</span>
                          </button>
                        )}
                        {!u.isSuperAdmin && canEditPerms && u.id !== currentUser.id && (
                          <button
                            onClick={() => openPermEditor(u)}
                            className="px-2.5 py-1 text-xs border border-slate-300 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Shield className="w-3.5 h-3.5" />
                            <span>الصلاحيات</span>
                          </button>
                        )}
                        {!u.isSuperAdmin && canToggle && u.id !== currentUser.id && (
                          <button
                            onClick={() => handleToggleStatus(u)}
                            className={`px-2.5 py-1 text-xs border rounded-lg inline-flex items-center gap-1 cursor-pointer ${
                              u.isActive ? 'border-rose-200 text-rose-700 hover:bg-rose-50' : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {u.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                            <span>{u.isActive ? 'إيقاف' : 'تفعيل'}</span>
                          </button>
                        )}
                        {isMainAdmin && canCreate && (
                          <button
                            onClick={() => {
                              setResetPassModal(u);
                              setNewResetPass('');
                            }}
                            className="px-2.5 py-1 text-xs border border-slate-300 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>كلمة المرور</span>
                          </button>
                        )}
                        {canDelete && !u.isSuperAdmin && u.id !== currentUser.id && (
                          <button
                            onClick={() => {
                              setDeleteTarget(u);
                              setDeleteBranchData(false);
                              setError(null);
                            }}
                            className="px-2.5 py-1 text-xs border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Permissions Modal */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  تعديل صلاحيات: {selectedUser.fullName} ({selectedUser.username})
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedUser.isBranchOwner
                    ? 'حساب فرعي مستقل تماماً — تطبق الصلاحيات داخل نطاق حسابه الفرعي فقط'
                    : selectedUser.accountScope === 'isolated_branch'
                    ? 'مشرف فرعي داخل الحساب المستقل — تطبق الصلاحيات داخل نطاق الحساب المستقل فقط'
                    : 'مشرف على بيانات الموقع الرئيسية — تطبق الصلاحيات فوراً'}
                </p>
              </div>
              <button onClick={() => setSelectedUser(null)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                إغلاق
              </button>
            </div>

            <SectionAccessMatrix
              key={selectedUser.id}
              perms={editPerms}
              onChange={setEditPerms}
              accountScope={selectedUser.accountScope}
              allowedPermissions={isBranchAdmin ? currentUser.permissions : undefined}
            />

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button onClick={() => setSelectedUser(null)} className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                إلغاء
              </button>
              <button onClick={handleSavePermissions} disabled={busy} className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
                {busy ? 'جارٍ الحفظ...' : 'حفظ الصلاحيات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPassModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleResetPassword} className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">إعادة تعيين كلمة المرور: {resetPassModal.username}</h3>
            <input
              type="password"
              required
              minLength={6}
              value={newResetPass}
              onChange={(e) => setNewResetPass(e.target.value)}
              placeholder="كلمة المرور الجديدة (6 أحرف على الأقل)"
              dir="ltr"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetPassModal(null)} className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                إلغاء
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
                حفظ كلمة المرور
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Supervisor Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700">تأكيد حذف المشرف</h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              هل أنت متأكد من حذف حساب المشرف{' '}
              <strong>
                {deleteTarget.fullName} ({deleteTarget.username})
              </strong>
              ؟ سيتم إلغاء صلاحية دخوله للنظام فوراً ولن يتمكن من الوصول إلى أي بيانات.
            </p>

            {isMainAdmin && deleteTarget.isBranchOwner && (
              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={deleteBranchData}
                  onChange={(e) => setDeleteBranchData(e.target.checked)}
                />
                <span>
                  حذف بيانات الفرع المستقل (المحافظ والعمليات والتسويات والمشرفين الفرعيين التابعين لهذا الفرع فقط) نهائياً أيضاً
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteBranchData(false);
                }}
                className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDeleteUser}
                className="px-5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {busy ? 'جارٍ الحذف...' : 'تأكيد الحذف النهائي'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
