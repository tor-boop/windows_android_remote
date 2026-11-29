import { createClient } from "../../vendor/supabase.mjs";

const cfg = window.TB_CONFIG;
const sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const $ = (s) => document.querySelector(s);
const POLL_MS = 5000;
const STALE_S = 30;

// Raja-arvot (°C) laitetyypin mukaan: [varoitus, kriittinen]
const LIMITS = { cpu: [80, 95], gpu: [80, 90], storage: [55, 70], memory: [70, 85], board: [70, 85], other: [75, 90] };
const UNIT = { temp: "°C", load: "%", fan: "RPM", power: "W" };
const STATUS_TXT = { good: "Normaali", warning: "Lämmin", critical: "Kuuma" };

let devices = [];
let device = null;
let latest = null;   // { ts, data }
let selected = localStorage.getItem("lt-sensor");
let rangeMin = +(localStorage.getItem("lt-range") || 60);
let pollTimer = null;
let lastChartAt = 0;

// ---------- Apurit ----------
const fmt = (v, type) => v == null || Number.isNaN(v) ? "–"
  : type === "fan" ? Math.round(v).toLocaleString("fi-FI")
  : v.toLocaleString("fi-FI", { minimumFractionDigits: type === "temp" ? 1 : 0, maximumFractionDigits: 1 });
function status(s) {
  if (s.type !== "temp") return null;
  const [w, c] = LIMITS[s.kind] || LIMITS.other;
  return s.value >= c ? "critical" : s.value >= w ? "warning" : "good";
}
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "class" ? (e.className = v) : k.startsWith("on") ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
function badge(st) { return st ? el("span", { class: `badge ${st}` }, STATUS_TXT[st]) : null; }
function ago(ts) {
  const s = Math.max(0, Math.round((Date.now() - new Date(ts)) / 1000));
  return s < 60 ? `${s} s sitten` : s < 3600 ? `${Math.round(s / 60)} min sitten` : new Date(ts).toLocaleString("fi-FI");
}

// ---------- Käynnistys ----------
async function boot() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { $("#status").hidden = true; $("#needs-login").hidden = false; return; }
  await loadDevices();
}

async function loadDevices(selectId) {
  const { data, error } = await sb.from("devices").select("id,name,last_seen,created_at").order("created_at");
  if (error) { $("#status").textContent = "Virhe: " + error.message; return; }
  devices = data;
  const sel = $("#device");
  sel.replaceChildren(...devices.map((d) => el("option", { value: d.id }, d.name)));
  $("#no-device").hidden = devices.length > 0;
  $("#del-device").hidden = devices.length === 0;
  sel.hidden = devices.length === 0;
  if (!devices.length) { $("#status").textContent = ""; return; }
  const want = selectId || localStorage.getItem("lt-device");
  sel.value = devices.some((d) => d.id === want) ? want : devices[0].id;
  selectDevice(sel.value);
}

function selectDevice(id) {
  device = devices.find((d) => d.id === id);
  localStorage.setItem("lt-device", id);
  latest = null;
  $("#tiles").replaceChildren();
  $("#sensors").replaceChildren();
  $("#chart-card").hidden = true;
  clearInterval(pollTimer);
  poll();
  pollTimer = setInterval(poll, POLL_MS);
}

async function poll() {
  if (!device || document.hidden) return;
  const { data, error } = await sb.from("readings").select("ts,data").eq("device_id", device.id)
    .order("ts", { ascending: false }).limit(1).maybeSingle();
  if (error) { $("#status").textContent = "Virhe: " + error.message; return; }
  if (!data) {
    $("#status").textContent = `Odotetaan ensimmäistä lukemaa koneelta "${device.name}"… Onko agentti käynnissä?`;
    return;
  }
  const isNew = !latest || latest.ts !== data.ts;
  latest = data;
  const stale = (Date.now() - new Date(data.ts)) / 1000 > STALE_S;
  $("#status").textContent = (stale ? "⚠ Ei yhteyttä koneeseen – viimeisin lukema " : "● Päivitetty ") + ago(data.ts);
  if (isNew) render();
  if (selected && (Date.now() - lastChartAt > (rangeMin <= 60 ? 15000 : 60000))) loadChart();
}
document.addEventListener("visibilitychange", () => !document.hidden && poll());

// ---------- Näkymä ----------
function sensors() { return latest?.data?.sensors || []; }

function pickTiles(list) {
  const temps = list.filter((s) => s.type === "temp");
  const best = (kind, prefer) => {
    const c = temps.filter((s) => s.kind === kind);
    return c.find((s) => prefer.test(s.name)) || c.sort((a, b) => b.value - a.value)[0];
  };
  const out = [];
  const cpu = best("cpu", /package|tctl|tdie/i); if (cpu) out.push(["Prosessori", cpu]);
  const gpu = best("gpu", /^gpu core$/i); if (gpu) out.push(["Näytönohjain", gpu]);
  const disk = temps.filter((s) => s.kind === "storage").sort((a, b) => b.value - a.value)[0]; if (disk) out.push(["Levy (kuumin)", disk]);
  const load = list.find((s) => s.type === "load" && s.kind === "cpu" && /total/i.test(s.name)); if (load) out.push(["CPU-kuorma", load]);
  return out;
}

function render() {
  const list = sensors();
  if (!selected || !list.some((s) => s.id === selected)) {
    const first = pickTiles(list)[0]?.[1] || list.find((s) => s.type === "temp");
    if (first) selectSensor(first.id, false);
  }

  $("#tiles").replaceChildren(...pickTiles(list).map(([label, s]) =>
    el("button", { class: "tile", onclick: () => selectSensor(s.id) },
      el("span", { class: "lbl", title: `${s.hw} – ${s.name}` }, label),
      el("div", { class: "num" }, fmt(s.value, s.type), " ", el("small", {}, UNIT[s.type])),
      badge(status(s)))));

  const groups = new Map();
  for (const s of list) { if (!groups.has(s.hw)) groups.set(s.hw, []); groups.get(s.hw).push(s); }
  const row = (s) => el("button", { class: "srow" + (s.id === selected ? " sel" : ""), onclick: () => selectSensor(s.id) },
    el("span", { class: "n" }, s.name),
    el("span", { class: "v" }, `${fmt(s.value, s.type)} ${UNIT[s.type]}`),
    badge(status(s)) || el("span"),
    el("span", { class: "mm" }, s.min != null ? `min ${fmt(s.min, s.type)} · max ${fmt(s.max, s.type)}` : ""));
  const wrap = [];
  for (const [hw, items] of groups) {
    const temps = items.filter((s) => s.type === "temp");
    const other = items.filter((s) => s.type !== "temp");
    const sec = el("div", { class: "hw" }, el("h3", {}, hw), ...temps.map(row));
    if (other.length) {
      const d = el("details", {}, el("summary", { class: "muted" }, `Muut (${other.length}): kuorma, tuulettimet, teho`), ...other.map(row));
      d.open = other.some((s) => s.id === selected);
      sec.append(d);
    }
    wrap.push(sec);
  }
  $("#sensors").replaceChildren(...wrap);
}

function selectSensor(id, scroll = true) {
  selected = id;
  localStorage.setItem("lt-sensor", id);
  for (const b of document.querySelectorAll(".srow")) b.classList.remove("sel");
  render();
  loadChart();
  if (scroll) $("#chart-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- Historia ja kaavio ----------
for (const b of document.querySelectorAll("#ranges button")) {
  b.classList.toggle("on", +b.dataset.min === rangeMin);
  b.addEventListener("click", () => {
    rangeMin = +b.dataset.min;
    localStorage.setItem("lt-range", rangeMin);
    for (const x of document.querySelectorAll("#ranges button")) x.classList.toggle("on", x === b);
    loadChart();
  });
}

async function loadChart() {
  const s = sensors().find((x) => x.id === selected);
  if (!s || !device) return;
  lastChartAt = Date.now();
  $("#chart-card").hidden = false;
  $("#chart-title").textContent = `${s.name} · ${s.hw}`;
  const { data, error } = await sb.rpc("tb_history", { p_device: device.id, p_sensor: s.id, p_minutes: rangeMin, p_buckets: 240 });
  if (error) { $("#chart").textContent = "Virhe: " + error.message; return; }
  drawChart(data.map((r) => ({ t: new Date(r.t).getTime(), v: r.v, max: r.vmax })), s);
}

function niceDomain(lo, hi, type) {
  if (type === "load") return [0, 100];
  const pad = Math.max(2, (hi - lo) * 0.15);
  const step = hi - lo > 40 ? 10 : 5;
  return [Math.max(type === "temp" ? 0 : -Infinity, Math.floor((lo - pad) / step) * step), Math.ceil((hi + pad) / step) * step];
}

function drawChart(pts, s) {
  const box = $("#chart");
  box.replaceChildren();
  const tbl = $("#chart-table");
  tbl.replaceChildren(el("tr", {}, el("th", {}, "Aika"), el("th", {}, `Keskiarvo (${UNIT[s.type]})`), el("th", {}, `Huippu (${UNIT[s.type]})`)),
    ...pts.slice(-60).reverse().map((p) => el("tr", {}, el("td", {}, new Date(p.t).toLocaleTimeString("fi-FI")), el("td", {}, fmt(p.v, s.type)), el("td", {}, fmt(p.max, s.type)))));
  if (pts.length < 2) { box.append(el("p", { class: "muted" }, "Ei vielä tarpeeksi historiaa tältä aikaväliltä.")); return; }

  const W = box.clientWidth || 320, H = box.clientHeight || 220;
  const m = { l: 36, r: 8, t: 22, b: 22 };
  const now = Date.now(), t0 = now - rangeMin * 60000;
  const vals = pts.map((p) => p.v);
  const limits = s.type === "temp" ? LIMITS[s.kind] || LIMITS.other : null;
  const [y0, y1] = niceDomain(Math.min(...vals), Math.max(...vals), s.type);
  const X = (t) => m.l + ((t - t0) / (now - t0)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${s.name}, viimeiset ${rangeMin} min`);
  const add = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; svg.append(e); return e; };

  // Ruudukko ja akselit (vaimeat)
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const v = y0 + ((y1 - y0) * i) / ticks;
    add("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: i ? "var(--grid)" : "var(--axis)", "stroke-width": 1 });
    add("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--muted)" }, Math.round(v));
  }
  for (let i = 0; i <= 3; i++) {
    const t = t0 + ((now - t0) * i) / 3;
    add("text", { x: X(t), y: H - 6, "text-anchor": i === 0 ? "start" : i === 3 ? "end" : "middle", "font-size": 11, fill: "var(--muted)" },
      i === 3 ? "nyt" : new Date(t).toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" }));
  }
  add("text", { x: m.l, y: 12, "font-size": 11, fill: "var(--muted)" }, UNIT[s.type]);

  // Varoitusraja katkoviivana, jos osuu näkyvään alueeseen
  if (limits && limits[0] > y0 && limits[0] < y1) {
    add("line", { x1: m.l, x2: W - m.r, y1: Y(limits[0]), y2: Y(limits[0]), stroke: "var(--warning)", "stroke-width": 1, "stroke-dasharray": "4 4" });
    add("text", { x: W - m.r, y: Y(limits[0]) - 4, "text-anchor": "end", "font-size": 11, fill: "var(--text)" }, `varoitus ${limits[0]} °C`);
  }

  // Viiva: katkaistaan aukoista (agentti ollut pois päältä)
  const gap = Math.max(20000, ((now - t0) / 240) * 3);
  let d = "";
  pts.forEach((p, i) => { d += (i && p.t - pts[i - 1].t <= gap ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1); });
  add("path", { d, fill: "none", stroke: "var(--series-1)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" });
  const last = pts[pts.length - 1];
  add("circle", { cx: X(last.t), cy: Y(last.v), r: 4, fill: "var(--series-1)", stroke: "var(--card)", "stroke-width": 2 });

  // Hover / kosketus: ristikko + tooltip
  const cross = add("line", { y1: m.t, y2: H - m.b, stroke: "var(--muted)", "stroke-width": 1, visibility: "hidden" });
  const dot = add("circle", { r: 5, fill: "var(--series-1)", stroke: "var(--card)", "stroke-width": 2, visibility: "hidden" });
  const tip = el("div", { class: "tip", hidden: "" });
  box.append(svg, tip);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * W;
    const t = t0 + ((x - m.l) / (W - m.l - m.r)) * (now - t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    const px = X(best.t);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", px); dot.setAttribute("cy", Y(best.v)); dot.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.style.left = Math.min(Math.max((px / W) * r.width, 60), r.width - 60) + "px";
    tip.replaceChildren(new Date(best.t).toLocaleTimeString("fi-FI"), " · ", el("b", {}, `${fmt(best.v, s.type)} ${UNIT[s.type]}`),
      best.max != null && best.max - best.v >= 0.5 ? ` (huippu ${fmt(best.max, s.type)})` : "");
  };
  const leave = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true; };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", leave);
}
addEventListener("resize", () => selected && loadChart());

// ---------- Laitteiden hallinta ----------
$("#device").addEventListener("change", (e) => selectDevice(e.target.value));

$("#add-device").addEventListener("click", async () => {
  const name = prompt("Tietokoneen nimi", "Pöytäkone")?.trim();
  if (!name) return;
  const { data, error } = await sb.rpc("tb_create_device", { p_name: name.slice(0, 60) });
  if (error) { alert("Virhe: " + error.message); return; }
  const row = Array.isArray(data) ? data[0] : data;
  $("#key-out").value = row.device_key;
  $("#dlg-key").showModal();
  await loadDevices(row.device_id);
});
$("#key-copy").addEventListener("click", async () => {
  const inp = $("#key-out");
  try { await navigator.clipboard.writeText(inp.value); } catch { inp.select(); document.execCommand("copy"); }
  $("#key-copy").textContent = "Kopioitu ✓";
});
$("#key-close").addEventListener("click", () => { $("#dlg-key").close(); $("#key-copy").textContent = "Kopioi"; });

$("#del-device").addEventListener("click", async () => {
  if (!device || !confirm(`Poistetaanko "${device.name}" ja sen kaikki lukemat? Agentin avain lakkaa toimimasta.`)) return;
  const { error } = await sb.from("devices").delete().eq("id", device.id);
  if (error) { alert(error.message); return; }
  clearInterval(pollTimer);
  localStorage.removeItem("lt-device");
  loadDevices();
});

boot();

// Testipenkin testinäkymässä (iframe) takaisin-nuoli on turha
if (window.top !== window) document.getElementById("back").hidden = true;
