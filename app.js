import { createClient } from "./vendor/supabase.mjs";

const cfg = window.TB_CONFIG;
const sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});
const $ = (s) => document.querySelector(s);
const SANDBOX_CACHE = "tb-sandbox";
const BASE = new URL("./", location.href);

const DEVICES = [
  ["fit", "Koko näyttö", 0, 0],
  ["se", "iPhone SE", 375, 667],
  ["ip15", "iPhone 15", 393, 852],
  ["pixel", "Pixel 8", 412, 915],
  ["s24", "Galaxy S24", 360, 780],
  ["fold", "Fold (auki)", 673, 841],
  ["ipad", "iPad Air", 820, 1180],
  ["laptop", "Kannettava", 1366, 768],
  ["fhd", "Työpöytä FHD", 1920, 1080],
  ["custom", "Oma koko…", 0, 0],
];

let user = null;
let projects = [];
let current = null; // { url, external, name }
let landscape = false;
let custom = JSON.parse(localStorage.getItem("tb-custom") || "[400,800]");

// ---------- Näkymät ----------
function show(id) {
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== id;
}

async function boot() {
  if ("serviceWorker" in navigator) {
    await navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
  }
  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    show("view-login");
    showLoginError("config.js puuttuu: aseta SUPABASE_URL ja SUPABASE_KEY.");
    return;
  }
  const { data } = await sb.auth.getSession();
  setUser(data.session?.user ?? null);
  sb.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
}

function setUser(u) {
  const changed = (u?.id ?? null) !== (user?.id ?? null);
  user = u;
  if (!user) { show("view-login"); return; }
  if (changed || $("#view-login").hidden === false) { show("view-home"); loadProjects(); }
}

// ---------- Kirjautuminen ----------
function showLoginError(msg) { const p = $("#login-error"); p.textContent = msg; p.hidden = !msg; }

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showLoginError("");
  const { error } = await sb.auth.signInWithPassword({
    email: $("#login-email").value.trim(),
    password: $("#login-password").value,
  });
  if (error) showLoginError("Kirjautuminen epäonnistui: " + error.message);
  $("#login-password").value = "";
});

$("#btn-logout").addEventListener("click", async () => {
  await caches.delete(SANDBOX_CACHE); // ei jätetä projektitiedostoja laitteelle
  await sb.auth.signOut();
});

// ---------- Projektit ----------
async function loadProjects() {
  const { data, error } = await sb.from("projects").select("*").order("created_at", { ascending: false });
  if (error) { alert("Projektien haku epäonnistui: " + error.message); return; }
  projects = data;
  renderProjects();
}

function renderProjects() {
  const ul = $("#project-list");
  ul.replaceChildren();
  $("#empty").hidden = projects.length > 0;
  for (const p of projects) {
    const li = document.createElement("li");
    const meta = document.createElement("div");
    meta.className = "meta";
    const b = document.createElement("b"); b.textContent = p.name;
    const s = document.createElement("span");
    s.textContent = p.kind === "url" ? p.url : `${(p.files || []).length} tiedostoa · ${p.entry}`;
    meta.append(b, s);
    if (p.notes) { const n = document.createElement("span"); n.textContent = p.notes; meta.append(n); }
    const open = btn("Avaa", "primary", () => openProject(p));
    const del = btn("🗑", "ghost danger", () => deleteProject(p));
    li.append(meta, open, del);
    ul.append(li);
  }
}

function btn(text, cls, fn) {
  const b = document.createElement("button");
  b.textContent = text; b.className = cls; b.addEventListener("click", fn);
  return b;
}

async function deleteProject(p) {
  if (!confirm(`Poistetaanko "${p.name}"?`)) return;
  if (p.kind === "files" && p.files?.length) {
    const paths = p.files.map((f) => `${user.id}/${p.id}/${f}`);
    for (let i = 0; i < paths.length; i += 100) await sb.storage.from(cfg.BUCKET).remove(paths.slice(i, i + 100));
  }
  const { error } = await sb.from("projects").delete().eq("id", p.id);
  if (error) alert(error.message);
  await clearSandbox(p.id);
  loadProjects();
}

// ---------- Uusi projekti ----------
const dlg = $("#dlg-new");
$("#btn-new").addEventListener("click", () => { $("#new-form").reset(); syncKind(); $("#n-status").textContent = ""; dlg.showModal(); });
for (const r of document.querySelectorAll('input[name="kind"]')) r.addEventListener("change", syncKind);
function kind() { return document.querySelector('input[name="kind"]:checked').value; }
function syncKind() {
  for (const el of document.querySelectorAll("[data-kind]")) el.hidden = el.dataset.kind !== kind();
  $("#n-url").required = kind() === "url";
}

$("#new-form").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const save = $("#n-save");
  save.disabled = true;
  try {
    await createProject();
    dlg.close();
    loadProjects();
  } catch (err) {
    $("#n-status").textContent = "Virhe: " + (err.message || err);
  } finally {
    save.disabled = false;
  }
});

async function createProject() {
  const status = (t) => ($("#n-status").textContent = t);
  const row = { name: $("#n-name").value.trim(), kind: kind(), notes: $("#n-notes").value.trim() || null };
  if (row.kind === "url") {
    row.url = $("#n-url").value.trim();
    const { error } = await sb.from("projects").insert(row);
    if (error) throw error;
    return;
  }
  const picked = [...$("#n-files").files];
  if (!picked.length) throw new Error("Valitse tiedostot.");
  status("Luetaan tiedostoja…");
  const files = await collectFiles(picked); // [{path, blob}]
  let entry = $("#n-entry").value.trim() || "index.html";
  if (!files.some((f) => f.path === entry)) {
    const html = files.find((f) => /\.html?$/i.test(f.path));
    if (!html) throw new Error("Projektista ei löytynyt HTML-tiedostoa.");
    entry = html.path;
  }
  row.entry = entry;
  row.files = files.map((f) => f.path);
  const { data: proj, error } = await sb.from("projects").insert(row).select().single();
  if (error) throw error;
  let n = 0;
  for (const f of files) {
    status(`Ladataan ${++n}/${files.length}: ${f.path}`);
    const { error: upErr } = await sb.storage.from(cfg.BUCKET)
      .upload(`${user.id}/${proj.id}/${f.path}`, f.blob, { upsert: true, contentType: mime(f.path) });
    if (upErr) throw new Error(`${f.path}: ${upErr.message}`);
  }
}

async function collectFiles(picked) {
  let out = [];
  for (const file of picked) {
    if (/\.zip$/i.test(file.name)) {
      if (!window.JSZip) throw new Error("ZIP-kirjasto ei latautunut.");
      const zip = await JSZip.loadAsync(file);
      for (const entry of Object.values(zip.files)) {
        if (entry.dir || entry.name.startsWith("__MACOSX/") || entry.name.endsWith(".DS_Store")) continue;
        out.push({ path: entry.name, blob: await entry.async("blob") });
      }
    } else {
      out.push({ path: file.webkitRelativePath || file.name, blob: file });
    }
  }
  // Poistetaan yhteinen yläkansio (esim. "peli/index.html" -> "index.html").
  const tops = new Set(out.map((f) => f.path.split("/")[0]));
  if (tops.size === 1 && out.every((f) => f.path.includes("/"))) {
    out = out.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) }));
  }
  return out.map((f) => ({ ...f, path: f.path.replace(/^\/+/, "") })).filter((f) => f.path && !f.path.includes(".."));
}

const MIME = {
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  json: "application/json", wasm: "application/wasm", svg: "image/svg+xml", png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  ico: "image/x-icon", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4",
  webm: "video/webm", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  txt: "text/plain", xml: "application/xml", glb: "model/gltf-binary", gltf: "model/gltf+json",
  webmanifest: "application/manifest+json",
};
function mime(path) { return MIME[path.split(".").pop().toLowerCase()] || "application/octet-stream"; }

// ---------- Sandbox (omat tiedostot) ----------
function sandboxUrl(pid, path = "") { return new URL(`sandbox/${pid}/${path}`, BASE).href; }

async function clearSandbox(pid) {
  const cache = await caches.open(SANDBOX_CACHE);
  const prefix = sandboxUrl(pid);
  for (const req of await cache.keys()) if (req.url.startsWith(prefix)) await cache.delete(req);
}

async function prepareSandbox(p, onProgress) {
  const cache = await caches.open(SANDBOX_CACHE);
  const marker = sandboxUrl(p.id, "__tb_ready");
  const ready = await cache.match(marker);
  if (ready && (await ready.text()) === String(p.updated_at)) return;
  await clearSandbox(p.id);
  let n = 0;
  for (const path of p.files || []) {
    onProgress?.(`Ladataan ${++n}/${p.files.length}`);
    const { data, error } = await sb.storage.from(cfg.BUCKET).download(`${user.id}/${p.id}/${path}`);
    if (error) throw new Error(`${path}: ${error.message}`);
    await cache.put(sandboxUrl(p.id, path.split("/").map(encodeURIComponent).join("/")),
      new Response(data, { headers: { "content-type": mime(path) } }));
  }
  await cache.put(marker, new Response(String(p.updated_at)));
}

// ---------- Testinäkymä ----------
const frame = $("#v-frame");
const wrap = $("#v-frame-wrap");
const hud = $("#v-hud");
const log = $("#v-log");
const sel = $("#v-device");
for (const [id, label, w, h] of DEVICES) {
  const o = document.createElement("option");
  o.value = id; o.textContent = w ? `${label} ${w}×${h}` : label;
  sel.append(o);
}
sel.value = localStorage.getItem("tb-device") || "fit";

async function openProject(p) {
  if (p.kind === "url") return openViewer({ url: p.url, external: true, name: p.name });
  show("view-viewer");
  frame.removeAttribute("src");
  hud.textContent = "Valmistellaan…";
  try {
    await navigator.serviceWorker.ready;
    await prepareSandbox(p, (t) => (hud.textContent = t));
  } catch (e) {
    hud.textContent = "Virhe: " + e.message;
    return;
  }
  openViewer({ url: sandboxUrl(p.id, p.entry), external: false, name: p.name });
}

function openViewer(target) {
  current = target;
  show("view-viewer");
  log.replaceChildren();
  frame.src = target.url;
  hud.textContent = target.external ? "Tyhjä sivu? Kohde voi estää upotuksen → ↗" : "";
  layout();
}

function layout() {
  const id = sel.value;
  localStorage.setItem("tb-device", id);
  const stage = $("#v-stage").getBoundingClientRect();
  if (id === "fit") { wrap.className = "frame-wrap fit"; wrap.style.cssText = ""; return; }
  let [, , w, h] = DEVICES.find((d) => d[0] === id);
  if (id === "custom") [w, h] = custom;
  if (landscape) [w, h] = [h, w];
  const scale = Math.min((stage.width - 16) / w, (stage.height - 16) / h, 1);
  wrap.className = "frame-wrap";
  wrap.style.width = w + "px";
  wrap.style.height = h + "px";
  wrap.style.transform = `scale(${scale})`;
  if (!current?.external || !hud.textContent.startsWith("Tyhjä")) hud.textContent = `${w}×${h} @ ${Math.round(scale * 100)}%`;
}

sel.addEventListener("change", () => {
  if (sel.value === "custom") {
    const v = prompt("Leveys×korkeus (px)", custom.join("x"));
    const m = v?.match(/(\d+)\s*[x×*, ]\s*(\d+)/);
    if (m) { custom = [+m[1], +m[2]]; localStorage.setItem("tb-custom", JSON.stringify(custom)); }
  }
  layout();
});
$("#v-rotate").addEventListener("click", () => { landscape = !landscape; layout(); });
$("#v-reload").addEventListener("click", () => { log.replaceChildren(); frame.src = current.url; });
$("#v-console").addEventListener("click", () => { log.hidden = !log.hidden; layout(); });
$("#v-open").addEventListener("click", () => window.open(current.url, "_blank", "noopener"));
$("#v-fs").addEventListener("click", () => {
  const el = $("#v-stage");
  if (document.fullscreenElement) document.exitFullscreen();
  else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
});
$("#v-back").addEventListener("click", () => { frame.removeAttribute("src"); current = null; show("view-home"); });
addEventListener("resize", () => current && layout());
document.addEventListener("fullscreenchange", () => current && setTimeout(layout, 50));

// Konsoli ja FPS omista tiedostoprojekteista (sw.js injektoi koukun HTML:ään).
addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow || !e.data?.__tb) return;
  const { type, args } = e.data;
  if (type === "fps") { hud.textContent = `${args[0]} FPS`; return; }
  const line = document.createElement("div");
  line.className = type;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${type}: ${args.join(" ")}`;
  log.append(line);
  log.scrollTop = log.scrollHeight;
  if (type === "error") $("#v-console").textContent = "⌨!";
});

// Pikatesti
$("#quick-form").addEventListener("submit", (e) => {
  e.preventDefault();
  openViewer({ url: $("#quick-url").value.trim(), external: true, name: "Pikatesti" });
});

// Sisäänrakennetut sovellukset (apps/<nimi>/). Lisää uusi sovellus tähän listaan.
const APPS = [
  { name: "🌡 Lämpötilat", desc: "Tietokoneen lämpötilat, kuormat ja tuulettimet", path: "apps/lampotilat/" },
];
$("#app-list").replaceChildren(...APPS.map((a) => {
  const li = document.createElement("li");
  const meta = document.createElement("div");
  meta.className = "meta";
  const b = document.createElement("b"); b.textContent = a.name;
  const s = document.createElement("span"); s.textContent = a.desc;
  meta.append(b, s);
  const url = new URL(a.path, BASE).href;
  li.append(meta,
    btn("Avaa", "primary", () => { location.href = url; }),
    btn("Testaa", "ghost", () => openViewer({ url, external: false, name: a.name })));
  return li;
}));

boot();
