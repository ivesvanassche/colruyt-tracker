// Colruyt-prijzen — website (GitHub Pages, geen build nodig)
const SHARDS = 100;
const UNITS = { K: "kg", KG: "kg", L: "l", LT: "l", S: "stuk", ST: "stuk", P: "stuk", M: "m" };
const PERIOD_LABEL = { week: "de voorbije week", maand: "de voorbije maand", kwartaal: "het voorbije kwartaal", jaar: "het voorbije jaar", start: "hun eerste meting" };

let P = {}, S = {}, latest = "", searchIndex = [];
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
}

// ---------- rij-weergave ----------
function badges(p) {
  const b = [];
  if (p.pr) b.push(`<span class="b promo">Promo${p.pe ? " t/m " + fmtDate(p.pe) : ""}</span>`);
  if (p.qp) b.push(`<span class="b promo">vanaf ${esc(p.qpq)}: ${eur(p.qp)}</span>`);
  if (p.red) b.push(`<span class="b red">Rode prijs</span>`);
  if (p.bio) b.push(`<span class="b bio">Bio</span>`);
  if (p.hm) b.push(`<span class="b">Huismerk</span>`);
  if (p.ls !== latest) b.push(`<span class="b">Niet meer beschikbaar sinds ${fmtDate(p.ls)}</span>`);
  return b.length ? `<div class="badges">${b.join("")}</div>` : "";
}
function img(p) { return p.img ? `<img loading="lazy" src="${esc(p.img)}" alt="">` : `<div class="noimg"></div>`; }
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
  if (q) { const id = q.dataset.id; list[id] = Math.max(0, (list[id] || 0) + Number(q.dataset.qty)); if (!list[id]) delete list[id]; saveList(); renderList(); return; }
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
    const n = list[p.id], sub = (p.p || 0) * n; total += sub;
    return `<div class="row" data-id="${p.id}">${img(p)}
      <div><div class="name">${esc(p.n)}</div><div class="sub">${esc([p.b, p.c].filter(Boolean).join(" · "))} · ${eur(p.p)}</div>${badges(p)}</div>
      <div class="price">${eur(sub)}</div>
      <div class="qty"><button data-qty="-1" data-id="${p.id}">−</button><b>${n}</b><button data-qty="1" data-id="${p.id}">+</button></div></div>`;
  }).join("");
  $("#listTotal").textContent = `Totaal (basisprijzen): ${eur(total)}`;
}
async function copyList() {
  const txt = listProducts().map(p => `${list[p.id]}× ${p.n}${p.c ? " (" + p.c + ")" : ""} - ${eur((p.p || 0) * list[p.id])}`).join("\n");
  try { await navigator.clipboard.writeText(txt); $("#copyList").textContent = "Gekopieerd ✓"; setTimeout(() => $("#copyList").textContent = "Kopieer als tekst", 1500); }
  catch { prompt("Kopieer je lijstje:", txt); }
}

init().catch(err => { $("#meta").textContent = "Kon de data niet laden: " + err.message; console.error(err); });
