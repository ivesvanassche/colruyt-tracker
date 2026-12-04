// Colruyt-prijzen — website (GitHub Pages, geen build nodig)
const SHARDS = 100;
const UNITS = { K: "kg", KG: "kg", L: "l", LT: "l", S: "stuk", ST: "stuk", P: "stuk", M: "m" };
const PERIOD_LABEL = { week: "de voorbije week", maand: "de voorbije maand", kwartaal: "het voorbije kwartaal", jaar: "het voorbije jaar", start: "hun eerste meting" };

let P = {}, S = {}, R = null, latest = "", searchIndex = [];
const historyCache = {};
let shown = 0, lastResults = [];
let detailChart = null, indexChart = null;
let list = loadList();
const selectedCats = new Set();

const $ = (s) => document.querySelector(s);
const eur = (v) => v == null ? "–" : "€ " + v.toFixed(2).replace(".", ",");
const pct = (v) => (v > 0 ? "+" : "") + v.toFixed(1).replace(".", ",") + "%";
const norm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const fmtDate = (d) => d ? new Date(d + "T12:00:00").toLocaleDateString("nl-BE", { day: "numeric", month: "short", year: "numeric" }) : "";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const unitLabel = (u) => UNITS[(u || "").toUpperCase()] || (u || "").toLowerCase();

function shardOf(id) { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % SHARDS; return h; }

function loadList() { try { return JSON.parse(localStorage.getItem("colruyt-lijst") || "{}"); } catch { return {}; } }
function saveList() { try { localStorage.setItem("colruyt-lijst", JSON.stringify(list)); } catch {} updateListCount(); }

async function init() {
  const [pr, st] = await Promise.all([fetch("data/products.json").then(r => r.json()), fetch("data/stats.json").then(r => r.json())]);
  P = pr.products; S = st; latest = st.latest;
  try { R = await fetch("data/recipes.json").then(r => r.ok ? r.json() : null); } catch { R = null; }
  for (const [id, p] of Object.entries(P)) { p.id = id; searchIndex.push([id, norm(`${p.n} ${p.b} ${p.cat} ${p.c}`)]); }
  $("#meta").textContent = `${S.count.toLocaleString("nl-BE")} producten · prijzen van ${fmtDate(latest)} · geschiedenis sinds ${fmtDate(S.first)}`;
  const cs = $("#cat");
  for (const c of S.categories) cs.insertAdjacentHTML("beforeend", `<option>${esc(c)}</option>`);

  document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
  ["#q", "#cat", "#sort", "#fPromo", "#fRed", "#fBio", "#fHm", "#fOld"].forEach(s => $(s).addEventListener("input", runSearch));
  $("#more").onclick = () => renderResults(false);
  document.querySelectorAll("#periods button").forEach(b => b.onclick = () => {
    document.querySelectorAll("#periods button").forEach(x => x.classList.toggle("active", x === b));
    renderMovers(b.dataset.p);
  });
  $("#walkSort").onchange = renderList;
  $("#clearList").onclick = () => { if (confirm("Lijstje leegmaken?")) { list = {}; saveList(); renderList(); } };
  $("#copyList").onclick = copyList;
  document.addEventListener("click", onGlobalClick);

  initMenu();
  updateListCount();
  runSearch();
  renderMovers("maand");
  renderPromos();
  renderNew();
  const tab = location.hash.slice(1);
  if (tab && document.getElementById("tab-" + tab)) showTab(tab);
}

function showTab(t) {
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
  document.querySelectorAll(".tab").forEach(s => s.classList.toggle("active", s.id === "tab-" + t));
  history.replaceState(null, "", "#" + t);
  if (t === "evolutie") renderIndex();
  if (t === "lijst") renderList();
  if (t === "menu") renderMenu();
}

// ---------- rij-weergave ----------
function badges(p) {
  const b = [];
  if (p.pr) b.push(`<span class="b promo">Promo${p.pe ? " t/m " + fmtDate(p.pe) : ""}</span>`);
  if (p.qp) b.push(`<span class="b promo">vanaf ${esc(String(parseFloat(p.qpq) || p.qpq))} stuks: ${eur(p.qp)}/stuk</span>`);
  if (p.red) b.push(`<span class="b red">Rode prijs</span>`);
  if (p.bio) b.push(`<span class="b bio">Bio</span>`);
  if (p.hm) b.push(`<span class="b">Huismerk</span>`);
  if (p.ls !== latest) b.push(`<span class="b">Niet meer beschikbaar sinds ${fmtDate(p.ls)}</span>`);
  return b.length ? `<div class="badges">${b.join("")}</div>` : "";
}
function img(p) { return p.img && !/noPic/i.test(p.img) ? `<img loading="lazy" src="${esc(p.img)}" alt="">` : `<div class="noimg"></div>`; }
function chg(v, label) { return v == null ? "" : `<span class="chg ${v > 0 ? "up" : "down"}">${pct(v)}${label ? " " + label : ""}</span>`; }
function unitPrice(p) { return p.up ? `${eur(p.up)}/${unitLabel(p.u)}` : ""; }

function row(p, extra = "") {
  const inList = list[p.id] ? " in" : "";
  return `<div class="row${p.ls !== latest ? " old" : ""}" data-id="${p.id}">
    ${img(p)}
    <div><div class="name">${esc(p.n)}</div>
      <div class="sub">${esc([p.b, p.c, p.cat].filter(Boolean).join(" · "))} ${chg(p.d30, "/maand")}</div>${badges(p)}${extra}</div>
    <div class="price">${eur(p.p)}<small>${unitPrice(p)}</small></div>
    <button class="add${inList}" data-add="${p.id}" title="Op lijstje">${list[p.id] ? "✓" : "+"}</button>
  </div>`;
}
function compactRow(p, right) {
  return `<div class="row" data-id="${p.id}">${img(p)}
    <div><div class="name">${esc(p.n)}</div><div class="sub">${esc([p.b, p.c].filter(Boolean).join(" · "))}</div></div>
    <div class="price">${right}</div></div>`;
}

function onGlobalClick(e) {
  const add = e.target.closest("[data-add]");
  if (add) {
    e.stopPropagation();
    const id = add.dataset.add;
    if (list[id]) delete list[id]; else list[id] = 1;
    saveList();
    document.querySelectorAll(`[data-add="${id}"]`).forEach(b => { b.classList.toggle("in", !!list[id]); b.textContent = list[id] ? "✓" : "+"; });
    return;
  }
  const q = e.target.closest("[data-qty]");
  if (q) {
    const id = q.dataset.id, d = Number(q.dataset.qty), cur = list[id];
    if (cur && typeof cur === "object") { cur.g = Math.max(0, cur.g + d * 100); if (!cur.g) delete list[id]; }
    else { list[id] = Math.max(0, (cur || 0) + d); if (!list[id]) delete list[id]; }
    saveList(); renderList(); return;
  }
  const r = e.target.closest(".row[data-id]");
  if (r) openDetail(r.dataset.id);
}

// ---------- zoeken ----------
function runSearch() {
  const terms = norm($("#q").value).split(/\s+/).filter(Boolean);
  const cat = $("#cat").value, sort = $("#sort").value;
  const f = { promo: $("#fPromo").checked, red: $("#fRed").checked, bio: $("#fBio").checked, hm: $("#fHm").checked, old: $("#fOld").checked };
  let res = [];
  for (const [id, text] of searchIndex) {
    const p = P[id];
    if (!f.old && p.ls !== latest) continue;
    if (cat && p.cat !== cat) continue;
    if (f.promo && !p.pr) continue;
    if (f.red && !p.red) continue;
    if (f.bio && !p.bio) continue;
    if (f.hm && !p.hm) continue;
    if (terms.length && !terms.every(t => text.includes(t))) continue;
    let score = 0;
    if (terms.length) { const n = norm(p.n); score = terms.reduce((s, t) => s + (n.startsWith(t) ? 3 : n.includes(t) ? 2 : 0), 0); }
    res.push([p, score]);
  }
  const key = {
    rel: (a, b) => b[1] - a[1] || (a[0].n || "").localeCompare(b[0].n || ""),
    price: (a, b) => (a[0].p ?? 1e9) - (b[0].p ?? 1e9),
    unit: (a, b) => (a[0].up ?? 1e9) - (b[0].up ?? 1e9),
    up30: (a, b) => (b[0].d30 ?? -1e9) - (a[0].d30 ?? -1e9),
    down30: (a, b) => (a[0].d30 ?? 1e9) - (b[0].d30 ?? 1e9),
    up365: (a, b) => (b[0].d365 ?? -1e9) - (a[0].d365 ?? -1e9),
    low: (a, b) => lowScore(a[0]) - lowScore(b[0]),
  }[sort];
  res.sort(key);
  lastResults = res.map(r => r[0]);
  $("#resultCount").textContent = `${lastResults.length.toLocaleString("nl-BE")} resultaten`;
  renderResults(true);
}
function lowScore(p) { return p.min && p.max > p.min ? (p.p - p.min) / (p.max - p.min) : 9; }
function renderResults(reset) {
  if (reset) { shown = 0; $("#results").innerHTML = ""; }
  const next = lastResults.slice(shown, shown + 60);
  $("#results").insertAdjacentHTML("beforeend", next.map(p => row(p)).join(""));
  shown += next.length;
  $("#more").classList.toggle("hidden", shown >= lastResults.length);
}

// ---------- stijgers & dalers ----------
function renderMovers(period) {
  const m = S.movers[period];
  if (!m) return;
  const since = period === "start" ? "hun eerste meting" : `${PERIOD_LABEL[period]} (sinds ${fmtDate(m.ref)})`;
  $("#moversSummary").innerHTML = `Sinds ${since} werden <b class="chg up">${m.n_up.toLocaleString("nl-BE")}</b> producten duurder en <b class="chg down">${m.n_down.toLocaleString("nl-BE")}</b> goedkoper.`;
  const mk = (rows) => rows.filter(r => P[r[0]]).map(([id, v, old]) => compactRow(P[id], `${chg(v)}<small>${eur(old)} → ${eur(P[id].p)}</small>`)).join("") || `<p class="muted">Nog niet genoeg data.</p>`;
  $("#moversUp").innerHTML = mk(m.up);
  $("#moversDown").innerHTML = mk(m.down);
}

// ---------- promo's & nieuw ----------
function renderPromos() {
  const groups = {};
  for (const id of S.promos) { const p = P[id]; if (p) (groups[p.cat] ||= []).push(p); }
  $("#promoSummary").textContent = `${S.promos.length.toLocaleString("nl-BE")} producten zijn nu in promo. De korting zelf zit niet in de open data; je ziet de basisprijs, en bij meerstuksacties de prijs per stuk vanaf een bepaald aantal.`;
  $("#promoList").innerHTML = Object.entries(groups).map(([c, ps]) => `<h3>${esc(c)} <span class="muted small">(${ps.length})</span></h3><div class="list">${ps.map(p => row(p)).join("")}</div>`).join("");
}
function renderNew() {
  const ps = S.new.map(id => P[id]).filter(Boolean);
  $("#newList").innerHTML = ps.length ? ps.map(p => row(p, `<div class="sub">Eerst gezien op ${fmtDate(p.fs)}</div>`)).join("") : `<p class="muted">Geen nieuwe producten in de voorbije 30 dagen.</p>`;
}

// ---------- evolutie ----------
const COLORS = ["#e2001a", "#2563eb", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#ca8a04", "#db2777"];
function renderIndex() {
  const all = S.index["Alles"];
  if (!all || !window.Chart) return;
  const last = all[all.length - 1][1];
  $("#indexSummary").innerHTML = `Sinds ${fmtDate(all[0][0])} zijn de Colruyt-prijzen gemiddeld <b class="chg ${last >= 100 ? "up" : "down"}">${pct(last - 100)}</b> ${last >= 100 ? "gestegen" : "gedaald"}.`;
  const chips = $("#catChips");
  if (!chips.children.length) {
    chips.innerHTML = Object.keys(S.index).filter(c => c !== "Alles").map(c => {
      const s = S.index[c], v = s[s.length - 1][1] - 100;
      return `<button class="chip" data-cat="${esc(c)}">${esc(c)} <span class="chg ${v >= 0 ? "up" : "down"}">${pct(v)}</span></button>`;
    }).join("");
    chips.onclick = (e) => {
      const b = e.target.closest("[data-cat]"); if (!b) return;
      const c = b.dataset.cat;
      if (selectedCats.has(c)) selectedCats.delete(c); else if (selectedCats.size < 7) selectedCats.add(c);
      b.classList.toggle("on", selectedCats.has(c));
      drawIndex();
    };
  }
  drawIndex();
}
function drawIndex() {
  const series = ["Alles", ...selectedCats];
  const datasets = series.map((c, i) => ({
    label: c, data: S.index[c].map(([d, v]) => ({ x: d, y: v })),
    borderColor: COLORS[i % COLORS.length], backgroundColor: COLORS[i % COLORS.length],
    borderWidth: c === "Alles" ? 3 : 1.6, pointRadius: 0, tension: 0.15,
  }));
  if (indexChart) indexChart.destroy();
  indexChart = new Chart($("#indexChart"), {
    type: "line", data: { datasets },
    options: { maintainAspectRatio: false, animation: false, interaction: { mode: "nearest", axis: "x", intersect: false },
      scales: { x: { type: "category", labels: S.index["Alles"].map(x => x[0]), ticks: { maxTicksLimit: 10, callback(v) { return fmtDate(this.getLabelForValue(v)); } } },
                y: { title: { display: true, text: "index" } } },
      plugins: { tooltip: { callbacks: { title: (it) => fmtDate(it[0].raw.x), label: (it) => `${it.dataset.label}: ${it.raw.y.toFixed(1)}` } } } },
  });
}

// ---------- detail ----------
async function getHistory(id) {
  const s = shardOf(id);
  if (!historyCache[s]) historyCache[s] = fetch(`data/history/${String(s).padStart(2, "0")}.json`).then(r => r.json());
  return (await historyCache[s])[id] || [];
}
async function openDetail(id) {
  const p = P[id]; if (!p) return;
  const search = encodeURIComponent(p.n);
  $("#detailBody").innerHTML = `<div class="dhead">${p.img ? `<img src="${esc(p.img)}" alt="">` : ""}<div>
    <h2>${esc(p.n)}</h2><div class="muted">${esc([p.b, p.c, p.cat].filter(Boolean).join(" · "))}</div>${badges(p)}
    <div style="margin-top:6px"><b style="font-size:22px">${eur(p.p)}</b> <span class="muted">${unitPrice(p)}</span>
    · <a href="https://www.colruyt.be/nl/producten?searchTerm=${search}" target="_blank" rel="noopener">bekijk op colruyt.be</a></div></div></div>`;
  $("#detailFacts").innerHTML = "";
  $("#detail").showModal();
  const h = await getHistory(id);
  const end = p.ls;
  const pts = h.map(([d, v, pr]) => ({ x: d, y: v, pr }));
  if (pts.length && pts[pts.length - 1].x < end) pts.push({ x: end, y: pts[pts.length - 1].y, pr: pts[pts.length - 1].pr });
  if (detailChart) detailChart.destroy();
  if (window.Chart && pts.length) {
    detailChart = new Chart($("#detailChart"), {
      type: "line",
      data: { datasets: [{ data: pts, stepped: true, borderColor: "#e2001a", borderWidth: 2,
        pointRadius: pts.map(x => x.pr ? 4 : 0), pointBackgroundColor: "#f59e0b", fill: false }] },
      options: { maintainAspectRatio: false, parsing: false, plugins: { legend: { display: false },
          tooltip: { callbacks: { title: (it) => fmtDate(it[0].raw.x), label: (it) => eur(it.raw.y) + (it.raw.pr ? " (promo)" : "") } } },
        scales: { x: { type: "category", labels: pts.map(x => x.x), ticks: { maxTicksLimit: 8, callback(v) { return fmtDate(this.getLabelForValue(v)); } } },
                  y: { ticks: { callback: (v) => eur(v) } } } },
    });
  }
  const prices = h.map(x => x[1]);
  const facts = [];
  if (prices.length) {
    facts.push(["Laagste ooit", eur(Math.min(...prices))], ["Hoogste ooit", eur(Math.max(...prices))]);
    facts.push(["Eerste prijs", `${eur(prices[0])}`, fmtDate(h[0][0])]);
    facts.push(["Prijswijzigingen", String(h.filter((x, i) => i && x[1] !== h[i - 1][1]).length)]);
  }
  if (p.d30 != null) facts.push(["Vorige maand", pct(p.d30)]);
  if (p.d365 != null) facts.push(["Vorig jaar", pct(p.d365)]);
  facts.push(["In tracker sinds", fmtDate(p.fs)]);
  $("#detailFacts").innerHTML = facts.map(([l, v, s]) => `<div class="fact"><span>${l}</span><b>${v}</b>${s ? `<span>${s}</span>` : ""}</div>`).join("");
}

// ---------- lijstje ----------
function updateListCount() { $("#listCount").textContent = Object.keys(list).length; }
function listProducts() {
  const ps = Object.keys(list).map(id => P[id]).filter(Boolean);
  if ($("#walkSort").checked) ps.sort((a, b) => (a.w ?? 1e9) - (b.w ?? 1e9));
  else ps.sort((a, b) => (a.cat || "").localeCompare(b.cat || "") || (a.n || "").localeCompare(b.n || ""));
  return ps;
}
function renderList() {
  const ps = listProducts();
  if (!ps.length) { $("#listItems").innerHTML = `<p class="muted">Je lijstje is leeg. Gebruik de <b>+</b> naast een product om het toe te voegen.</p>`; $("#listTotal").textContent = ""; return; }
  let total = 0;
  $("#listItems").innerHTML = ps.map(p => {
    const v = list[p.id], sub = listSub(p, v); total += sub;
    const lbl = typeof v === "object" ? `± ${v.g} g` : v;
    const each = typeof v === "object" ? `${eur(p.p)}/kg` : eur(p.p);
    return `<div class="row" data-id="${p.id}">${img(p)}
      <div><div class="name">${esc(p.n)}</div><div class="sub">${[esc(p.b), esc(p.c), each].filter(Boolean).join(" · ")}</div>${badges(p)}</div>
      <div class="price">${eur(sub)}</div>
      <div class="qty"><button data-qty="-1" data-id="${p.id}">−</button><b>${lbl}</b><button data-qty="1" data-id="${p.id}">+</button></div></div>`;
  }).join("");
  $("#listTotal").textContent = `Totaal (basisprijzen): ${eur(total)}`;
}
function listSub(p, v) { return typeof v === "object" ? (p.p || 0) * v.g / 1000 : (p.p || 0) * v; }
async function copyList() {
  const txt = listProducts().map(p => { const v = list[p.id]; return `${typeof v === "object" ? "± " + v.g + " g" : v + "×"} ${p.n}${p.c ? " (" + p.c + ")" : ""} - ${eur(listSub(p, v))}`; }).join("\n");
  try { await navigator.clipboard.writeText(txt); $("#copyList").textContent = "Gekopieerd ✓"; setTimeout(() => $("#copyList").textContent = "Kopieer als tekst", 1500); }
  catch { prompt("Kopieer je lijstje:", txt); }
}


// ---------- weekmenu & recepten ----------
const DAYS = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag"];
const EIWIT = { vega: "Vegetarisch", vis: "Vis", kip: "Kip", gehakt: "Gehakt", varken: "Varken", rund: "Rund" };
let eiwitFilter = "", swapPos = {};

function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
const recipeById = (id) => R && R.recepten.find(r => r.id === id);
const persons = () => Number($("#persons").value) || 2;

function initMenu() {
  if (!R) { document.querySelector('[data-tab="menu"]').classList.add("hidden"); return; }
  $("#persons").value = String(lsGet("colruyt-personen", 2));
  $("#persons").onchange = () => { lsSet("colruyt-personen", persons()); renderMenu(); };
  $("#menuToList").onclick = () => addToList(currentMenu());
  document.querySelectorAll("#eiwitFilter button").forEach(b => b.onclick = () => {
    document.querySelectorAll("#eiwitFilter button").forEach(x => x.classList.toggle("active", x === b));
    eiwitFilter = b.dataset.e; renderAllRecipes();
  });
}
function currentMenu() {
  const own = lsGet("colruyt-menu-" + R.week, null);
  const ids = (own && own.length === 5 ? own : R.menu).filter(recipeById);
  return ids.length ? ids : R.menu;
}
function setMenu(ids) { lsSet("colruyt-menu-" + R.week, ids); renderMenu(); }

// hoeveelheid voor n personen en kost van één ingrediënt
function ingNeed(e, r, n) { return e.q * n / (r.personen || 4); }
function ingCost(e, need) {
  const p = e.pid && P[e.pid];
  if (!p || !p.p) return null;
  if (e.k === "perkg") { const c = need / 1000 * p.p; return { p, packs: null, cart: c, used: c }; }
  const size = e.k === "perst" ? 1 : e.s;
  const packs = Math.max(1, Math.ceil(need / size - 1e-9));
  return { p, packs, cart: packs * p.p, used: need / size * p.p };
}
function recipeCost(r, n) {
  let used = 0, cart = 0, promo = 0;
  for (const e of r.ing) {
    const c = ingCost(e, ingNeed(e, r, n)); if (!c) continue;
    used += c.used; if (!e.v) { cart += c.cart; promo += c.p.pr ? 1 : 0; }
  }
  return { used, cart, pp: used / n, promo };
}
function fmtAmt(q, u) {
  if (u === "st") { const v = Math.round(q * 2) / 2; return `${String(v).replace(".", ",")} st`; }
  if (q >= 1000) return `${(q / 1000).toFixed(q % 1000 ? 2 : 0).replace(".", ",").replace(/,?0+$/, "")} ${u === "ml" ? "l" : "kg"}`;
  return `${Math.round(q / (q > 100 ? 10 : 1)) * (q > 100 ? 10 : 1)} ${u}`;
}

// alle ingrediënten van een reeks recepten samen (zelfde product = één keer kopen)
function aggregate(ids, n) {
  const need = {};
  for (const id of ids) {
    const r = recipeById(id); if (!r) continue;
    for (const e of r.ing) {
      if (e.v || !e.pid) continue;
      const a = need[e.pid] ||= { e, q: 0 };
      a.q += ingNeed(e, r, n);
    }
  }
  return Object.values(need).map(({ e, q }) => ({ e, q, c: ingCost(e, q) })).filter(x => x.c);
}
function addToList(ids) {
  const items = aggregate(ids, persons());
  for (const { e, q, c } of items) {
    if (c.packs == null) { const cur = list[e.pid]; const g = Math.ceil(q / 50) * 50; list[e.pid] = { g: (cur && typeof cur === "object" ? cur.g : 0) + g }; }
    else list[e.pid] = (typeof list[e.pid] === "number" ? list[e.pid] : 0) + c.packs;
  }
  saveList();
  const total = items.reduce((s, x) => s + x.c.cart, 0);
  alertSoft(`${items.length} producten op je lijstje gezet (± ${eur(total)}).`);
}
function alertSoft(msg) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.className = "show"; clearTimeout(t._h); t._h = setTimeout(() => t.className = "", 2600);
}

function renderMenu() {
  if (!R) return;
  const n = persons(), ids = currentMenu();
  const [y, w] = R.week.split("-W");
  if (ids.length < 5) { $("#menuSummary").textContent = "Nog geen weekmenu: er zijn te weinig recepten waarvoor alle ingrediënten gevonden werden."; $("#menuDays").innerHTML = ""; renderAllRecipes(); return; }
  $("#menuTitle").textContent = `Weekmenu week ${Number(w)}`;
  $("#menuDays").innerHTML = ids.map((id, i) => {
    const r = recipeById(id), c = recipeCost(r, n);
    return `<div class="card">
      <div class="day">${DAYS[i]}</div>
      <div class="title" data-recipe="${r.id}">${esc(r.naam)}</div>
      <div class="meta">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit}${c.promo ? ` · <span class="b promo">${c.promo} in promo</span>` : ""}</div>
      <div><span class="cost">${eur(c.pp)}</span> <span class="muted small">per portie</span></div>
      <div class="actions"><button class="ghost" data-recipe="${r.id}">Recept</button><button class="ghost" data-swap="${i}">Ander recept</button></div>
    </div>`;
  }).join("");
  const agg = aggregate(ids, n), weekCart = agg.reduce((s, x) => s + x.c.cart, 0);
  const portions = ids.reduce((s, id) => s + recipeCost(recipeById(id), n).used, 0);
  $("#menuSummary").innerHTML = `5 avondmaaltijden voor ${n} ${n === 1 ? "persoon" : "personen"}: <b>${eur(portions / (5 * n))}</b> per portie gemiddeld.
    Boodschappen voor de hele week: ongeveer <b>${eur(weekCart)}</b> (hele verpakkingen, zonder voorraadkast zoals olie en kruiden).`;
  document.querySelectorAll("[data-swap]").forEach(b => b.onclick = () => swapDay(Number(b.dataset.swap)));
  renderAllRecipes();
}
function swapDay(i) {
  const n = persons(), ids = currentMenu().slice();
  const ranked = R.recepten.filter(r => !r.mist.length).map(r => [r, recipeCost(r, n).pp]).sort((a, b) => a[1] - b[1]).map(x => x[0].id);
  const options = ranked.filter(id => !ids.includes(id));
  if (!options.length) return;
  swapPos[i] = ((swapPos[i] ?? -1) + 1) % options.length;
  ids[i] = options[swapPos[i]];
  setMenu(ids);
}
function renderAllRecipes() {
  const n = persons(), inMenu = new Set(currentMenu());
  const rs = R.recepten.filter(r => !eiwitFilter || r.eiwit === eiwitFilter)
    .map(r => [r, recipeCost(r, n)]).sort((a, b) => a[1].pp - b[1].pp);
  $("#allRecipes").innerHTML = rs.map(([r, c]) => `<div class="row rrow" data-recipe="${r.id}">
      <div><div class="name">${esc(r.naam)}${inMenu.has(r.id) ? ' <span class="b">in weekmenu</span>' : ""}</div>
      <div class="sub">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit}${c.promo ? ` · ${c.promo} ingrediënt(en) in promo` : ""}${r.mist.length ? ` · ontbreekt: ${esc(r.mist.join(", "))}` : ""}</div></div>
      <div class="price">${eur(c.pp)}<small>per portie</small></div></div>`).join("");
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-recipe]");
  if (t) { e.stopPropagation(); openRecipe(t.dataset.recipe); }
}, true);

function openRecipe(id) {
  const r = recipeById(id); if (!r) return;
  const n = persons(), c = recipeCost(r, n), ids = currentMenu();
  const rows = r.ing.map(e => {
    const need = ingNeed(e, r, n), k = ingCost(e, need);
    const prod = k ? `<div class="prod">${esc(k.p.n)}${k.p.pr ? ' <span class="b promo">promo</span>' : ""}</div>` : `<div class="prod">geen product gevonden</div>`;
    const buy = !k ? "" : k.packs == null ? `± ${fmtAmt(need, e.u)} à ${eur(k.p.p)}/kg` : `${k.packs} × ${eur(k.p.p)}`;
    return `<tr class="${e.v ? "v" : ""}"><td class="amt">${fmtAmt(need, e.u)}</td>
      <td>${esc(e.n)}${e.v ? ' <span class="muted small">(voorraadkast)</span>' : ""}${prod}</td>
      <td class="prc">${k ? eur(k.used) : "–"}<div class="prod">${buy}</div></td></tr>`;
  }).join("");
  $("#recipeBody").innerHTML = `<h2 style="margin:0 30px 4px 0">${esc(r.naam)}</h2>
    <p class="muted" style="margin:0 0 10px">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit} · voor ${n} ${n === 1 ? "persoon" : "personen"} ·
      <b>${eur(c.pp)}</b> per portie · in de winkel ± ${eur(c.cart)}</p>
    <div class="rtools">
      <button class="ghost" id="rToList">Ingrediënten op lijstje</button>
      ${ids.includes(r.id) ? "" : `<select id="rDay"><option value="">In weekmenu zetten op…</option>${DAYS.map((d, i) => `<option value="${i}">${d}</option>`).join("")}</select>`}
    </div>
    <table class="ings">${rows}</table>
    <p class="muted small">Prijs per ingrediënt = het deel dat je gebruikt. Daaronder: wat je in de winkel koopt.</p>
    <h3>Bereiding</h3><ol class="steps">${r.stappen.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`;
  $("#rToList").onclick = () => addToList([r.id]);
  const sel = $("#rDay");
  if (sel) sel.onchange = () => { if (sel.value === "") return; const m = currentMenu().slice(); m[Number(sel.value)] = r.id; setMenu(m); $("#recipeDlg").close(); };
  $("#recipeDlg").showModal();
}

init().catch(err => { $("#meta").textContent = "Kon de data niet laden: " + err.message; console.error(err); });
