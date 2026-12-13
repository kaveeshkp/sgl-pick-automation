const KEY = 'efl-remembered-email-v1';
const LIFETIME = 30 * 24 * 60 * 60 * 1000;
type EmailStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function readRememberedEmail(storage: EmailStore, now = Date.now()): string {
  try {
    const value = JSON.parse(storage.getItem(KEY) || 'null');
    if (value && typeof value.email === 'string' && value.email.length <= 254 && value.email.includes('@') &&
        Number.isFinite(value.expiresAt) && value.expiresAt > now && value.expiresAt <= now + LIFETIME) return value.email;
    storage.removeItem(KEY);
  } catch { /* Disabled storage must not prevent sign-in. */ }
  return '';
}
export function rememberEmail(storage: EmailStore, email: string, enabled: boolean): void {
  try {
    const value = email.trim();
    if (enabled && value.length <= 254 && value.includes('@'))
      storage.setItem(KEY, JSON.stringify({email: value, expiresAt: Date.now() + LIFETIME}));
    else storage.removeItem(KEY);
  } catch { /* Browser privacy settings may prevent local persistence. */ }
}
export function browserRememberedEmail(): string {
  try { return readRememberedEmail(window.localStorage); } catch { return ''; }
}
export function rememberBrowserEmail(email: string, enabled: boolean): void {
  try { rememberEmail(window.localStorage, email, enabled); } catch { /* Storage unavailable. */ }
}
