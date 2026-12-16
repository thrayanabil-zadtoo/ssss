import React, { useEffect, useState } from 'react';
import { Building2, Eye, KeyRound, Shield, Trash2, UserCheck, UserPlus, UserX } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatPiasters } from '../shared/money.ts';
import { PERMISSIONS, ROLE_TEMPLATES, type PermissionCategory, type PermissionKey } from '../shared/permissions.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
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

const CATEGORIES: { key: PermissionCategory; label: string }[] = [
  { key: 'view', label: '1. صلاحيات الاطلاع' },
  { key: 'operations', label: '2. صلاحيات العمليات' },
  { key: 'finance', label: '3. صلاحيات الإدارة المالية الحساسة' },
  { key: 'admin', label: '4. صلاحيات الإدارة' },
];

export const SupervisorsView: React.FC<SupervisorsViewProps> = ({ currentUser, onInspectBranch }) => {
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
  const [accountScope, setAccountScope] = useState<AccountScope>('shared_main');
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

  const canCreate = userHasPermission(currentUser, 'admin.users.create');
  const canEditPerms = userHasPermission(currentUser, 'admin.users.permissions');
  const canToggle = userHasPermission(currentUser, 'admin.users.toggle');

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
    loadUsers();
  }, []);

  const togglePerm = (list: PermissionKey[], perm: PermissionKey, setter: (p: PermissionKey[]) => void) => {
    if (list.includes(perm)) {
      setter(list.filter((p) => p !== perm));
    } else {
      setter([...list, perm]);
    }
  };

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
    try {
      await api.createUser({
        username: username.trim(),
        fullName: fullName.trim(),
        contactInfo: contactInfo.trim(),
        password,
        mustChangePassword: mustChange,
        accountScope,
        permissions: canEditPerms ? newPerms : [],
      });
      setShowCreate(false);
      setUsername('');
      setFullName('');
      setContactInfo('');
      setPassword('');
      setAccountScope('shared_main');
      setNewPerms([]);
      setNotice(
        accountScope === 'isolated_branch'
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
    setEditPerms([...u.permissions]);
    setError(null);
    setNotice(null);
  };

  const handleSavePermissions = async () => {
    if (!selectedUser) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.updateUserPermissions(selectedUser.id, editPerms);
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
      await api.deleteUser(deleteTarget.id, deleteBranchData);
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

  const visibleCategoriesForCreate = accountScope === 'isolated_branch' ? CATEGORIES.filter((c) => c.key !== 'admin') : CATEGORIES;
  const visibleCategoriesForEdit =
    selectedUser?.accountScope === 'isolated_branch' ? CATEGORIES.filter((c) => c.key !== 'admin') : CATEGORIES;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">إدارة المشرفين الفرعيين والصلاحيات</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            يمكنك تحديد ما إذا كان المشرف الفرعي مطلعاً على بيانات الموقع الرئيسية بصلاحيات محدودة أو يمتلك حساباً فرعياً مستقلاً تماماً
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

          {/* Scope Mode Selection */}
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
            <div className="border-t border-slate-200 pt-4 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">مجموعات صلاحيات جاهزة (اختياري — قابلة للتعديل يدوياً)</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setNewPerms([])}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    بدون صلاحيات
                  </button>
                  {ROLE_TEMPLATES.filter((t) => accountScope === 'isolated_branch' || t.id !== 'branch_full').map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setNewPerms([...tpl.permissions])}
                      className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      title={tpl.description}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleCategoriesForCreate.map((cat) => (
                  <div key={cat.key} className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                    <div className="text-xs font-bold text-slate-900">{cat.label}</div>
                    <div className="space-y-1.5">
                      {PERMISSIONS.filter((p) => p.category === cat.key).map((p) => (
                        <label key={p.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newPerms.includes(p.key)}
                            onChange={() => togglePerm(newPerms, p.key, setNewPerms)}
                          />
                          <span>{p.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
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
                <th className="text-right font-medium px-4 py-3">الصلاحيات / ملخص الفرع</th>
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
                      ) : u.accountScope === 'isolated_branch' ? (
                        <span className="font-semibold text-indigo-700">حساب فرعي مستقل تماماً</span>
                      ) : (
                        <span className="text-slate-700">مطلع على الرئيسي (محدود)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {u.isSuperAdmin ? (
                        <span className="font-bold text-indigo-700">صلاحيات كاملة</span>
                      ) : (
                        <div>
                          <div className="text-slate-700">{u.permissions.length} صلاحية مفعلة</div>
                          {u.accountScope === 'isolated_branch' && u.branchStats && (
                            <div className="text-slate-500 font-mono-num mt-0.5">
                              {u.branchStats.walletCount} حساب · الرصيد الدفتري: {formatPiasters(u.branchStats.bookBalancePiasters)} · الصافي بعد العمولة:{' '}
                              <span className="text-teal-700 font-semibold">
                                {formatPiasters(u.branchStats.netBalanceAfterProfitPiasters)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{u.lastLoginCairo || 'لم يسجل دخول'}</td>
                    <td className="px-4 py-3 text-xs">
                      {u.isActive ? <span className="text-emerald-700 font-medium">نشط</span> : <span className="text-rose-700 font-medium">موقوف</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {currentUser.isSuperAdmin && u.accountScope === 'isolated_branch' && onInspectBranch && (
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
                        {(currentUser.isSuperAdmin || !u.isSuperAdmin) && canCreate && (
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
                        {currentUser.isSuperAdmin && !u.isSuperAdmin && u.id !== currentUser.id && (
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
                  {selectedUser.accountScope === 'isolated_branch'
                    ? 'حساب فرعي مستقل تماماً — تطبق الصلاحيات داخل نطاق حسابه الفرعي فقط'
                    : 'مشرف على بيانات الموقع الرئيسية — تطبق الصلاحيات فوراً'}
                </p>
              </div>
              <button onClick={() => setSelectedUser(null)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                إغلاق
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setEditPerms([])} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                إلغاء جميع الصلاحيات
              </button>
              {ROLE_TEMPLATES.filter((t) => selectedUser.accountScope === 'isolated_branch' || t.id !== 'branch_full').map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setEditPerms([...tpl.permissions])}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleCategoriesForEdit.map((cat) => (
                <div key={cat.key} className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="text-xs font-bold text-slate-900">{cat.label}</div>
                  <div className="space-y-1.5">
                    {PERMISSIONS.filter((p) => p.category === cat.key).map((p) => (
                      <label key={p.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editPerms.includes(p.key)}
                          onChange={() => togglePerm(editPerms, p.key, setEditPerms)}
                        />
                        <span>{p.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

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

            {deleteTarget.accountScope === 'isolated_branch' && (
              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={deleteBranchData}
                  onChange={(e) => setDeleteBranchData(e.target.checked)}
                />
                <span>
                  حذف بيانات الفرع المستقل (المحافظ والعمليات والتسويات الخاصة بهذا الفرع) نهائياً أيضاً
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
