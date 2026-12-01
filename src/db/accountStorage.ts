let accountId: string | null = null;

export function setStorageAccount(id: string) {
  if (accountId && accountId !== id) throw new Error('Reload before switching accounts.');
  accountId = id;
}

export function getStorageAccount() {
  return accountId;
}

export function readAccountValue(key: string) {
  try {
    return accountId ? window.localStorage.getItem(`win10_account:${accountId}:${key}`) : null;
  } catch {
    return null;
  }
}

export function writeAccountValue(key: string, value: string | null) {
  if (!accountId) return;
  const scopedKey = `win10_account:${accountId}:${key}`;
  if (value === null) window.localStorage.removeItem(scopedKey);
  else window.localStorage.setItem(scopedKey, value);
}
