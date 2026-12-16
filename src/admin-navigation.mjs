export const ADMIN_STORE_VISIT_KEY = 'titaniumvonixx.adminVisitStore.v1';
export const ADMIN_LOGIN_INTENT_KEY = 'titaniumvonixx.adminLoginIntent.v1';

export function shouldRedirectAdminAfterAuth({ isAdmin, loginIntent, visitingStore }) {
  return isAdmin === true && loginIntent === true && visitingStore !== true;
}
