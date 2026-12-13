const $ = (id) => document.getElementById(id);
const TITLES = { hoje: "Hoje", semana: "Semana", mes: "Mês", feitas: "Feitas" };
const KIND_LABEL = { tarefa: "Tarefa", pendencia: "Pendência", compromisso: "Compromisso" };
const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

let view = "hoje";
let todayStr = "";
let monthCursor = null; // primeiro dia do mês mostrado no calendário (AAAA-MM-01)
let selectedDay = null; // dia escolhido no calendário
let editing = null; // tarefa aberta no editor

// ---------- datas (sempre strings AAAA-MM-DD, sem fuso) ----------

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekdayOf(iso) {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}

function dayLabel(iso, long = false) {
  if (iso === todayStr) return "Hoje";
  if (iso === addDays(todayStr, 1)) return "Amanhã";
  if (iso === addDays(todayStr, -1)) return "Ontem";
  const d = new Date(`${iso}T12:00:00Z`);
  const opts = long
    ? { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }
    : { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" };
  const s = d.toLocaleDateString("pt-BR", opts).replace(/\./g, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- API ----------

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { authorization: `Bearer ${localStorage.getItem("pw") || ""}`, ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    showLogin();
    throw new Error(data.error || "Senha incorreta");
  }
  if (!res.ok) throw new Error(data.error || "Erro de conexão");
  return data;
}

const getTasks = async (query) => {
  const data = await api(`/api/tasks?${query}`);
  todayStr = data.today;
  return data.tasks;
};

const patchTask = (id, body) =>
  api(`/api/tasks/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

// ---------- login ----------

function showLogin() {
  $("app").hidden = true;
  $("login").hidden = false;
  $("password").focus();
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  localStorage.setItem("pw", $("password").value);
  try {
    await api("/api/login", { method: "POST" });
    $("login-error").textContent = "";
    start();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
});

// ---------- visões ----------

async function load() {
  if (!todayStr) await getTasks("view=hoje"); // descobre o "hoje" do servidor
  $("calendar").hidden = view !== "mes";
  updateHint();
  if (view === "hoje") return loadToday();
  if (view === "semana") return loadWeek();
  if (view === "mes") return loadMonth();
  return loadDone();
}

async function loadToday() {
  const tasks = await getTasks("view=hoje");
  const late = tasks.filter((t) => !t.done && t.due_date < todayStr);
  const today = tasks.filter((t) => !(!t.done && t.due_date < todayStr));
  renderSections(
    [
      late.length && { title: "Atrasadas", tasks: late, late: true },
      { title: null, tasks: today, empty: "Nada pra hoje. Toque no microfone e fale o que precisa fazer." },
    ].filter(Boolean),
  );
}

async function loadWeek() {
  const end = addDays(todayStr, 6);
  const [week, open] = await Promise.all([
    getTasks(`view=periodo&from=${todayStr}&to=${end}`),
    getTasks("view=abertas"),
  ]);
  const sections = [];
  const late = open.filter((t) => t.due_date && t.due_date < todayStr);
  if (late.length) sections.push({ title: "Atrasadas", tasks: late, late: true });
  for (let i = 0; i < 7; i++) {
    const day = addDays(todayStr, i);
    sections.push({ title: dayLabel(day, true), tasks: week.filter((t) => t.due_date === day), empty: "—", day });
  }
  const later = open.filter((t) => t.due_date && t.due_date > end);
  if (later.length) sections.push({ title: "Mais pra frente", tasks: later });
  const noDate = open.filter((t) => !t.due_date);
  if (noDate.length) sections.push({ title: "Sem data", tasks: noDate });
  renderSections(sections);
}

async function loadMonth() {
  if (!monthCursor) monthCursor = todayStr.slice(0, 8) + "01";
  if (!selectedDay) selectedDay = todayStr;
  // grade de 6 semanas começando no domingo antes do dia 1
  const gridStart = addDays(monthCursor, -weekdayOf(monthCursor));
  const gridEnd = addDays(gridStart, 41);
  const tasks = await getTasks(`view=periodo&from=${gridStart}&to=${gridEnd}`);

  const [y, m] = monthCursor.split("-").map(Number);
  const title = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  $("cal-title").textContent = title.charAt(0).toUpperCase() + title.slice(1);

  const grid = $("cal-grid");
  const cells = WEEKDAYS.map((w) => {
    const el = document.createElement("span");
    el.className = "cal-wd";
    el.textContent = w;
    return el;
  });
  for (let i = 0; i < 42; i++) {
    const day = addDays(gridStart, i);
    const dayTasks = tasks.filter((t) => t.due_date === day);
    const open = dayTasks.filter((t) => !t.done).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cal-day";
    if (day.slice(0, 7) !== monthCursor.slice(0, 7)) btn.classList.add("other");
    if (day === todayStr) btn.classList.add("today");
    if (day === selectedDay) btn.classList.add("selected");
    if (open && day < todayStr) btn.classList.add("late");
    btn.setAttribute("aria-label", `${dayLabel(day, true)}${dayTasks.length ? `, ${dayTasks.length} itens` : ""}`);
    btn.setAttribute("aria-pressed", String(day === selectedDay));
    const num = document.createElement("span");
    num.textContent = Number(day.slice(8));
    btn.append(num);
    if (dayTasks.length) {
      const dot = document.createElement("span");
      dot.className = open ? "dot" : "dot done";
      dot.textContent = dayTasks.length > 1 ? dayTasks.length : "";
      btn.append(dot);
    }
    btn.addEventListener("click", () => {
      selectedDay = day;
      if (day.slice(0, 7) !== monthCursor.slice(0, 7)) monthCursor = day.slice(0, 8) + "01";
      load().catch((err) => flash(err.message, true));
    });
    cells.push(btn);
  }
  grid.replaceChildren(...cells);

  $("cal-day-title").textContent = dayLabel(selectedDay, true);
  renderSections([
    {
      title: null,
      tasks: tasks.filter((t) => t.due_date === selectedDay),
      empty: "Nada neste dia. Fale ou digite pra adicionar aqui.",
    },
  ]);
}

async function loadDone() {
  renderSections([{ title: null, tasks: await getTasks("view=feitas"), empty: "Nada concluído ainda." }]);
}

function shiftMonth(n) {
  const [y, m] = monthCursor.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  monthCursor = d.toISOString().slice(0, 10);
  selectedDay = monthCursor.slice(0, 7) === todayStr.slice(0, 7) ? todayStr : monthCursor;
  load().catch((err) => flash(err.message, true));
}
$("cal-prev").addEventListener("click", () => shiftMonth(-1));
$("cal-next").addEventListener("click", () => shiftMonth(1));

// O que você fala sem data vai pro dia aberto no calendário.
function targetDate() {
  return view === "mes" && selectedDay ? selectedDay : null;
}

function updateHint() {
  const d = targetDate();
  $("text-input").placeholder = d && d !== todayStr ? `Adicionar em ${dayLabel(d)}…` : "Ou digite aqui…";
}

// ---------- desenho da lista ----------

function renderSections(sections) {
  const list = $("list");
  const nodes = [];
  let total = 0;
  for (const s of sections) {
    if (s.title) {
      const h = document.createElement("h3");
      h.className = `section-title${s.late ? " late" : ""}`;
      h.textContent = s.title;
      nodes.push(h);
    }
    if (s.tasks.length) {
      const ul = document.createElement("ul");
      ul.append(...s.tasks.map((t) => renderTask(t, { showDate: !s.day && view !== "mes" })));
      nodes.push(ul);
      total += s.tasks.length;
    } else if (s.empty) {
      const p = document.createElement("p");
      p.className = s.title ? "section-empty" : "empty";
      p.textContent = s.empty;
      nodes.push(p);
    }
  }
  list.replaceChildren(...nodes);
  $("empty").hidden = true;
  return total;
}

function renderTask(t, { showDate }) {
  const li = document.createElement("li");
  li.className = `task${t.done ? " done" : ""}`;

  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = !!t.done;
  check.setAttribute("aria-label", `Concluir: ${t.title}`);
  check.addEventListener("change", async () => {
    li.classList.toggle("done", check.checked);
    try {
      await patchTask(t.id, { done: check.checked });
      if (view === "feitas") setTimeout(load, 400);
    } catch (err) {
      check.checked = !check.checked;
      li.classList.toggle("done", check.checked);
      flash(err.message, true);
    }
  });

  const body = document.createElement("button");
  body.type = "button";
  body.className = "task-body";
  body.setAttribute("aria-label", `Editar: ${t.title}`);
  const title = document.createElement("span");
  title.className = "task-title";
  title.textContent = t.title;
  const meta = document.createElement("span");
  meta.className = "task-meta";
  const parts = [];
  if (t.due_time) parts.push(t.due_time);
  if (showDate && t.due_date && t.due_date !== todayStr) parts.push(dayLabel(t.due_date));
  parts.push(KIND_LABEL[t.kind] || "Tarefa");
  if (t.notes) parts.push(t.notes);
  meta.textContent = parts.join(" · ");
  if (!t.done && t.due_date && t.due_date < todayStr) meta.classList.add("late");
  body.append(title, meta);
  body.addEventListener("click", () => openEditor(t));

  li.append(check, body);
  return li;
}

// ---------- editor ----------

function openEditor(t) {
  editing = t;
  $("edit-title").value = t.title;
  $("edit-date").value = t.due_date || "";
  $("edit-time").value = t.due_time || "";
  $("edit-kind").value = t.kind;
  $("edit").showModal();
}

$("edit-cancel").addEventListener("click", () => $("edit").close());

$("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const t = editing;
  $("edit").close();
  try {
    await patchTask(t.id, {
      title: $("edit-title").value,
      due_date: $("edit-date").value || null,
      due_time: $("edit-time").value || null,
      kind: $("edit-kind").value,
    });
    await load();
  } catch (err) {
    flash(err.message, true);
  }
});

$("edit-delete").addEventListener("click", async () => {
  const t = editing;
  if (!confirm(`Apagar "${t.title}"?`)) return;
  $("edit").close();
  try {
    await api(`/api/tasks/${t.id}`, { method: "DELETE" });
    await load();
  } catch (err) {
    flash(err.message, true);
  }
});

// ---------- abas ----------

document.querySelectorAll(".tabs button").forEach((btn) => {
  btn.addEventListener("click", () => {
    view = btn.dataset.view;
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    $("title").textContent = TITLES[view];
    $("feedback").hidden = true;
    load().catch((err) => flash(err.message, true));
  });
});

// ---------- resultado de áudio/texto ----------

function flash(message, isError = false) {
  const fb = $("feedback");
  fb.hidden = false;
  fb.className = `feedback${isError ? " error" : ""}`;
  fb.textContent = message;
}

function showResult({ text, created }) {
  const fb = $("feedback");
  fb.hidden = false;
  fb.className = "feedback";
  const heard = document.createElement("p");
  heard.className = "heard";
  heard.textContent = `“${text}”`;
  const summary = document.createElement("p");
  summary.textContent = created.length
    ? `Adicionei: ${created
        .map((c) => c.title + (c.due_date ? ` (${dayLabel(c.due_date)}${c.due_time ? ` ${c.due_time}` : ""})` : ""))
        .join(", ")}`
    : "Não achei nenhuma tarefa nisso.";
  fb.replaceChildren(heard, summary);
}

async function send(path, body, headers) {
  setBusy(true);
  flash("Entendendo…");
  const date = targetDate();
  try {
    showResult(await api(date ? `${path}?date=${date}` : path, { method: "POST", body, headers }));
    await load();
  } catch (err) {
    flash(err.message, true);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  $("mic").disabled = busy;
  $("text-input").disabled = busy;
}

$("text-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("text-input").value.trim();
  if (!text) return;
  $("text-input").value = "";
  send("/api/text", JSON.stringify({ text }), { "content-type": "application/json" });
});

// ---------- gravação: toque pra começar, toque de novo pra enviar ----------

let recorder = null;
let timer = null;

$("mic").addEventListener("click", async () => {
  if (recorder) return recorder.stop();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return flash("Sem acesso ao microfone. Libere a permissão no navegador.", true);
  }
  const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(timer);
    $("mic").classList.remove("recording");
    $("mic").setAttribute("aria-label", "Gravar áudio");
    $("mic-timer").hidden = true;
    const blob = new Blob(chunks, { type: recorder.mimeType });
    recorder = null;
    if (blob.size < 1000) return flash("Áudio curto demais.", true);
    send("/api/voice", blob, { "content-type": blob.type || "application/octet-stream" });
  };
  recorder.start();
  $("mic").classList.add("recording");
  $("mic").setAttribute("aria-label", "Parar e enviar");
  const started = Date.now();
  $("mic-timer").hidden = false;
  $("mic-timer").textContent = "0:00";
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $("mic-timer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (s >= 180) recorder?.stop(); // limite de 3 minutos
  }, 250);
  flash("Gravando… toque de novo pra enviar.");
});

// ---------- início ----------

function start() {
  $("login").hidden = true;
  $("app").hidden = false;
  load().catch((err) => flash(err.message, true));
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !$("app").hidden) load().catch(() => {});
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

if (localStorage.getItem("pw")) start();
else showLogin();
