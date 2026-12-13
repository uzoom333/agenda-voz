const $ = (id) => document.getElementById(id);
const TITLES = { hoje: "Hoje", abertas: "Abertas", feitas: "Feitas" };
const EMPTY = {
  hoje: "Nada pra hoje. Toque no microfone e fale o que precisa fazer.",
  abertas: "Nenhuma tarefa aberta.",
  feitas: "Nada concluído ainda.",
};
const KIND_LABEL = { tarefa: "Tarefa", pendencia: "Pendência", compromisso: "Compromisso" };

let view = "hoje";
let todayStr = "";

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

// ---------- lista ----------

async function load() {
  const data = await api(`/api/tasks?view=${view}`);
  todayStr = data.today;
  render(data.tasks);
}

function render(tasks) {
  const list = $("list");
  list.replaceChildren(...tasks.map(renderTask));
  $("empty").hidden = tasks.length > 0;
  $("empty").textContent = EMPTY[view];
}

function renderTask(t) {
  const li = document.createElement("li");
  li.className = `task${t.done ? " done" : ""}`;

  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = !!t.done;
  check.setAttribute("aria-label", `Concluir: ${t.title}`);
  check.addEventListener("change", async () => {
    li.classList.toggle("done", check.checked);
    try {
      await api(`/api/tasks/${t.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ done: check.checked }),
      });
      if (view !== "hoje") setTimeout(load, 400);
    } catch (err) {
      check.checked = !check.checked;
      li.classList.toggle("done", check.checked);
      flash(err.message, true);
    }
  });

  const body = document.createElement("div");
  body.className = "task-body";
  const title = document.createElement("span");
  title.className = "task-title";
  title.textContent = t.title;
  const meta = document.createElement("span");
  meta.className = "task-meta";
  const parts = [KIND_LABEL[t.kind] || "Tarefa"];
  if (t.due_date) parts.push(formatDate(t.due_date) + (t.due_time ? ` ${t.due_time}` : ""));
  if (t.notes) parts.push(t.notes);
  meta.textContent = parts.join(" · ");
  if (!t.done && t.due_date && t.due_date < todayStr) meta.classList.add("late");
  body.append(title, meta);

  const del = document.createElement("button");
  del.className = "del";
  del.type = "button";
  del.setAttribute("aria-label", `Apagar: ${t.title}`);
  del.textContent = "×";
  del.addEventListener("click", async () => {
    if (!confirm(`Apagar "${t.title}"?`)) return;
    try {
      await api(`/api/tasks/${t.id}`, { method: "DELETE" });
      li.remove();
      $("empty").hidden = $("list").children.length > 0;
    } catch (err) {
      flash(err.message, true);
    }
  });

  li.append(check, body, del);
  return li;
}

function formatDate(iso) {
  if (iso === todayStr) return "hoje";
  const d = new Date(`${iso}T12:00:00`);
  const t = new Date(`${todayStr}T12:00:00`);
  const diff = Math.round((d - t) / 86400000);
  if (diff === 1) return "amanhã";
  if (diff === -1) return "ontem";
  const opts = diff > 1 && diff < 7 ? { weekday: "short", day: "numeric" } : { day: "numeric", month: "short" };
  return d.toLocaleDateString("pt-BR", opts).replace(".", "");
}

document.querySelectorAll(".tabs button").forEach((btn) => {
  btn.addEventListener("click", () => {
    view = btn.dataset.view;
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    $("title").textContent = TITLES[view];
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
    ? `Adicionei ${created.length === 1 ? "1 item" : `${created.length} itens`}: ${created.map((c) => c.title).join(", ")}`
    : "Não achei nenhuma tarefa nisso.";
  fb.replaceChildren(heard, summary);
}

async function send(path, body, headers) {
  setBusy(true);
  flash("Entendendo…");
  try {
    showResult(await api(path, { method: "POST", body, headers }));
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
