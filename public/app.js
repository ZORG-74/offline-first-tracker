import {
  getAllTasks, putTask, deleteTaskLocal, replaceAllSyncedTasks,
  enqueueOp, getOutbox
} from './db.js';
import { syncOutbox, setLogger } from './sync.js';

// --- DOM ---
const networkStatus = document.getElementById('networkStatus');
const queueCount = document.getElementById('queueCount');
const syncBtn = document.getElementById('syncBtn');
const taskForm = document.getElementById('taskForm');
const taskTitle = document.getElementById('taskTitle');
const taskPriority = document.getElementById('taskPriority');
const taskList = document.getElementById('taskList');
const syncLog = document.getElementById('syncLog');

// --- Лог ---
function addLog(message) {
  const time = new Date().toLocaleTimeString();
  const li = document.createElement('li');
  li.textContent = `${time} — ${message}`;
  syncLog.prepend(li);
  // Ограничим 30 записями
  while (syncLog.children.length > 30) syncLog.removeChild(syncLog.lastChild);
}
setLogger(addLog);

// --- Сеть ---
function updateNetworkBadge() {
  if (navigator.onLine) {
    networkStatus.textContent = 'Онлайн';
    networkStatus.className = 'badge online';
  } else {
    networkStatus.textContent = 'Офлайн';
    networkStatus.className = 'badge offline';
  }
}
window.addEventListener('online', () => {
  updateNetworkBadge();
  addLog('Сеть восстановлена');
  triggerSync();
});
window.addEventListener('offline', () => {
  updateNetworkBadge();
  addLog('Сеть потеряна — работаем офлайн');
});
updateNetworkBadge();

// --- Очередь ---
async function updateQueueCounter() {
  const queue = await getOutbox();
  queueCount.textContent = `В очереди: ${queue.length}`;
}

// --- Рендер ---
async function renderTasks() {
  const tasks = await getAllTasks();
  tasks.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  taskList.innerHTML = '';
  tasks.forEach(task => {
    const li = document.createElement('li');
    li.className = `task-item ${task.done ? 'done' : ''}`;
    li.dataset.id = task.id;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(task.done);
    checkbox.addEventListener('change', () => toggleDone(task.id));

    const titleSpan = document.createElement('span');
    titleSpan.className = 'task-title';
    titleSpan.textContent = task.title;

    const statusBadge = document.createElement('span');
    statusBadge.className = `task-status ${task.syncStatus}`;
    statusBadge.textContent = task.syncStatus === 'synced' ? 'Синхронизировано' : 'Ожидает отправки';

    const main = document.createElement('div');
    main.className = 'task-main';
    main.appendChild(checkbox);
    main.appendChild(titleSpan);
    main.appendChild(statusBadge);

    const actions = document.createElement('div');
    actions.className = 'task-actions';
    const delBtn = document.createElement('button');
    delBtn.textContent = 'Удалить';
    delBtn.addEventListener('click', () => removeTask(task.id));
    actions.appendChild(delBtn);

    li.appendChild(main);
    li.appendChild(actions);
    taskList.appendChild(li);
  });
}

// --- Действия ---
async function addTask(e) {
  e.preventDefault();
  const title = taskTitle.value.trim();
  if (!title) return;

  const task = {
    id: crypto.randomUUID(),
    title,
    priority: taskPriority.value,
    done: false,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending'
  };

  await putTask(task);
  await enqueueOp({
    type: 'CREATE',
    taskId: task.id,
    payload: task,
    createdAt: Date.now(),
    retries: 0
  });

  addLog(`Офлайн: задача «${title}» добавлена в очередь (CREATE)`);
  taskForm.reset();
  await renderTasks();
  await updateQueueCounter();
  triggerSync();
}

async function toggleDone(id) {
  const tasks = await getAllTasks();
  const task = tasks.find(t => t.id === id);
  if (!task) return;

  task.done = !task.done;
  task.updatedAt = new Date().toISOString();
  task.syncStatus = 'pending';

  await putTask(task);
  await enqueueOp({
    type: 'UPDATE',
    taskId: task.id,
    payload: { title: task.title, done: task.done, priority: task.priority, updatedAt: task.updatedAt },
    createdAt: Date.now(),
    retries: 0
  });

  addLog(`Изменена задача «${task.title}» (UPDATE)`);
  await renderTasks();
  await updateQueueCounter();
  triggerSync();
}

async function removeTask(id) {
  const tasks = await getAllTasks();
  const task = tasks.find(t => t.id === id);
  if (!task) return;

  await deleteTaskLocal(id);
  await enqueueOp({
    type: 'DELETE',
    taskId: id,
    payload: null,
    createdAt: Date.now(),
    retries: 0
  });

  addLog(`Удалена задача «${task.title}» (DELETE)`);
  await renderTasks();
  await updateQueueCounter();
  triggerSync();
}

// --- Синхронизация ---
async function triggerSync() {
  if (!navigator.onLine) return;
  const result = await syncOutbox();
  if (!result.skipped) {
    await renderTasks();
    await updateQueueCounter();
  }
}

syncBtn.addEventListener('click', async () => {
  addLog('Ручной запуск синхронизации');
  await triggerSync();
});

// --- Загрузка с сервера ---
async function pullFromServer() {
  if (!navigator.onLine) return;
  try {
    const res = await fetch('/api/tasks');
    if (!res.ok) return;
    const serverTasks = await res.json();
    await replaceAllSyncedTasks(serverTasks);
    await renderTasks();
  } catch (err) {
    // игнорируем — работаем локально
  }
}

// --- Регистрация SW ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('/sw.js');
      addLog('Service Worker зарегистрирован');
    } catch (err) {
      addLog('Ошибка SW: ' + err.message);
    }
  });
}

// --- Старт ---
async function init() {
  await renderTasks();
  await updateQueueCounter();

  if (navigator.onLine) {
    await triggerSync();     // сначала отправляем накопленное
    await pullFromServer();  // потом подтягиваем серверные
  }
}

taskForm.addEventListener('submit', addTask);
init();