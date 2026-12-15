const DB_NAME = 'offline-tracker-db';
const DB_VERSION = 1;

export function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('tasks')) {
        db.createObjectStore('tasks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'opId', autoIncrement: true });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function runStore(storeName, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = action(store);

    let result;
    if (req) {
      req.onsuccess = () => { result = req.result; };
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || (req && req.error));
  });
}

// --- tasks ---
export function getAllTasks() {
  return runStore('tasks', 'readonly', (store) => store.getAll());
}

export function putTask(task) {
  return runStore('tasks', 'readwrite', (store) => store.put(task));
}

export function deleteTaskLocal(id) {
  return runStore('tasks', 'readwrite', (store) => store.delete(id));
}

export function replaceAllSyncedTasks(serverTasks) {
  // Полностью заменяем только синхронизированные записи, НЕ трогая pending.
  return new Promise(async (resolve, reject) => {
    try {
      const db = await openDB();
      const tx = db.transaction(['tasks'], 'readwrite');
      const store = tx.objectStore('tasks');

      // Сначала соберём локальные pending
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const localPending = (getAllReq.result || []).filter(t => t.syncStatus === 'pending');
        const pendingIds = new Set(localPending.map(t => t.id));

        // Удаляем всё, что не pending
        const clearReq = store.openCursor();
        clearReq.onsuccess = () => {
          const cursor = clearReq.result;
          if (cursor) {
            if (cursor.value.syncStatus !== 'pending') {
              store.delete(cursor.value.id);
            }
            cursor.continue();
          }
        };

        // Добавляем серверные, которых нет в pending
        serverTasks.forEach(t => {
          if (!pendingIds.has(t.id)) {
            store.put({ ...t, syncStatus: 'synced' });
          }
        });
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    } catch (err) {
      reject(err);
    }
  });
}

// --- outbox ---
export function enqueueOp(op) {
  return runStore('outbox', 'readwrite', (store) => store.add(op));
}

export function getOutbox() {
  return runStore('outbox', 'readonly', (store) => store.getAll());
}

export function removeOp(opId) {
  return runStore('outbox', 'readwrite', (store) => store.delete(opId));
}

export function updateOp(op) {
  return runStore('outbox', 'readwrite', (store) => store.put(op));
}