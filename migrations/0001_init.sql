CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'tarefa' CHECK (kind IN ('tarefa', 'pendencia', 'compromisso')),
  due_date TEXT,           -- AAAA-MM-DD, ou NULL se não tem data
  due_time TEXT,           -- HH:MM, ou NULL
  notes TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  source TEXT,             -- o que você falou/digitou, pra conferir depois
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX tasks_open ON tasks (done, due_date);
