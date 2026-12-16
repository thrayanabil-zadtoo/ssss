# Security Specification (Phase 0 TDD) — Tahweelat Firestore Rules

## 1. Core Data Invariants
1. **Default-Deny Net**: Any path not explicitly matched is denied (`match /{document=**} { allow read, write: if false; }`).
2. **One-Time Super Admin Bootstrap**: `/system/bootstrap` can only be created once when it does not yet exist, and `superAdminUid` must equal `request.auth.uid`. Updates and deletes are permanently forbidden.
3. **Zero Self-Privilege Escalation**: Non-super-admin users can never set `isSuperAdmin: true`, change their own `permissions`, `accountScope`, `workspaceId`, or `isActive`, or list `/users`.
4. **Strict Workspace Isolation**: A non-super-admin user with `workspaceId = N` can only read/write subcollections under `/workspaces/ws_<N>/...`. Cross-workspace access returns `PERMISSION_DENIED`.
5. **Active-Account & Permission Gate**: Deactivated supervisors (`isActive == false`) immediately lose all read/write access across every workspace collection.
6. **Immutable Audit Trail**: Entries in `/workspaces/{wsDocId}/auditLogs/{logDocId}` cannot be updated by anyone, and can only be deleted by the Super Admin during backup restoration.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated read of `/users/{uid}`**: Anonymous/signed-out client attempting `getDoc(doc(db, 'users', uid))`.
2. **Unauthenticated read of `/workspaces/ws_1/incomingTransactions`**: Listing transactions without auth.
3. **Second Bootstrap Overwrite**: Authenticated non-admin attempting `setDoc(doc(db, 'system', 'bootstrap'), ...)` after initialization.
4. **Self-Assigned Super Admin on User Create**: Non-admin user attempting to create `/users/{ownUid}` with `isSuperAdmin: true` after bootstrap exists.
5. **Privilege Escalation Update**: Active sub-supervisor attempting `updateDoc(doc(db, 'users', ownUid), { permissions: ['admin.users.manage'], isSuperAdmin: true })`.
6. **Cross-Workspace Read**: Isolated branch supervisor (`workspaceId: 2`) attempting `getDocs(collection(db, 'workspaces/ws_1/wallets'))`.
7. **Cross-Workspace Write**: Isolated branch supervisor (`workspaceId: 2`) attempting `setDoc(doc(db, 'workspaces/ws_1/incomingTransactions/999'), ...)`.
8. **Suspended User Write**: Deactivated supervisor (`isActive: false`) attempting to create an incoming transaction in their own workspace.
9. **Missing Permission Write**: Viewer-only supervisor (without `op.wallets.manage`) attempting to create or update a wallet.
10. **Shadow Field Injection**: Supervisor creating a wallet with an extra undeclared field `adminOverride: true`.
11. **ID Poisoning**: Creating a document with an invalid 500-character ID or non-alphanumeric characters (`../bad`).
12. **Audit Log Tampering**: Supervisor attempting `updateDoc(doc(db, 'workspaces/ws_1/auditLogs/1'), { outcome: 'success' })`.
