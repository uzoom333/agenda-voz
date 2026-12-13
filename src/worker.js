// API da agenda por voz. As rotas /api/* passam por aqui; o resto é o app em public/.

const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const LLM = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const KINDS = ["tarefa", "pendencia", "compromisso"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      if (!(await authorized(request, env))) return json({ error: "Senha incorreta" }, 401);
      return await route(request, env, url);
    } catch (err) {
      console.error(err);
      return json({ error: err.publicMessage || "Algo deu errado. Tente de novo." }, err.status || 500);
    }
  },
};

async function route(request, env, url) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/api/login" && method === "POST") return json({ ok: true });

  if (pathname === "/api/tasks" && method === "GET") {
    return json({ tasks: await listTasks(env, url.searchParams), today: today(env) });
  }

  if (pathname === "/api/voice" && method === "POST") {
    const audio = await request.arrayBuffer();
    if (!audio.byteLength) throw httpError(400, "Áudio vazio.");
    if (audio.byteLength > MAX_AUDIO_BYTES) throw httpError(413, "Áudio grande demais (máx. 10 MB).");
    const text = await transcribe(env, audio);
    return json(await createFromText(env, text, validDate(url.searchParams.get("date"))));
  }

  if (pathname === "/api/text" && method === "POST") {
    const { text } = await request.json().catch(() => ({}));
    if (typeof text !== "string" || !text.trim()) throw httpError(400, "Texto vazio.");
    return json(await createFromText(env, text.trim().slice(0, 4000), validDate(url.searchParams.get("date"))));
  }

  const match = pathname.match(/^\/api\/tasks\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    if (method === "PATCH") return json({ task: await updateTask(env, id, await request.json()) });
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM tasks WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  return json({ error: "Rota não encontrada" }, 404);
}

// ---------- autenticação: uma senha só, guardada no secret APP_PASSWORD ----------

async function authorized(request, env) {
  if (!env.APP_PASSWORD) throw httpError(500, "Configure a senha: wrangler secret put APP_PASSWORD");
  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(env.APP_PASSWORD)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// ---------- áudio -> texto ----------

async function transcribe(env, audio) {
  const result = await env.AI.run(WHISPER, { audio: toBase64(audio), language: "pt" });
  const text = (result?.text || "").trim();
  if (!text) throw httpError(422, "Não consegui entender o áudio. Tente falar de novo.");
  return text;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// ---------- texto -> tarefas ----------

// defaultDate: o dia aberto no calendário; vale para o que você falar sem data.
async function createFromText(env, text, defaultDate = null) {
  const items = await extractItems(env, text);
  if (defaultDate) for (const item of items) item.due_date ??= defaultDate;
  const created = [];
  for (const item of items) {
    const row = await env.DB.prepare(
      `INSERT INTO tasks (title, kind, due_date, due_time, notes, source)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
    )
      .bind(item.title, item.kind, item.due_date, item.due_time, item.notes, text)
      .first();
    created.push(row);
  }
  return { text, created };
}

async function extractItems(env, text) {
  const now = today(env);
  const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: env.TIMEZONE }).format(new Date());
  const system = `Você organiza a agenda pessoal de uma pessoa no Brasil.
Hoje é ${weekday}, ${now} (formato AAAA-MM-DD).
A pessoa vai falar ou digitar coisas soltas do dia a dia. Separe cada coisa a fazer em um item:
- title: frase curta no infinitivo, começando com maiúscula (ex.: "Pagar boleto da luz"). Sem a data no título.
- kind: "compromisso" se tem horário marcado ou é um evento (reunião, consulta, encontro); "pendencia" se depende de outra pessoa, está atrasado ou é algo para cobrar/resolver; senão "tarefa".
- due_date: AAAA-MM-DD se ela disse quando ("hoje", "amanhã", "sexta", "dia 20"). Dia da semana sem "que vem" = a próxima ocorrência a partir de hoje. Se não disse quando, null.
- due_time: HH:MM em 24h se disse horário, senão null.
- notes: detalhe extra útil que não coube no título, senão null.
Ignore conversa que não é coisa a fazer. Se não houver nada a fazer, devolva {"items":[]}.
Responda só com o JSON, sem texto antes ou depois, neste formato:
{"items":[{"title":"...","kind":"tarefa","due_date":null,"due_time":null,"notes":null}]}`;

  const result = await env.AI.run(LLM, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: text },
    ],
    max_tokens: 1024,
    temperature: 0.1,
  });

  // O modo JSON forçado do Workers AI devolve lista vazia com este modelo,
  // então pedimos o formato no texto e extraímos o JSON da resposta.
  const data = parseJson(result?.response);
  const items = Array.isArray(data?.items) ? data.items : null;
  // Se o modelo falhar, não perde o que você falou: vira uma tarefa com o texto inteiro.
  if (!items) return [{ title: text.slice(0, 200), kind: "tarefa", due_date: null, due_time: null, notes: null }];
  return items.map(cleanItem).filter(Boolean);
}

function parseJson(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string") return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

function cleanItem(item) {
  const title = typeof item?.title === "string" ? item.title.trim().slice(0, 200) : "";
  if (!title) return null;
  return {
    title,
    kind: KINDS.includes(item.kind) ? item.kind : "tarefa",
    due_date: validDate(item.due_date),
    due_time: validTime(item.due_time),
    notes: typeof item.notes === "string" && item.notes.trim() ? item.notes.trim().slice(0, 1000) : null,
  };
}

function validDate(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !isNaN(d) && d.toISOString().slice(0, 10) === v ? v : null;
}

function validTime(v) {
  return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
}

// ---------- listar e editar ----------

async function listTasks(env, params) {
  const view = params.get("view") || "hoje";
  const now = today(env);
  const order = "ORDER BY due_date IS NULL, due_date, due_time IS NULL, due_time, id";
  let stmt;
  if (view === "hoje") {
    stmt = env.DB.prepare(
      `SELECT * FROM tasks
       WHERE (done = 0 AND due_date <= ?1) OR (done = 1 AND date(done_at) = ?1)
       ${order}`,
    ).bind(now);
  } else if (view === "abertas") {
    stmt = env.DB.prepare(`SELECT * FROM tasks WHERE done = 0 ${order}`);
  } else if (view === "periodo") {
    // tudo (feito ou não) entre duas datas: usado pela semana e pelo calendário
    const from = validDate(params.get("from"));
    const to = validDate(params.get("to"));
    if (!from || !to || from > to) throw httpError(400, "Período inválido.");
    stmt = env.DB.prepare(`SELECT * FROM tasks WHERE due_date BETWEEN ? AND ? ${order}`).bind(from, to);
  } else if (view === "feitas") {
    stmt = env.DB.prepare(`SELECT * FROM tasks WHERE done = 1 ORDER BY done_at DESC LIMIT 100`);
  } else {
    throw httpError(400, "Visão desconhecida.");
  }
  return (await stmt.all()).results;
}

async function updateTask(env, id, body) {
  const fields = [];
  const values = [];
  if (typeof body.done === "boolean") {
    fields.push("done = ?", "done_at = ?");
    values.push(body.done ? 1 : 0, body.done ? localNow(env) : null);
  }
  if (typeof body.title === "string" && body.title.trim()) {
    fields.push("title = ?");
    values.push(body.title.trim().slice(0, 200));
  }
  if ("due_date" in body) {
    fields.push("due_date = ?");
    values.push(validDate(body.due_date));
  }
  if ("due_time" in body) {
    fields.push("due_time = ?");
    values.push(validTime(body.due_time));
  }
  if (KINDS.includes(body.kind)) {
    fields.push("kind = ?");
    values.push(body.kind);
  }
  if (!fields.length) throw httpError(400, "Nada para alterar.");
  const row = await env.DB.prepare(`UPDATE tasks SET ${fields.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values, id)
    .first();
  if (!row) throw httpError(404, "Tarefa não encontrada.");
  return row;
}

// ---------- utilidades ----------

function today(env) {
  return localNow(env).slice(0, 10);
}

// "AAAA-MM-DD HH:MM:SS" no fuso da pessoa
function localNow(env) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: env.TIMEZONE || "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

function httpError(status, publicMessage) {
  return Object.assign(new Error(publicMessage), { status, publicMessage });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
