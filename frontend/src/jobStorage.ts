// Files stay in this browser's IndexedDB; they are not sent to another service.
export async function readSaved<T>(key: string): Promise<T | undefined> {
  return access<T>(key);
}
export async function writeSaved(key: string, value: unknown): Promise<void> {
  await access(key, value, true);
}
async function access<T>(key: string, value?: unknown, write = false): Promise<T | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('sgl-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('saved');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction('saved', write ? 'readwrite' : 'readonly');
      const request = write ? tx.objectStore('saved').put(value, key) : tx.objectStore('saved').get(key);
      tx.oncomplete = () => resolve(write ? undefined : request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export type JobFileRole = 'request' | 'inventory' | 'master' | 'outbound' | 'allocation' | 'final';
export type JobHistoryEntry = {
  flow?: 'sales_order' | 'barcode' | 'month_end';
  id: string; jobId: string; route: string; createdAt: string; updatedAt: string;
  status: 'outbound' | 'final'; files: Partial<Record<JobFileRole, {key: string; name: string; size: number}>>;
};
export const historyKey = (owner: string) => `job-history:${owner}`;

// File content is stored once per operator, even when several jobs use the same inventory.
// History and its files commit together; a failed quota write leaves the old history intact.
export async function saveJobHistory(owner: string, info: {jobId: string; route: string; flow?:'sales_order'|'barcode'|'month_end'},
  files: Partial<Record<JobFileRole, File>> & {outbound: File}): Promise<void> {
  const hashed = await Promise.all(Object.entries(files).filter(([, file]) => !!file).map(async ([role, file]) => {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    return {role: role as JobFileRole, file, hash, key: `job-file:${owner}:${hash}`};
  }));
  const id = `${info.flow||'sales_order'}:${hashed.find(f => f.role === 'outbound')!.hash}`;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('sgl-workspace', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('saved');
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('saved', 'readwrite');
      const store = tx.objectStore('saved');
      const get = store.get(historyKey(owner));
      get.onsuccess = () => {
        const previous: JobHistoryEntry[] = get.result || [];
        const existing = previous.find(j => j.id === id);
        const now = new Date().toISOString();
        const entry: JobHistoryEntry = {id, flow:info.flow||existing?.flow||'sales_order', jobId: info.jobId || existing?.jobId || '', route: info.route || existing?.route || '',
          createdAt: existing?.createdAt || now, updatedAt: now, status: files.final ? 'final' : existing?.status || 'outbound', files: {...existing?.files}};
        for (const f of hashed) {
          entry.files[f.role] = {key: f.key, name: f.file.name, size: f.file.size};
          store.put(f.file, f.key);
        }
        const next = [entry, ...previous.filter(j => j.id !== id)].slice(0, 10);
        const retained = new Set(next.flatMap(j => Object.values(j.files).map(f => f.key)));
        for (const j of previous) for (const f of Object.values(j.files)) if (!retained.has(f.key)) store.delete(f.key);
        store.put(next, historyKey(owner));
      };
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
