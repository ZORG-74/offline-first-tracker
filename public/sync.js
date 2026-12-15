import {
  getOutbox, removeOp, updateOp, putTask, getAllTasks
} from './db.js';

let isSyncing = false;
let onLog = null;

export function setLogger(fn) {
  onLog = fn;
}

function log(message) {
  if (onLog) onLog(message);
}

async function sendOperation(op) {
  const { type, taskId, payload } = op;

  try {
    let res;
    if (type === 'CREATE') {
      res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } else if (type === 'UPDATE') {
      res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } else if (type === 'DELETE') {
      res = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
    } else {
      return { ok: false, retryable: false };
    }

    if (res.status >= 200 && res.status < 300) {
      return { ok: true };
    }
    if (res.status >= 500) {
      return { ok: false, retryable: true };
    }
    // 4xx — логическая ошибка; не блокируем очередь
    return { ok: false, retryable: false };
  } catch (err) {
    // Сетевая ошибка
    return { ok: false, retryable: true };
  }
}

export async function syncOutbox() {
  if (isSyncing) return { skipped: true, reason: 'already-syncing' };
  if (!navigator.onLine) {
    log('Офлайн: синхронизация пропущена');
    return { skipped: true, reason: 'offline' };
  }

  isSyncing = true;
  let sent = 0;
  let errors = 0;

  try {
    const queue = await getOutbox();
    if (queue.length === 0) {
      return { sent: 0, errors: 0 };
    }

    for (const op of queue) {
      const result = await sendOperation(op);

      if (result.ok) {
        await removeOp(op.opId);
        sent++;

        // Обновляем локальную задачу на synced, если она ещё существует
        if (op.type !== 'DELETE') {
          const tasks = await getAllTasks();
          const task = tasks.find(t => t.id === op.taskId);
          if (task && task.syncStatus === 'pending') {
            task.syncStatus = 'synced';
            await putTask(task);
          }
        }
      } else if (result.retryable) {
        // Сетевая/5xx ошибка: увеличиваем retries и прерываем FIFO-цикл
        op.retries = (op.retries || 0) + 1;
        op.lastAttemptAt = Date.now();
        await updateOp(op);
        errors++;
        break; // Не отправляем остальные — порядок FIFO важнее
      } else {
        // Логическая ошибка (404, 400) — считаем операцию «обработанной»
        await removeOp(op.opId);
        errors++;
      }
    }
  } finally {
    isSyncing = false;
    log(`Синхронизация: отправлено ${sent}, ошибок ${errors}`);
  }

  return { sent, errors };
}