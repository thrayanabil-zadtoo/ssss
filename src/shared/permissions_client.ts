import { FROZEN_STATS_PERMISSION_KEYS, type PermissionKey } from './permissions.ts';
import type { AuthUser } from './types.ts';

export function userHasPermission(user: AuthUser | null | undefined, perm: PermissionKey): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  return user.permissions.includes(perm);
}

export function hasAnyFrozenStatsPermission(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  return FROZEN_STATS_PERMISSION_KEYS.some((perm) => user.permissions.includes(perm));
}
