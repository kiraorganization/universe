/**
 * The owner's mode.
 *
 * Every destructive or editorial control (delete a work, edit its data, publish,
 * import, change a rating) is absent from the page unless this mode is on. It is
 * off on a fresh visit, and it is turned on by typing the owner's key once; the
 * answer is kept in localStorage so the owner does not type it again.
 *
 * The key itself is never stored: only its SHA-256 hash is compared, so reading
 * the code does not hand anyone the key.
 */
const ADMIN_KEY = 'kira:admin';
const ADMIN_HASH = '8197652c4c42aa0dfb1980f0ee305aa8c8c6220fb85f4d26667b274fe1784b0c';

const sha256 = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

export function isAdmin(): boolean {
  try {
    return localStorage.getItem(ADMIN_KEY) === 'on';
  } catch {
    return false;
  }
}

export async function unlockAdmin(key: string): Promise<boolean> {
  const hash = await sha256(key.trim());
  if (hash !== ADMIN_HASH) return false;
  try {
    localStorage.setItem(ADMIN_KEY, 'on');
  } catch {
    return false;
  }
  return true;
}

export function lockAdmin(): void {
  try {
    localStorage.removeItem(ADMIN_KEY);
  } catch {
    /* nothing to clear */
  }
}
