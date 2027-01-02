import { ROLE_PERMISSIONS } from '../types';
import { canLoadCollection } from './governance.mjs';

// A-19: a collection is loaded (and cached/realtime-subscribed) only when
// the signed-in user may view it directly or through a screen that
// legitimately aggregates it (reports / manager dashboard / approvals).
export const canLoad = (user: any, permissions: string[]) =>
  canLoadCollection(user, permissions, ROLE_PERMISSIONS);
export const gateModules = <T extends { collection: string }>(
  user: any, entries: (T & { permissions: string[] })[],
): T[] => entries.filter(e => canLoad(user, e.permissions))
  .map(({ permissions: _permissions, ...rest }) => rest as unknown as T);
