import type { PermissionKey } from './permissions.ts';
import type { AuthUser } from './types.ts';

export function userHasPermission(user: AuthUser | null | undefined, perm: PermissionKey): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  return user.permissions.includes(perm);
}
