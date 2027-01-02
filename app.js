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
function saveList() {
  try { localStorage.setItem("colruyt-lijst", JSON.stringify(list)); } catch {}
  if (window.Sync) Sync.touch("colruyt-lijst");
  saveListView();
  updateListCount();
}
// compacte kopie van het lijstje voor de gsm-pagina (die laadt geen productdata)
function saveListView() {
  const view = Object.entries(list).map(([k, v]) => {
    if (k.startsWith("t:")) return { k, n: v.t, q: v.n || 1, t: 1 };
    const p = P[k]; if (!p) return null;
    return { k, n: p.n, c: p.c || "", cat: p.cat || "", p: p.p, w: p.w ?? null, pr: p.pr || 0,
             ...(typeof v === "object" ? { g: v.g } : { q: v }) };
  }).filter(Boolean);
  const s = JSON.stringify(view);
  let old = null; try { old = localStorage.getItem("colruyt-lijst-view"); } catch {}
  if (s !== old) { try { localStorage.setItem("colruyt-lijst-view", s); } catch {} if (window.Sync) Sync.touch("colruyt-lijst-view"); }
}
function loadChecked() { return lsGet("colruyt-afgevinkt", {}); }

// no-cache: een pas toegevoegd recept moet meteen te vinden zijn
async function fetchRecipes() {
  try { return await fetch("data/recipes.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null); } catch { return null; }
}
// pagina bleef openstaan: bij terugkeren de recepten verversen
async function refreshRecipes() {
  if (document.visibilityState !== "visible" || !R) return;
  const old = JSON.stringify(R), nw = await fetchRecipes();
  if (!nw || JSON.stringify(nw) === old) return;
  R = nw;
  renderSearchRecipes();
  if ($("#tab-menu").classList.contains("active")) renderMenu();
  if ($("#tab-diepvries").classList.contains("active")) runFreezer();
}

async function init() {
  const [pr, st] = await Promise.all([fetch("data/products.json").then(r => r.json()), fetch("data/stats.json").then(r => r.json())]);
  P = pr.products; S = st; latest = st.latest;
  R = await fetchRecipes();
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
  $("#clearList").onclick = () => { if (confirm("Lijstje leegmaken?")) { list = {}; lsSet("colruyt-afgevinkt", {}); saveList(); renderList(); } };
  $("#removeChecked").onclick = () => {
    const ch = loadChecked(); for (const k of Object.keys(ch)) delete list[k];
    lsSet("colruyt-afgevinkt", {}); saveList(); renderList();
  };
  $("#stockChecked").onclick = () => {
    const ch = loadChecked(), ks = Object.keys(ch).filter(k => k in list);
    const lines = ks.map(k => stockLine(k, list[k]));
    for (const k of Object.keys(ch)) delete list[k];
    lsSet("colruyt-afgevinkt", {}); saveList(); renderList();
    Voorraad.purchase(lines);
  };
  initStock();
  initSyncUI();
  $("#copyList").onclick = copyList;
  document.addEventListener("click", onGlobalClick);
  document.addEventListener("visibilitychange", refreshRecipes);

  initMenu();
  await initBasis();
  initFreezer();
  saveListView();
  if (window.initTickets) { initTickets(); initReviewEvents(); initOverviewEvents(); }
  updateListCount();
  runSearch();
  renderMovers("maand");
  renderPromos();
  renderNew();
  const tab = location.hash.slice(1);
  if (tab && document.getElementById("tab-" + tab)) showTab(tab);
}

// ---------- voorraad (voorraad.js) ----------
function stockLine(k, v) {
  if (k.startsWith("t:")) return { n: v.t, q: v.n || 1 };
  const p = P[k] || { n: k };
  return { pid: k, n: p.n, q: typeof v === "number" ? v : 1, cat: p.cat || "", c: p.c || "" };
}
function initStock() {
  Voorraad.hooks.onList = () => list;
  Voorraad.hooks.toList = (x) => { const k = x.pid || "t:" + x.n; if (!list[k]) { list[k] = x.pid ? 1 : { t: x.n, n: 1 }; saveList(); } };
  Voorraad.hooks.search = (q) => {
    const ts = norm(q).split(/\s+/).filter(Boolean), out = [];
    for (const [id, t] of searchIndex) if (P[id].ls === latest && ts.every(w => t.includes(w))) out.push(P[id]);
    return out.sort((a, b) => a.n.length - b.n.length).slice(0, 7).map(p => ({ pid: p.id, n: p.n, c: p.c, cat: p.cat }));
  };
  Voorraad.mount($("#vrBox"));
}

function showTab(t) {
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
  document.querySelectorAll(".tab").forEach(s => s.classList.toggle("active", s.id === "tab-" + t));
  history.replaceState(null, "", "#" + t);
  if (t === "evolutie") renderIndex();
  if (t === "lijst") renderList();
  if (t === "voorraad") Voorraad.refresh();
  if (t === "menu") renderMenu();
  if (t === "basis") renderBasis();
  if (t === "tickets" && window.renderTickets) renderTickets();
  if (t === "diepvries") { $("#dvPersons").value = String(persons()); runFreezer(); }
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
  const tk = e.target.closest("[data-tick]");
  if (tk) { e.stopPropagation(); const ch = loadChecked(), k = tk.dataset.tick; if (ch[k]) delete ch[k]; else ch[k] = true; lsSet("colruyt-afgevinkt", ch); renderList(); return; }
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
    if (cur && typeof cur === "object" && "t" in cur) { cur.n = Math.max(0, (cur.n || 1) + d); if (!cur.n) delete list[id]; }
    else if (cur && typeof cur === "object") { cur.g = Math.max(0, cur.g + d * 100); if (!cur.g) delete list[id]; }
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
  renderSearchRecipes();
}
// passende recepten boven de producten
function renderSearchRecipes() {
  const q = $("#q").value.trim(), box = $("#qRecipes");
  const rs = R && norm(q).length >= 3 ? findRecipes(q) : [];
  box.classList.toggle("hidden", !rs.length);
  if (!rs.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<h3>Recepten</h3><div class="list">${rs.slice(0, 3).map(x => recipeRow(x)).join("")}</div>
    ${rs.length > 3 ? `<button class="ghost small" id="qRecipesAll">Alle ${rs.length} recepten tonen</button>` : ""}<h3>Producten</h3>`;
  const b = $("#qRecipesAll");
  if (b) b.onclick = () => {
    $("#rq").value = q; setEiwit(""); showTab("menu");
    $("#allRecipesTitle").scrollIntoView({ block: "start" });
  };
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
function textItems() { return Object.entries(list).filter(([k]) => k.startsWith("t:")).map(([k, v]) => ({ k, t: v.t, n: v.n || 1 })).sort((a, b) => a.t.localeCompare(b.t)); }
function renderList() {
  const ps = listProducts(), tx = textItems();
  if (!ps.length && !tx.length) { $("#listItems").innerHTML = `<p class="muted">Je lijstje is leeg. Gebruik de <b>+</b> naast een product om het toe te voegen.</p>`; $("#listTotal").textContent = ""; return; }
  let total = 0; const ch = loadChecked();
  $("#listItems").innerHTML = ps.map(p => {
    const v = list[p.id], sub = listSub(p, v); total += sub;
    const lbl = typeof v === "object" ? `± ${v.g} g` : v;
    const each = typeof v === "object" ? `${eur(p.p)}/kg` : eur(p.p);
    return `<div class="row${ch[p.id] ? " done" : ""}" data-id="${p.id}">${img(p)}
      <div><div class="name"><button class="tick" data-tick="${p.id}" title="Afvinken">${ch[p.id] ? "✓" : ""}</button>${esc(p.n)}</div><div class="sub">${[esc(p.b), esc(p.c), each].filter(Boolean).join(" · ")}</div>${badges(p)}</div>
      <div class="price">${eur(sub)}</div>
      <div class="qty"><button data-qty="-1" data-id="${p.id}">−</button><b>${lbl}</b><button data-qty="1" data-id="${p.id}">+</button></div></div>`;
  }).join("");
  $("#listItems").insertAdjacentHTML("afterbegin", tx.map(x => `<div class="row textitem${ch[x.k] ? " done" : ""}"><div class="noimg">✎</div>
      <div><div class="name"><button class="tick" data-tick="${esc(x.k)}" title="Afvinken">${ch[x.k] ? "✓" : ""}</button>${esc(x.t)}</div><div class="sub">geen Colruyt-product gekoppeld</div></div><div class="price">–</div>
      <div class="qty"><button data-qty="-1" data-id="${esc(x.k)}">−</button><b>${x.n}</b><button data-qty="1" data-id="${esc(x.k)}">+</button></div></div>`).join(""));
  $("#listTotal").textContent = `Totaal (basisprijzen): ${eur(total)}${tx.length ? " + " + tx.length + " product(en) zonder prijs" : ""}`;
  for (const b of ["#removeChecked", "#stockChecked"]) $(b).classList.toggle("hidden", !Object.keys(ch).some(k => k in list));
}
function listSub(p, v) { return typeof v === "object" ? (p.p || 0) * v.g / 1000 : (p.p || 0) * v; }
async function copyList() {
  const txt = textItems().map(x => `${x.n}× ${x.t}`).concat(listProducts().map(p => { const v = list[p.id]; return `${typeof v === "object" ? "± " + v.g + " g" : v + "×"} ${p.n}${p.c ? " (" + p.c + ")" : ""} - ${eur(listSub(p, v))}`; })).join("\n");
  try { await navigator.clipboard.writeText(txt); $("#copyList").textContent = "Gekopieerd ✓"; setTimeout(() => $("#copyList").textContent = "Kopieer als tekst", 1500); }
  catch { prompt("Kopieer je lijstje:", txt); }
}


// ---------- weekmenu & recepten ----------
const DAYS = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag"];
const EIWIT = { vega: "Vegetarisch", vis: "Vis", kip: "Kip", gehakt: "Gehakt", varken: "Varken", rund: "Rund", gevogelte: "Gevogelte" };
let eiwitFilter = "", swapPos = {};

function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} if (window.Sync) Sync.touch(k); }
const recipeById = (id) => R && R.recepten.find(r => r.id === id);
const persons = () => Number($("#persons").value) || 2;

function initMenu() {
  if (!R) { document.querySelector('[data-tab="menu"]').classList.add("hidden"); return; }
  $("#persons").value = String(lsGet("colruyt-personen", 2));
  $("#persons").onchange = () => { lsSet("colruyt-personen", persons()); renderMenu(); };
  $("#menuToList").onclick = () => addToList(currentMenu());
  $("#menuChoose").onclick = chooseMenu;
  $("#menuShuffle").onclick = shuffleMenu;
  document.querySelectorAll("#eiwitFilter button").forEach(b => b.onclick = () => { setEiwit(b.dataset.e); renderAllRecipes(); });
  $("#rq").addEventListener("input", renderAllRecipes);
}
function setEiwit(e) {
  eiwitFilter = e;
  document.querySelectorAll("#eiwitFilter button").forEach(x => x.classList.toggle("active", x.dataset.e === e));
}
function currentMenu() {
  const own = lsGet("colruyt-menu-" + R.week, null);
  const ids = (own && own.length === 5 ? own : R.menu).filter(recipeById);
  return ids.length ? ids : R.menu;
}
// ---- seizoensgroenten (maanden komen uit seizoen.json) ----
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
function menuMonth() { // maand van de maandag van het weekmenu
  const [y, w] = R.week.split("-W").map(Number), d = new Date(Date.UTC(y, 0, 4));
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7 + (w - 1) * 7);
  return d.getUTCMonth() + 1;
}
const inSeason = (g) => ((R.seizoen || {})[g.replace("*", "")] || []).includes(menuMonth());
const seasonVeg = (r) => (r.gr || []).filter(inSeason).map(g => g.replace("*", ""));
// kleiner dan 1 = voorrang; houd dit gelijk met season_factor() in scripts/update.py
function seasonFactor(r) {
  const bad = (r.gr || []).filter(g => !g.startsWith("*") && !inSeason(g)).length;
  return 0.75 ** Math.min(seasonVeg(r).length, 2) * 1.25 ** Math.min(bad, 2);
}
function seasonBadge(r) {
  const v = seasonVeg(r);
  return v.length ? ` · <span class="b bio" title="Seizoensgroente in ${MAANDEN[menuMonth() - 1]}">seizoen: ${esc(v.join(", "))}</span>` : "";
}
// hele menu in één keer wisselen: goedkope recepten en seizoensgroenten met wat toeval, 1 vegetarisch, max. 2 per soort eiwit
function shuffleMenu() {
  const n = persons(), now = new Set(currentMenu());
  const pool = R.recepten.filter(r => !r.mist.length)
    .map(r => [r, recipeCost(r, n).pp * (0.7 + Math.random() * 0.8) * seasonFactor(r)])
    .sort((a, b) => a[1] - b[1]).map(x => x[0]);
  const fresh = pool.filter(r => !now.has(r.id));
  const kind = (r) => /pasta|penne|spaghetti|macaroni|lasagne|tagliatelle|gnocchi|ravioli|linten/i.test(r.naam) ? "pasta"
    : /soep/i.test(r.naam) ? "soep" : /rijst|risotto|nasi|bami|curry|dahl/i.test(r.naam) ? "rijst" : "ander";
  const maxKind = { pasta: 2, soep: 1, rijst: 2, ander: 5 };
  const menu = [], per = {}, perKind = {}, veg = (r) => (r.gr || []).map(g => g.replace("*", ""));
  const take = (r) => { menu.push(r); per[r.eiwit] = (per[r.eiwit] || 0) + 1; perKind[kind(r)] = (perKind[kind(r)] || 0) + 1; };
  const vega = fresh.find(r => r.eiwit === "vega"); if (vega) take(vega);
  for (const r of fresh.concat(pool)) {
    if (menu.length === 5) break;
    if (menu.includes(r) || (per[r.eiwit] || 0) >= 2 || (perKind[kind(r)] || 0) >= maxKind[kind(r)]) continue;
    if (veg(r).some(g => menu.some(x => veg(x).includes(g)))) continue; // niet twee keer dezelfde groente
    take(r);
  }
  if (menu.length < 5) return;
  for (let i = menu.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [menu[i], menu[j]] = [menu[j], menu[i]]; }
  swapPos = {};
  setMenu(menu.map(r => r.id));
  alertSoft("Nieuw weekmenu voorgesteld. Niet goed? Klik nog eens.");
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
function recipeCost(r, n, have) {
  let used = 0, cart = 0, promo = 0;
  for (const [i, e] of r.ing.entries()) {
    if (have && have.has(i)) continue;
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
function aggregate(ids, n, skip) {
  const need = {};
  for (const id of ids) {
    const r = recipeById(id); if (!r) continue;
    const sk = (skip && skip[id]) || new Set();
    for (const [i, e] of r.ing.entries()) {
      if (e.v || !e.pid || sk.has(i)) continue;
      const a = need[e.pid] ||= { e, q: 0 };
      a.q += ingNeed(e, r, n);
    }
  }
  return Object.values(need).map(({ e, q }) => ({ e, q, c: ingCost(e, q) })).filter(x => x.c);
}
function addToList(ids, skip, n) {
  const items = aggregate(ids, n || persons(), skip);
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
  if (ids.length < 5) { $("#menuSummary").textContent = "Nog geen weekmenu: er zijn te weinig recepten waarvoor alle ingrediënten gevonden werden."; $("#menuDays").innerHTML = ""; $("#menuPantry").innerHTML = ""; renderAllRecipes(); return; }
  $("#menuTitle").textContent = `Weekmenu ${weekLabel(R.week)}`;
  $("#menuDays").innerHTML = ids.map((id, i) => {
    const r = recipeById(id), c = recipeCost(r, n);
    return `<div class="card">
      <div class="day">${DAYS[i]}</div>
      <div class="title" data-recipe="${r.id}">${esc(r.naam)}</div>
      <div class="meta">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit}${c.promo ? ` · <span class="b promo">${c.promo} in promo</span>` : ""}${seasonBadge(r)}</div>
      <div><span class="cost">${eur(c.pp)}</span> <span class="muted small">per portie</span></div>
      <div class="actions"><button class="ghost" data-recipe="${r.id}">Recept</button><button class="ghost" data-swap="${i}">Ander recept</button></div>
    </div>`;
  }).join("");
  const agg = aggregate(ids, n), weekCart = agg.reduce((s, x) => s + x.c.cart, 0);
  const portions = ids.reduce((s, id) => s + recipeCost(recipeById(id), n).used, 0);
  $("#menuSummary").innerHTML = `5 avondmaaltijden voor ${n} ${n === 1 ? "persoon" : "personen"}: <b>${eur(portions / (5 * n))}</b> per portie gemiddeld.
    Boodschappen voor de hele week: ongeveer <b>${eur(weekCart)}</b> (hele verpakkingen, zonder voorraadkast zoals olie en kruiden).`
    + (R.seizoen ? `<br>Groenten van het seizoen in ${MAANDEN[menuMonth() - 1]}: ${esc(Object.keys(R.seizoen).filter(inSeason).join(", "))}.` : "");
  const pantry = pantryItems(ids);
  $("#menuPantry").innerHTML = pantry.length ? `<h3>Voorraadkast deze week <span class="muted small">(tik op + als iets op is)</span></h3>
    <div class="pantry">${pantry.map(x => `<div class="pitem">${pantryBtn(x.pid)}<div><div>${esc(x.n)}</div><div class="muted small">${esc(x.p.n)} · ${eur(x.p.p)}</div></div></div>`).join("")}</div>` : "";
  document.querySelectorAll("[data-swap]").forEach(b => b.onclick = () => swapDay(Number(b.dataset.swap)));
  renderHistory();
  renderAllRecipes();
}
function swapDay(i) {
  const n = persons(), ids = currentMenu().slice();
  const ranked = R.recepten.filter(r => !r.mist.length).map(r => [r, recipeCost(r, n).pp * seasonFactor(r)]).sort((a, b) => a[1] - b[1]).map(x => x[0].id);
  const options = ranked.filter(id => !ids.includes(id));
  if (!options.length) return;
  swapPos[i] = ((swapPos[i] ?? -1) + 1) % options.length;
  ids[i] = options[swapPos[i]];
  setMenu(ids);
}
// Recepten waarin elk zoekwoord voorkomt (naam, soort of ingrediënt).
// Volgorde: meeste zoekwoorden in de naam, dan wat volledig te koop is, dan de goedkoopste.
function findRecipes(q, eiwit) {
  const terms = norm(q).split(/[^a-z0-9]+/).filter(Boolean), n = persons();
  // heel korte woorden ("ui", "ei") enkel als heel woord of meervoud, anders passen ze overal ("uit", "fruit")
  const hit = (text, t) => t.length < 3 ? new RegExp(` ${t}(en|eren|tjes)? `).test(text) : text.includes(t);
  const flat = (s) => ` ${norm(s).replace(/[^a-z0-9]+/g, " ")} `;
  return R.recepten.filter(r => !eiwit || r.eiwit === eiwit).map(r => {
    const naam = flat(r.naam), alles = naam + flat(`${EIWIT[r.eiwit] || r.eiwit} ${r.ing.map(e => e.n).join(" ")}`);
    return terms.every(t => hit(alles, t)) ? [r, recipeCost(r, n), terms.filter(t => hit(naam, t)).length] : null;
  }).filter(Boolean).sort((a, b) => b[2] - a[2] || (a[0].mist.length > 0) - (b[0].mist.length > 0) || a[1].pp - b[1].pp);
}
function renderAllRecipes() {
  const q = $("#rq").value.trim(), inMenu = new Set(currentMenu());
  const rs = findRecipes(q, eiwitFilter);
  $("#rqCount").textContent = q ? `${rs.length} ${rs.length === 1 ? "recept" : "recepten"}` : "";
  $("#allRecipes").innerHTML = rs.length ? rs.map(x => recipeRow(x, inMenu.has(x[0].id))).join("")
    : `<p class="muted">Geen recept gevonden${q ? ` met "${esc(q)}"` : ""}${eiwitFilter ? ` bij ${EIWIT[eiwitFilter]}` : ""}.</p>`;
}
function recipeRow([r, c], inMenu) {
  return `<div class="row rrow" data-recipe="${r.id}">
      <div><div class="name">${esc(r.naam)}${inMenu ? ' <span class="b">in weekmenu</span>' : ""}</div>
      <div class="sub">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit}${c.promo ? ` · ${c.promo} ingrediënt(en) in promo` : ""}${seasonBadge(r)}${r.mist.length ? ` · ontbreekt: ${esc(r.mist.join(", "))}` : ""}</div></div>
      <div class="price">${eur(c.pp)}<small>per portie</small></div></div>`;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-recipe]");
  if (t) { e.stopPropagation(); openRecipe(t.dataset.recipe); }
}, true);

// voorraadkast: los op het lijstje zetten als het op is
function pantryBtn(pid) {
  return `<button class="add sm${list[pid] ? " in" : ""}" data-add="${pid}" title="Op lijstje (voorraadkast is op)">${list[pid] ? "✓" : "+"}</button>`;
}
function pantryItems(ids) {
  const seen = new Map();
  for (const id of ids) {
    const r = recipeById(id); if (!r) continue;
    for (const e of r.ing) if (e.v && e.pid && P[e.pid] && !seen.has(e.pid)) seen.set(e.pid, e.n);
  }
  return [...seen].map(([pid, n]) => ({ pid, n, p: P[pid] })).sort((a, b) => a.n.localeCompare(b.n, "nl"));
}
function openRecipe(id, have, nOverride) {
  const r = recipeById(id); if (!r) return;
  const stock = have ? [] : Voorraad.all(), thuis = r.ing.map(e => stock.length ? Voorraad.inHuis(e, stock) : null);
  have = have || new Set();
  const n = nOverride || persons(), c = recipeCost(r, n, have), ids = currentMenu();
  const rows = r.ing.map((e, i) => {
    const need = ingNeed(e, r, n), k = ingCost(e, need);
    if (have.has(i)) return `<tr class="v"><td class="amt">${fmtAmt(need, e.u)}</td><td>${esc(e.n)} <span class="b bio">heb je al</span></td><td class="prc">–</td></tr>`;
    const prod = k ? `<div class="prod">${esc(k.p.n)}${k.p.pr ? ' <span class="b promo">promo</span>' : ""}</div>` : `<div class="prod">geen product gevonden</div>`;
    const buy = !k ? "" : k.packs == null ? `± ${fmtAmt(need, e.u)} à ${eur(k.p.p)}/kg` : `${k.packs} × ${eur(k.p.p)}`;
    return `<tr class="${e.v ? "v" : ""}"><td class="amt">${fmtAmt(need, e.u)}</td>
      <td>${esc(e.n)}${e.v ? ' <span class="muted small">(voorraadkast)</span>' : ""}${thuis[i] ? " " + Voorraad.tag(thuis[i]) : ""}${prod}</td>
      <td class="prc">${k ? eur(k.used) : "–"}<div class="prod">${buy}</div>${e.v && k ? pantryBtn(k.p.id) : ""}</td></tr>`;
  }).join("");
  $("#recipeBody").innerHTML = `<h2 style="margin:0 30px 4px 0">${esc(r.naam)}</h2>
    <p class="muted" style="margin:0 0 10px">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit} · voor ${n} ${n === 1 ? "persoon" : "personen"} ·
      <b>${eur(c.pp)}</b> per portie${have.size ? " (zonder wat je al hebt)" : ""} · in de winkel ± ${eur(c.cart)}</p>
    <div class="rtools">
      <button class="ghost" id="rToList">${have.size ? "Ontbrekende ingrediënten op lijstje" : "Ingrediënten op lijstje"}</button>
      ${thuis.some((x, i) => x && !r.ing[i].v) ? '<button class="ghost" id="rMissing">Enkel wat ik niet in huis heb op lijstje</button>' : ""}
      <button class="ghost" id="rCooked">🍽 Gekookt: voorraad bijwerken</button>
      <button class="ghost" id="rPhone" title="Grote kookweergave op je gsm">📱 Op gsm tonen</button>
      ${ids.includes(r.id) ? "" : `<select id="rDay"><option value="">In weekmenu zetten op…</option>${DAYS.map((d, i) => `<option value="${i}">${d}</option>`).join("")}</select>`}
    </div>
    <div id="rPhoneBox" class="phonebox hidden"></div>
    <table class="ings">${rows}</table>
    <p class="muted small">Prijs per ingrediënt = het deel dat je gebruikt. Daaronder: wat je in de winkel koopt.</p>
    <h3>Bereiding</h3><ol class="steps">${r.stappen.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`;
  $("#rToList").onclick = () => addToList([r.id], { [r.id]: have }, n);
  if ($("#rMissing")) $("#rMissing").onclick = () => addToList([r.id], { [r.id]: new Set(thuis.flatMap((x, i) => x ? [i] : [])) }, n);
  $("#rCooked").onclick = () => { $("#recipeDlg").close(); Voorraad.cooked(r, n); };
  $("#rPhone").onclick = () => showRecipeQr(r.id, n);
  const sel = $("#rDay");
  if (sel) sel.onchange = () => { if (sel.value === "") return; const m = currentMenu().slice(); m[Number(sel.value)] = r.id; setMenu(m); $("#recipeDlg").close(); };
  $("#recipeDlg").showModal();
}

// QR-code naar de kookweergave (recept.html) om op je gsm te scannen
function showRecipeQr(id, n) {
  const box = $("#rPhoneBox");
  if (!box.classList.toggle("hidden")) {
    const url = location.href.replace(/[#?].*$/, "").replace(/index\.html$/, "").replace(/\/?$/, "/") + `recept.html#r=${encodeURIComponent(id)}&n=${n}`;
    let qr = "";
    try { const q = qrcode(0, "L"); q.addData(url); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch {}
    box.innerHTML = `${qr ? `<div class="qr">${qr}</div>` : ""}<div><b>Scan met je gsm</b> voor een grote kookweergave: ingrediënten en stappen afvinken, scherm blijft aan.<br>
      <a href="${esc(url)}" target="_blank">${esc(url)}</a></div>`;
  }
}

// ---------- basislijst ----------
const GROEPEN = ["Voeding", "Dranken", "Huishouden", "Verzorging", "Andere"];
let basis = [];
const uid = () => Math.random().toString(36).slice(2, 10);
function saveBasis() { lsSet("colruyt-basis", basis); }

async function initBasis() {
  basis = lsGet("colruyt-basis", null);
  if (!basis || !basis.length) {
    let def = [];
    try { def = await fetch("basislijst.json?v=" + Date.now()).then(r => r.ok ? r.json() : []); } catch {}
    basis = def.map(x => ({ id: uid(), naam: x.naam, groep: x.groep || "Andere", pid: x.pid || null, sel: false }));
    if (basis.length) try { localStorage.setItem("colruyt-basis", JSON.stringify(basis)); } catch {} // standaard: telt niet als wijziging
  }
  const add = () => {
    const naam = $("#basisNew").value.trim(); if (!naam) return;
    basis.push({ id: uid(), naam, groep: $("#basisGroep").value, pid: null, sel: true });
    saveBasis(); $("#basisNew").value = ""; renderBasis();
    openLink(basis[basis.length - 1].id);
  };
  $("#basisAdd").onclick = add;
  $("#basisNew").addEventListener("keydown", e => { if (e.key === "Enter") add(); });
  $("#basisToList").onclick = basisToList;
  $("#basisClear").onclick = () => { basis.forEach(b => b.sel = false); saveBasis(); renderBasis(); };
  $("#basisMore").onclick = () => $("#basisMoreBox").classList.toggle("hidden");
  $("#basisExport").onclick = exportBackup;
  $("#basisImport").onchange = importBackup;
  $("#basisReset").onclick = async () => {
    if (!confirm("Je basislijst vervangen door de standaardlijst? Je eigen aanpassingen gaan verloren.")) return;
    localStorage.removeItem("colruyt-basis"); if (window.Sync) Sync.touch("colruyt-basis"); basis = null;
    let def = []; try { def = await fetch("basislijst.json?v=" + Date.now()).then(r => r.ok ? r.json() : []); } catch {}
    basis = def.map(x => ({ id: uid(), naam: x.naam, groep: x.groep || "Andere", pid: x.pid || null, sel: false })); saveBasis(); renderBasis();
  };
  $("#basisList").addEventListener("click", onBasisClick);
  $("#basisList").addEventListener("change", (e) => {
    const cb = e.target.closest("[data-sel]"); if (!cb) return;
    const b = basis.find(x => x.id === cb.dataset.sel); b.sel = cb.checked; saveBasis(); renderBasis();
  });
  $("#linkQ").addEventListener("input", renderLinkResults);
  $("#linkNone").onclick = () => { setLink(null); };
}

function renderBasis() {
  const promoNames = [];
  const html = GROEPEN.map(g => {
    const items = basis.filter(b => (GROEPEN.includes(b.groep) ? b.groep : "Andere") === g).sort((a, b) => a.naam.localeCompare(b.naam));
    if (!items.length) return "";
    return `<h3>${g} <span class="muted small">(${items.length})</span></h3>` + items.map(b => {
      const p = b.pid && P[b.pid];
      const gone = p && p.ls !== latest;
      if (p && p.pr && !gone) promoNames.push(b.naam);
      const prod = !b.pid ? `<a data-link="${b.id}">product koppelen</a>`
        : !p ? `product niet gevonden · <a data-link="${b.id}">opnieuw koppelen</a>`
        : `<a data-detail="${b.pid}">${esc(p.n)}</a>${gone ? " · niet meer beschikbaar" : ""}${p.pr && !gone ? ' <span class="b promo">promo</span>' : ""}${p.red ? ' <span class="b red">rode prijs</span>' : ""}`;
      return `<div class="brow${b.sel ? " on" : ""}">
        <input type="checkbox" data-sel="${b.id}" ${b.sel ? "checked" : ""} aria-label="${esc(b.naam)} deze week">
        <div><div class="bname">${esc(b.naam)}</div><div class="bprod">${prod}</div></div>
        <div class="bprice">${p && p.p ? eur(p.p) : ""}</div>
        <div class="bacts"><button data-link="${b.id}" title="Ander product kiezen">🔗</button><button data-ren="${b.id}" title="Naam wijzigen">✎</button><button data-del="${b.id}" title="Verwijderen">🗑</button></div>
      </div>`;
    }).join("");
  }).join("");
  $("#basisList").innerHTML = html || `<p class="muted">Je basislijst is leeg. Voeg hierboven producten toe.</p>`;
  const n = basis.filter(b => b.sel).length;
  $("#basisCount").textContent = `${n} aangevinkt`;
  $("#basisToList").disabled = !n;
  $("#basisPromo").textContent = promoNames.length ? `Nu in promo: ${promoNames.join(", ")}` : "";
}
function onBasisClick(e) {
  const l = e.target.closest("[data-link]"); if (l) return openLink(l.dataset.link);
  const d = e.target.closest("[data-detail]"); if (d) return openDetail(d.dataset.detail);
  const r = e.target.closest("[data-ren]");
  if (r) { const b = basis.find(x => x.id === r.dataset.ren); const n = prompt("Nieuwe naam:", b.naam); if (n && n.trim()) { b.naam = n.trim(); const g = prompt(`Groep (${GROEPEN.join(", ")}):`, b.groep); if (g && GROEPEN.includes(g.trim())) b.groep = g.trim(); saveBasis(); renderBasis(); } return; }
  const x = e.target.closest("[data-del]");
  if (x) { const b = basis.find(y => y.id === x.dataset.del); if (confirm(`"${b.naam}" van je basislijst verwijderen?`)) { basis = basis.filter(y => y !== b); saveBasis(); renderBasis(); } }
}
function basisToList() {
  let n = 0;
  for (const b of basis.filter(b => b.sel)) {
    const p = b.pid && P[b.pid];
    if (p && p.ls === latest) {
      const cur = list[b.pid];
      if (cur && typeof cur === "object") cur.g += 500; else list[b.pid] = (cur || 0) + 1;
    } else {
      const k = "t:" + b.naam; list[k] = { t: b.naam, n: ((list[k] && list[k].n) || 0) + 1 };
    }
    n++;
  }
  saveList();
  alertSoft(`${n} producten op je lijstje gezet.`);
}

// koppelen aan een Colruyt-product
let linkId = null;
function openLink(id) {
  linkId = id; const b = basis.find(x => x.id === id);
  $("#linkTitle").textContent = `Product voor "${b.naam}"`;
  $("#linkQ").value = b.naam.replace(/\(.*?\)/g, "").trim();
  renderLinkResults();
  $("#linkDlg").showModal();
  $("#linkQ").focus();
}
function renderLinkResults() {
  const terms = norm($("#linkQ").value).split(/\s+/).filter(Boolean);
  let res = [];
  if (terms.length) for (const [id, text] of searchIndex) {
    const p = P[id];
    if (p.ls !== latest || !p.p) continue;
    if (terms.every(t => text.includes(t))) res.push(p);
  }
  res.sort((a, b) => (a.up || 999) - (b.up || 999) || a.p - b.p);
  $("#linkResults").innerHTML = res.slice(0, 60).map(p => `<div class="row" data-pick="${p.id}">${img(p)}
    <div><div class="name">${esc(p.n)}</div><div class="sub">${esc(p.cat)}${p.up ? " · " + unitPrice(p) : ""}${p.pr ? ' · <span class="b promo">promo</span>' : ""}</div></div>
    <div class="price">${eur(p.p)}</div></div>`).join("") || `<p class="muted">Geen producten gevonden. Probeer een ander woord.</p>`;
  $("#linkResults").querySelectorAll("[data-pick]").forEach(r => r.onclick = (e) => { e.stopPropagation(); setLink(r.dataset.pick); });
}
function setLink(pid) {
  const b = basis.find(x => x.id === linkId); if (b) { b.pid = pid; saveBasis(); }
  $("#linkDlg").close(); renderBasis();
}

// ---------- weekmenu kiezen & historie ----------
function weekLabel(week) {
  const [y, w] = week.split("-W").map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4)), mon = new Date(jan4);
  mon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (w - 1) * 7);
  const fri = new Date(mon); fri.setUTCDate(mon.getUTCDate() + 4);
  const f = (d) => d.toLocaleDateString("nl-BE", { day: "numeric", month: "short", timeZone: "UTC" });
  return `week ${w} · ${f(mon)} – ${f(fri)} ${y}`;
}
const history_ = () => lsGet("colruyt-historie", []);
function chooseMenu() {
  const n = persons(), ids = currentMenu();
  const agg = aggregate(ids, n), kar = agg.reduce((s, x) => s + x.c.cart, 0);
  const pp = ids.reduce((s, id) => s + recipeCost(recipeById(id), n).used, 0) / (5 * n);
  const h = history_().filter(x => x.week !== R.week);
  h.push({ week: R.week, ids, personen: n, pp: Math.round(pp * 100) / 100, kar: Math.round(kar * 100) / 100, gekozen: new Date().toISOString().slice(0, 10) });
  h.sort((a, b) => b.week.localeCompare(a.week));
  lsSet("colruyt-historie", h);
  alertSoft("Weekmenu opgeslagen in je historie.");
  renderMenu();
}
function renderHistory() {
  const h = history_(), cur = currentMenu();
  const mine = h.find(x => x.week === R.week);
  const same = mine && mine.ids.join() === cur.join();
  const btn = $("#menuChoose");
  btn.textContent = same ? "✓ Gekozen weekmenu" : mine ? "Wijzigingen opslaan" : "Kies dit als weekmenu";
  btn.classList.toggle("done", !!same);
  $("#historyBox").classList.toggle("hidden", !h.length);
  $("#historyList").innerHTML = h.map(x => `<div class="hist">
    <div class="hhead"><b>${weekLabel(x.week)}</b><span class="muted small">${x.personen} pers. · ${eur(x.pp)}/portie · ± ${eur(x.kar)}</span>
      <span class="spacer"></span>
      ${x.week === R.week ? '<span class="b">deze week</span>' : `<button class="ghost small" data-reuse="${x.week}">Opnieuw gebruiken</button>`}
      <button class="ghost small" data-hdel="${x.week}" title="Uit historie verwijderen">🗑</button></div>
    <div class="hchips">${x.ids.map((id, i) => { const r = recipeById(id); return `<span class="chip" data-recipe="${id}">${DAYS[i].slice(0, 2)}: ${esc(r ? r.naam : id)}</span>`; }).join("")}</div>
  </div>`).join("");
  $("#historyList").querySelectorAll("[data-reuse]").forEach(b => b.onclick = () => {
    const x = history_().find(y => y.week === b.dataset.reuse); setMenu(x.ids.filter(recipeById)); window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#historyList").querySelectorAll("[data-hdel]").forEach(b => b.onclick = () => {
    if (!confirm("Dit weekmenu uit je historie verwijderen?")) return;
    lsSet("colruyt-historie", history_().filter(y => y.week !== b.dataset.hdel)); renderMenu();
  });
}

// ---------- back-up (basislijst, historie, lijstje) ----------
function exportBackup() {
  const data = { versie: 1, datum: new Date().toISOString(), basislijst: basis, historie: history_(), lijstje: list, personen: persons() };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = `colruyt-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}
async function importBackup(e) {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!confirm("Je huidige basislijst, historie en lijstje vervangen door deze back-up?")) return;
    if (d.basislijst) { basis = d.basislijst; saveBasis(); }
    if (d.historie) lsSet("colruyt-historie", d.historie);
    if (d.lijstje) { list = d.lijstje; saveList(); }
    renderBasis(); alertSoft("Back-up teruggezet.");
  } catch { alert("Dit is geen geldig back-upbestand."); }
  e.target.value = "";
}

// ---------- diepvries: recepten bij wat je al hebt ----------
const DV_CHIPS = ["Gehakt", "Kipfilet", "Kippenbouten", "Vis", "Fishsticks", "Zalm", "Worst", "Spekblokjes", "Spinazie", "Erwten", "Broccoli", "Boontjes", "Prei", "Spruiten", "Wokgroenten", "Bladerdeeg"];
const DV_SYN = {
  vis: ["pangasius", "pangasiusfilet", "kabeljauw", "kabeljauwburgers", "fishsticks", "zalm", "zalmfilet", "tonijn"],
  kip: ["kipfilet", "kippenbouten", "kippenbillen", "kippenblokjes"], kippenvlees: ["kip"],
  worst: ["chipolata", "worst"], worstjes: ["chipolata"], braadworst: ["chipolata"], saucijzen: ["chipolata"],
  spek: ["spekblokjes"], spekjes: ["spekblokjes"], bonen: ["sperziebonen", "boontjes", "kidneybonen", "witte"], boontjes: ["sperziebonen"],
  hesp: ["ham", "hamblokjes"], ham: ["ham", "hamblokjes"], gehaktballen: ["gehakt"], balletjes: ["gehakt"],
  rundsvlees: ["gehakt", "hamburgers"], varkensvlees: ["varkensstoofvlees", "varkenskoteletten", "gyros"], stoofvlees: ["varkensstoofvlees"],
  kippenbouten: ["kippenbouten", "kippenbillen", "kippenbil"], kippenbillen: ["kippenbouten", "kippenbillen", "kippenbil"], kippenbout: ["kippenbouten", "kippenbillen"],
  kotelet: ["varkenskoteletten"], koteletten: ["varkenskoteletten"], frietjes: ["aardappelen"], puree: ["aardappelen"],
};
function initFreezer() {
  if (!R) { document.querySelector('[data-tab="diepvries"]').classList.add("hidden"); return; }
  $("#dvChips").innerHTML = DV_CHIPS.map(c => `<button class="chip" data-dv="${c}">${c}</button>`).join("");
  $("#dvChips").onclick = (e) => {
    const b = e.target.closest("[data-dv]"); if (!b) return;
    const cur = $("#dvQ").value.split(",").map(x => x.trim()).filter(Boolean);
    if (!cur.some(x => norm(x) === norm(b.dataset.dv))) cur.push(b.dataset.dv);
    dvStock = false;
    $("#dvQ").value = cur.join(", "); runFreezer();
  };
  $("#dvGo").onclick = () => { dvStock = false; runFreezer(); };
  $("#dvStock").onclick = () => { dvStock = true; $("#dvQ").value = ""; runFreezer(); };
  $("#dvQ").addEventListener("input", () => { dvStock = false; });
  $("#dvQ").addEventListener("keydown", e => { if (e.key === "Enter") runFreezer(); });
  $("#dvPersons").onchange = runFreezer;
  $("#dvResults").addEventListener("click", (e) => {
    const b = e.target.closest("[data-dvlist]");
    if (b) { e.stopPropagation(); const r = dvLast.find(x => x.r.id === b.dataset.dvlist); addToList([r.r.id], { [r.r.id]: r.have }, dvN()); return; }
    const o = e.target.closest("[data-dvopen]");
    if (o) { e.stopPropagation(); const r = dvLast.find(x => x.r.id === o.dataset.dvopen); openRecipe(r.r.id, r.have, dvN()); }
  }, true);
}
let dvLast = [], dvStock = false; // dvStock: zoeken met wat er in de voorraad zit
const dvN = () => Number($("#dvPersons").value) || 2;
function ingWords(e) {
  const p = e.pid && P[e.pid];
  return norm([e.n, ...(e.z || []), p ? p.n : ""].join(" ")).split(/[^a-z0-9]+/).filter(w => w.length > 2);
}
function termHits(term, words) {
  const t = norm(term).replace(/[^a-z0-9 ]/g, "").trim();
  if (!t) return false;
  const parts = t.split(/\s+/);
  const alts = [parts, ...((DV_SYN[t] || []).map(x => [x]))];
  return alts.some(ws => ws.every(w => words.some(x => x === w || (w.length >= 3 && x.startsWith(w)) || (x.length >= 4 && w.startsWith(x) && w.length - x.length <= 2))));
}
function runFreezer() {
  const terms = $("#dvQ").value.split(/[,;\n]| en /).map(x => x.trim()).filter(Boolean);
  const n = dvN();
  if (dvStock) return runFromStock(n);
  if (!terms.length) { $("#dvSummary").textContent = "Typ een product of kies er hierboven een."; $("#dvResults").innerHTML = ""; dvLast = []; return; }
  const res = [];
  for (const r of R.recepten) {
    if (r.mist.length) continue;
    const have = new Set(), used = new Set();
    r.ing.forEach((e, i) => {
      if (e.v) return;
      const words = ingWords(e);
      terms.forEach((t, ti) => { if (termHits(t, words)) { have.add(i); used.add(ti); } });
    });
    if (!have.size) continue;
    const c = recipeCost(r, n, have);
    const naam = norm(r.naam).split(/[^a-z0-9]+/).filter(w => w.length > 2);
    res.push({ r, have, used, c, inNaam: terms.filter(t => termHits(t, naam)).length });
  }
  res.sort((a, b) => b.used.size - a.used.size || b.inNaam - a.inNaam || a.c.cart - b.c.cart);
  dvLast = res;
  if (!res.length) {
    $("#dvSummary").innerHTML = `Geen recept gevonden met <b>${esc(terms.join(", "))}</b>. Probeer een algemener woord (bv. "vis" of "kip"), of vraag om een recept toe te voegen.`;
    $("#dvResults").innerHTML = ""; return;
  }
  $("#dvSummary").innerHTML = `${res.length} recept${res.length > 1 ? "en" : ""} met <b>${esc(terms.join(", "))}</b>, voor ${n} ${n === 1 ? "persoon" : "personen"}. Bovenaan: recepten die het meeste gebruiken, dan met je product in de naam, dan die het minst bijkopen vragen.`;
  renderFreezerRows(res, terms.length);
}
// recepten waarvoor je het meeste al in huis hebt (olie en kruiden tellen niet mee)
function runFromStock(n) {
  const items = Voorraad.all().filter(Voorraad.has), res = [];
  if (!items.length) { dvLast = []; $("#dvSummary").textContent = "Je voorraad is nog leeg. Vul eerst het tabblad Voorraad."; $("#dvResults").innerHTML = ""; return; }
  for (const r of R.recepten) {
    if (r.mist.length) continue;
    const have = new Set();
    r.ing.forEach((e, i) => { if (!e.v && Voorraad.inHuis(e, items)) have.add(i); });
    if (have.size) res.push({ r, have, used: have, c: recipeCost(r, n, have), rest: r.ing.filter(e => !e.v).length - have.size });
  }
  res.sort((a, b) => a.rest - b.rest || b.have.size - a.have.size || a.c.cart - b.c.cart);
  dvLast = res;
  $("#dvSummary").textContent = res.length ? `${res.length} recepten met iets uit je voorraad. Bovenaan staat waarvoor je het minst moet bijkopen. Kijk zelf nog na of je genoeg hebt.` : "Geen recept gevonden met wat er in je voorraad zit.";
  renderFreezerRows(res, 0);
}
function renderFreezerRows(res, nTerms) {
  $("#dvResults").innerHTML = res.slice(0, 40).map(({ r, have, used, c }) => {
    const haveNames = [...have].map(i => r.ing[i].n);
    const toBuy = r.ing.filter((e, i) => !e.v && !have.has(i)).map(e => e.n);
    return `<div class="row rrow" data-dvopen="${r.id}">
      <div><div class="name">${esc(r.naam)} ${nTerms > 1 ? `<span class="b">${used.size}/${nTerms} gebruikt</span>` : ""}</div>
        <div class="sub">${r.tijd} min · ${EIWIT[r.eiwit] || r.eiwit} · <span class="chg down">heb je al: ${esc(haveNames.join(", "))}</span></div>
        <div class="sub">nog kopen: ${esc(toBuy.join(", ")) || "niets"}</div>
        <div style="margin-top:6px"><button class="ghost small" data-dvlist="${r.id}">Ontbrekende op lijstje</button></div></div>
      <div class="price">${eur(c.cart)}<small>bijkopen</small><small>${eur(c.pp)}/portie</small></div></div>`;
  }).join("");
}

// ---------- synchronisatie (instellingen) ----------
function initSyncUI() {
  if (!window.Sync) return;
  const d = Sync.defaultRepo();
  $("#syncBtn").onclick = openSyncDlg;
  Sync.onStatus((st, info) => {
    const b = $("#syncBtn");
    b.dataset.st = Sync.enabled ? st : "uit";
    b.textContent = !Sync.enabled ? "☁ Niet gesynchroniseerd" : st === "bezig" ? "☁ Synchroniseren…" : st === "fout" ? "☁ Sync-fout" : `☁ Gesynchroniseerd ${info.lastSync ? info.lastSync.toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" }) : ""}`;
    b.title = info.lastError || "";
    if ($("#syncDlg").open) fillSyncDlg();
  });
  Sync.onChange(() => {
    list = loadList();
    const b = lsGet("colruyt-basis", null); if (b && b.length) basis = b;
    if (R) $("#persons").value = String(lsGet("colruyt-personen", 2));
    updateListCount();
    const t = (document.querySelector("#tabs button.active") || {}).dataset?.tab;
    if (t === "lijst") renderList(); if (t === "basis") renderBasis(); if (t === "menu") renderMenu(); if (t === "tickets" && window.renderTickets) renderTickets();
  });
  $("#syncConnect").onclick = async () => {
    const v = (id) => $(id).value.trim();
    if (!v("#syncOwner") || !v("#syncRepo")) { $("#syncMsg").textContent = "Vul je GitHub-gebruikersnaam en de naam van de repo in."; return; }
    if (!v("#syncToken") || v("#syncPw").length < 6) { $("#syncMsg").textContent = "Vul de GitHub-sleutel en een wachtwoord van minstens 6 tekens in."; return; }
    $("#syncMsg").textContent = "Verbinden…";
    try { await Sync.connect({ owner: v("#syncOwner"), repo: v("#syncRepo"), token: v("#syncToken"), pw: $("#syncPw").value }); $("#syncMsg").textContent = "Gekoppeld ✓"; fillSyncDlg(); }
    catch (e) { $("#syncMsg").textContent = "Mislukt: " + e.message; }
  };
  $("#syncNow").onclick = () => Sync.syncNow();
  $("#syncOff").onclick = () => { if (confirm("Synchronisatie op dit toestel uitzetten? Je gegevens blijven op dit toestel en in je repo staan.")) { Sync.disconnect(); fillSyncDlg(); } };
  $("#syncOwner").value = d.owner; $("#syncRepo").value = d.repo;
  if (Sync.enabled) Sync.syncNow();
  $("#syncBtn").textContent = Sync.enabled ? "☁ Synchroniseren…" : "☁ Niet gesynchroniseerd";
  $("#syncBtn").dataset.st = Sync.enabled ? "bezig" : "uit";
}
function openSyncDlg() { fillSyncDlg(); $("#syncDlg").showModal(); }
function fillSyncDlg() {
  const on = Sync.enabled, c = Sync.config();
  $("#syncSetup").classList.toggle("hidden", on);
  $("#syncOn").classList.toggle("hidden", !on);
  if (!on) return;
  const st = Sync.state;
  $("#syncInfo").textContent = `Gekoppeld aan ${c.owner}/${c.repo}. ${st.lastSync ? "Laatste synchronisatie: " + st.lastSync.toLocaleString("nl-BE") + "." : ""} ${st.lastError ? "Fout: " + st.lastError : ""}`;
  const base = location.href.replace(/[#?].*$/, "").replace(/index\.html$/, "").replace(/\/?$/, "/") + "lijst.html";
  const link = Sync.setupLink(base);
  $("#phoneLink").textContent = base;
  $("#phoneLink").href = base;
  $("#copySetup").onclick = async () => { try { await navigator.clipboard.writeText(link); $("#copySetup").textContent = "Gekopieerd ✓"; } catch { prompt("Koppellink:", link); } };
  try {
    const qr = qrcode(0, "L"); qr.addData(link); qr.make();
    $("#qrBox").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch { $("#qrBox").textContent = "(QR-code kon niet geladen worden; gebruik de kopieerknop)"; }
}

init().catch(err => { $("#meta").textContent = "Kon de data niet laden: " + err.message; console.error(err); });
