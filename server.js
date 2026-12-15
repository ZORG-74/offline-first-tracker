const express = require('express');
const path = require('path');
const fs = require('fs/promises');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// --- Хранилище ---
let tasks = [];

async function loadTasks() {
  try {
    const raw = await fs.readFile(TASKS_FILE, 'utf-8');
    tasks = JSON.parse(raw);
  } catch {
    tasks = [];
  }
}

async function saveTasks() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2));
}

// --- API ---
app.get('/api/tasks', (req, res) => {
  res.json(tasks);
});

app.post('/api/tasks', async (req, res) => {
  const { id, title, priority, done, updatedAt } = req.body || {};
  if (!id || !title) {
    return res.status(400).json({ error: 'id и title обязательны' });
  }

  // Идемпотентность: если задача с таким id уже есть — возвращаем её
  const existing = tasks.find(t => t.id === id);
  if (existing) {
    return res.status(200).json(existing);
  }

  const task = {
    id,
    title,
    priority: priority || 'normal',
    done: Boolean(done),
    updatedAt: updatedAt || new Date().toISOString()
  };
  tasks.push(task);
  await saveTasks();
  res.status(201).json(task);
});

app.patch('/api/tasks/:id', async (req, res) => {
  const task = tasks.find(t => t.id === req.params.id);
  if (!task) {
    return res.status(404).json({ error: 'Задача не найдена' });
  }
  const { title, done, priority, updatedAt } = req.body || {};
  if (title !== undefined) task.title = title;
  if (done !== undefined) task.done = Boolean(done);
  if (priority !== undefined) task.priority = priority;
  task.updatedAt = updatedAt || new Date().toISOString();
  await saveTasks();
  res.json(task);
});

app.delete('/api/tasks/:id', async (req, res) => {
  const index = tasks.findIndex(t => t.id === req.params.id);
  if (index === -1) {
    // Идемпотентно: уже удалено
    return res.status(204).end();
  }
  tasks.splice(index, 1);
  await saveTasks();
  res.status(204).end();
});

(async () => {
  await loadTasks();
  app.listen(PORT, () => {
    console.log(`Сервер запущен: http://localhost:${PORT}`);
  });
})();