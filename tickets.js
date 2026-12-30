// Colruyt-prijzen — kassatickets inlezen (PDF, foto/screenshot of geplakte tekst), nakijken en analyseren.
// Gebruikt de globale functies en gegevens uit app.js.

const TK_KEY = "colruyt-tickets", TKMAP_KEY = "colruyt-ticketmap";
let tkDraft = null; // ticket dat nagekeken wordt
const loadTickets = () => lsGet(TK_KEY, []);
const saveTickets = (t) => lsSet(TK_KEY, t);
const tkMap = () => lsGet(TKMAP_KEY, {});
const loadScript = (src) => new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => ko(new Error("Kon " + src + " niet laden")); document.head.appendChild(s); });

function initTickets() {
  $("#tkFile").addEventListener("change", (e) => { readFiles([...e.target.files]); e.target.value = ""; });
  const dz = $("#tkDrop");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); readFiles([...e.dataTransfer.files]); });
  $("#tkExport").onclick = exportTickets;
  $("#tkPasteGo").onclick = () => { const t = $("#tkPaste").value.trim(); if (t) startReview(t, "tekst"); };
  document.addEventListener("paste", (e) => {
    if (!document.querySelector("#tab-tickets.active")) return;
    const f = [...(e.clipboardData?.files || [])].filter(x => x.type.startsWith("image/"));
    if (f.length) { e.preventDefault(); readFiles(f); }
  });
}

// ---------- inlezen ----------
async function readFiles(files) {
  for (const f of files) {
    try {
      tkStatus(`“${f.name}” lezen…`);
      let text;
      if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) text = await pdfText(f);
      else if (f.type.startsWith("image/")) text = await ocrText(f);
      else text = await f.text();
      if (!text.trim()) throw new Error("geen tekst gevonden");
      startReview(text, f.name);
      return; // één ticket tegelijk nakijken
    } catch (e) { tkStatus(`“${f.name}”: ${e.message}`, true); }
  }
}
async function pdfText(file) {
  if (!window.pdfjsLib) {
    await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const items = (await (await pdf.getPage(i)).getTextContent()).items.filter(it => it.str.trim());
    // groepeer tekststukjes per regel (zelfde hoogte), links naar rechts
    const rows = [];
    for (const it of items) {
      const y = it.transform[5], x = it.transform[4];
      let r = rows.find(r => Math.abs(r.y - y) < 3);
      if (!r) rows.push(r = { y, parts: [] });
      r.parts.push({ x, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y).forEach(r => out.push(r.parts.sort((a, b) => a.x - b.x).map(p => p.s).join("  ")));
  }
  return out.join("\n");
}
async function ocrText(file) {
  if (!window.Tesseract) await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js");
  tkStatus("Tekstherkenning bezig (de eerste keer duurt dit wat langer)…");
  const { data } = await Tesseract.recognize(file, "nld", { logger: m => { if (m.status === "recognizing text") tkStatus(`Tekstherkenning: ${Math.round(m.progress * 100)}%`); } });
  return data.text;
}
function tkStatus(msg, err) { const el = $("#tkStatus"); el.textContent = msg; el.classList.toggle("err", !!err); }

// ---------- tekst ontleden ----------
const num = (s) => parseFloat(String(s).replace(/\s/g, "").replace(",", "."));
const SKIP = /\b(sub)?totaal|te betalen|btw|tva|bancontact|maestro|visa|mastercard|payconiq|contant|cash|wisselgeld|terug|betaald|betaling|kaart|xtra|klant|kassa|ticket|transactie|terminal|merchant|\baid\b|autorisatie|saldo|punten|aantal art|artikelen|bedankt|tot ziens|openingsuren|ondernemingsnr|btw-nr|www\.|tel\.?\b|\bdatum\b|\buur\b|maaltijdcheque|ecocheque|edenred|sodexo|pluxee|rekening|^\*+$/i;
function parseTicket(text) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/[|]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  let datum = null, totaal = null;
  const regels = [];
  let pendingName = null;
  for (const l of lines) {
    const d = l.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/) || l.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (d && !datum) {
      datum = d[1].length === 4 ? `${d[1]}-${d[2]}-${d[3]}` : `${d[3].length === 2 ? "20" + d[3] : d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
    }
    const pm = l.match(/(-?\d{1,4}[.,]\d{2})\s*(?:€|eur)?\s*[a-d]?\s*$/i);
    if (/\btotaal\b|te betalen/i.test(l) && pm && !/sub/i.test(l)) { totaal = num(pm[1]); continue; }
    if (SKIP.test(l)) { pendingName = null; continue; }
    // hoeveelheidsregel: "2 x 1,29  2,58" of "0,512 kg x 9,36 €/kg  4,79"
    const qm = l.match(/^(\d+(?:[.,]\d{1,3})?)\s*(kg|st)?\s*[x×*]\s*(\d+[.,]\d{2})/i);
    if (qm) {
      const q = num(qm[1]), unit = num(qm[3]);
      const b = pm && pm.index > qm[0].length - 1 ? num(pm[1]) : Math.round(q * unit * 100) / 100;
      const last = pendingName ? null : regels[regels.length - 1];
      if (pendingName) { regels.push({ t: pendingName, q: qm[2] ? 1 : q, b, kg: qm[2] === "kg" ? q : undefined }); pendingName = null; }
      else if (last) { last.q = qm[2] === "kg" ? 1 : q; last.b = b; if (qm[2] === "kg") last.kg = q; }
      continue;
    }
    if (!pm) { if (/[a-z]{3,}/i.test(l) && l.length > 2) pendingName = l; continue; }
    let name = l.slice(0, pm.index).trim().replace(/\s+\d+\s*[x×]\s*$/i, "");
    const price = num(pm[1]);
    if (!/[a-z]{2,}/i.test(name)) { if (pendingName) { name = pendingName; } else continue; }
    pendingName = null;
    // korting op het vorige product
    if (price < 0 || /korting|promo|actie|reductie|voordeel/i.test(name)) {
      const last = regels[regels.length - 1];
      if (last) { last.b = Math.round((last.b + (price < 0 ? price : -Math.abs(price))) * 100) / 100; last.korting = true; }
      continue;
    }
    // "BONI SPAGHETTI 500G 2 x 0,89 1,78"
    const inline = name.match(/^(.*?)\s+(\d+)\s*[x×]\s*(\d+[.,]\d{2})$/i);
    if (inline) regels.push({ t: inline[1], q: +inline[2], b: price });
    else regels.push({ t: name, q: 1, b: price });
  }
  return { datum: datum || new Date().toISOString().slice(0, 10), totaal, regels };
}

// ---------- product zoeken bij een ticketregel ----------
function tkTokens(s) { return norm(s).replace(/(\d)[,.](\d)/g, "$1$2").split(/[^a-z0-9]+/).filter(w => w.length >= 2); }
function matchLine(text) {
  const m = tkMap()[norm(text)];
  if (m && P[m]) return { pid: m, sure: true };
  const tt = tkTokens(text);
  if (!tt.length) return null;
  let best = null, bestScore = 0;
  if (!window._nameTok) { window._nameTok = {}; for (const [id, p] of Object.entries(P)) if (p.ls === latest) _nameTok[id] = tkTokens(p.n); }
  for (const [id, pt] of Object.entries(_nameTok)) {
    let sc = 0;
    for (const w of tt) {
      if (pt.includes(w)) sc += 1;
      else if (w.length >= 3 && pt.some(x => x.startsWith(w))) sc += 0.75;
      else if (/^\d/.test(w)) sc += 0; else sc -= 0.15;
    }
    sc = sc / tt.length - pt.length * 0.003;
    if (sc > bestScore) { bestScore = sc; best = id; }
  }
  return bestScore >= 0.55 ? { pid: best, sure: false } : null;
}

// ---------- nakijken ----------
function startReview(text, bron) {
  const t = parseTicket(text);
  t.regels.forEach(r => { const m = matchLine(r.t); r.pid = m ? m.pid : null; r.zeker = m ? m.sure : false; });
  tkDraft = { ...t, bron, raw: text };
  $("#tkStock").checked = !t.datum || (Date.now() - new Date(t.datum)) / 864e5 < 8; // oud ticket: is al opgegeten
  tkStatus(t.regels.length ? `${t.regels.length} regels gevonden. Kijk ze na en sla op.` : "Geen productregels herkend. Voeg ze manueel toe of plak de tekst opnieuw.", !t.regels.length);
  renderReview();
}
function renderReview() {
  const box = $("#tkReview");
  if (!tkDraft) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const sum = tkDraft.regels.reduce((s, r) => s + (+r.b || 0), 0);
  const diff = tkDraft.totaal != null ? Math.round((sum - tkDraft.totaal) * 100) / 100 : null;
  $("#tkDate").value = tkDraft.datum;
  $("#tkTotal").value = tkDraft.totaal != null ? tkDraft.totaal.toFixed(2) : "";
  $("#tkSum").innerHTML = `Som van de regels: <b>${eur(sum)}</b>` + (diff == null ? "" : diff === 0 ? ` <span class="chg down">✓ klopt met het totaal</span>` : ` <span class="chg up">wijkt ${eur(Math.abs(diff))} af van het totaal</span>`);
  $("#tkRows").innerHTML = tkDraft.regels.map((r, i) => {
    const p = r.pid && P[r.pid];
    return `<tr>
      <td><input data-f="t" data-i="${i}" value="${esc(r.t)}"></td>
      <td class="num"><input data-f="q" data-i="${i}" value="${r.q}" inputmode="decimal"></td>
      <td class="num"><input data-f="b" data-i="${i}" value="${(+r.b).toFixed(2)}" inputmode="decimal"></td>
      <td>${p ? `<a data-tklink="${i}">${esc(p.n)}</a>${r.zeker ? "" : ' <span class="muted small">(gok)</span>'}` : `<a data-tklink="${i}" class="muted">product kiezen</a>`}</td>
      <td><button class="ghost small" data-tkdel="${i}" title="Regel verwijderen">✕</button></td></tr>`;
  }).join("");
}
function initReviewEvents() {
  $("#tkRows").addEventListener("change", (e) => {
    const f = e.target.dataset.f, i = +e.target.dataset.i; if (f == null) return;
    const r = tkDraft.regels[i];
    if (f === "t") { r.t = e.target.value; const m = matchLine(r.t); if (m) { r.pid = m.pid; r.zeker = m.sure; } }
    else r[f] = num(e.target.value) || 0;
    renderReview();
  });
  $("#tkRows").addEventListener("click", (e) => {
    const d = e.target.closest("[data-tkdel]"); if (d) { tkDraft.regels.splice(+d.dataset.tkdel, 1); renderReview(); return; }
    const l = e.target.closest("[data-tklink]"); if (l) openTicketLink(+l.dataset.tklink);
  });
  $("#tkDate").onchange = (e) => tkDraft.datum = e.target.value;
  $("#tkTotal").onchange = (e) => { tkDraft.totaal = e.target.value ? num(e.target.value) : null; renderReview(); };
  $("#tkAddRow").onclick = () => { tkDraft.regels.push({ t: "", q: 1, b: 0, pid: null }); renderReview(); };
  $("#tkCancel").onclick = () => { tkDraft = null; renderReview(); tkStatus(""); };
  $("#tkSave").onclick = saveDraft;
  $("#tkRaw").onclick = () => { $("#tkPaste").value = tkDraft.raw || ""; $("#tkPaste").scrollIntoView({ behavior: "smooth" }); };
}
// koppelen via het bestaande zoekvenster van de basislijst
let tkLinkIdx = null;
function openTicketLink(i) {
  tkLinkIdx = i;
  const r = tkDraft.regels[i];
  $("#linkTitle").textContent = `Product voor ticketregel "${r.t}"`;
  $("#linkQ").value = tkTokens(r.t).filter(w => !/^\d/.test(w)).join(" ");
  renderLinkResults();
  $("#linkDlg").showModal();
}
const _setLink = setLink;
setLink = function (pid) {
  if (tkLinkIdx == null) return _setLink(pid);
  const r = tkDraft.regels[tkLinkIdx]; tkLinkIdx = null;
  r.pid = pid; r.zeker = true;
  $("#linkDlg").close(); renderReview();
};
$("#linkDlg") && $("#linkDlg").addEventListener("close", () => { tkLinkIdx = null; });

function saveDraft() {
  const t = tkDraft;
  t.regels = t.regels.filter(r => r.t.trim() || r.b);
  const ticket = { id: uid(), datum: t.datum, totaal: t.totaal ?? Math.round(t.regels.reduce((s, r) => s + (+r.b || 0), 0) * 100) / 100,
    bron: t.bron, regels: t.regels.map(r => ({ t: r.t, q: r.q, b: r.b, pid: r.pid || null, ...(r.kg ? { kg: r.kg } : {}) })) };
  const all = loadTickets(); all.push(ticket); all.sort((a, b) => b.datum.localeCompare(a.datum)); saveTickets(all);
  // koppelingen onthouden voor de volgende keer
  const map = tkMap(); for (const r of t.regels) if (r.pid && r.t.trim()) map[norm(r.t)] = r.pid; lsSet(TKMAP_KEY, map);
  // gekochte producten van het lijstje halen
  let removed = 0;
  if ($("#tkTickOff").checked) {
    const ch = loadChecked();
    for (const r of t.regels) if (r.pid && list[r.pid] != null) { delete list[r.pid]; delete ch[r.pid]; removed++; }
    if (removed) { lsSet("colruyt-afgevinkt", ch); saveList(); }
  }
  if ($("#tkStock").checked) {
    const per = {};
    for (const r of t.regels) if (r.pid && P[r.pid] && r.b >= 0) { const l = per[r.pid] ||= { ...stockLine(r.pid, 0), q: 0 }; l.q += r.kg ? 1 : Math.max(1, Math.round(+r.q || 1)); }
    Voorraad.purchase(Object.values(per), { ticketDate: ticket.datum });
  }
  tkDraft = null; renderReview();
  tkStatus(`Ticket van ${fmtDate(ticket.datum)} opgeslagen (${eur(ticket.totaal)}).${removed ? ` ${removed} product(en) van je lijstje gehaald.` : ""}`);
  renderTickets();
}

// ---------- overzicht ----------
function ticketSum(t) { return t.totaal ?? t.regels.reduce((s, r) => s + (+r.b || 0), 0); }
function renderTickets() {
  const all = loadTickets();
  $("#tkEmpty").classList.toggle("hidden", all.length > 0);
  $("#tkOverview").classList.toggle("hidden", !all.length);
  if (!all.length) return;
  // per maand
  const months = {};
  for (const t of all) { const m = t.datum.slice(0, 7); months[m] = (months[m] || 0) + ticketSum(t); }
  const mk = Object.keys(months).sort().slice(-12), max = Math.max(...mk.map(k => months[k]));
  const nowM = new Date().toISOString().slice(0, 7);
  const mName = (k) => new Date(k + "-15").toLocaleDateString("nl-BE", { month: "short", year: "2-digit" });
  $("#tkKpis").innerHTML = `<div class="fact"><span>Deze maand</span><b>${eur(months[nowM] || 0)}</b></div>
    <div class="fact"><span>Gemiddeld per maand</span><b>${eur(mk.reduce((s, k) => s + months[k], 0) / mk.length)}</b></div>
    <div class="fact"><span>Tickets</span><b>${all.length}</b></div>
    <div class="fact"><span>Gemiddeld ticket</span><b>${eur(all.reduce((s, t) => s + ticketSum(t), 0) / all.length)}</b></div>`;
  $("#tkMonths").innerHTML = mk.map(k => `<div class="hbar"><span class="lbl">${mName(k)}</span><span class="track"><span style="width:${(months[k] / max * 100).toFixed(1)}%"></span></span><span class="val">${eur(months[k])}</span></div>`).join("");
  // per categorie (periode: laatste 3 maanden)
  const since = new Date(); since.setMonth(since.getMonth() - 3); const sinceS = since.toISOString().slice(0, 10);
  const cats = {};
  for (const t of all.filter(t => t.datum >= sinceS)) for (const r of t.regels) { const c = (r.pid && P[r.pid]?.cat) || "Niet gekoppeld"; cats[c] = (cats[c] || 0) + (+r.b || 0); }
  const ck = Object.entries(cats).sort((a, b) => b[1] - a[1]), cmax = ck.length ? ck[0][1] : 1;
  $("#tkCats").innerHTML = ck.map(([c, v]) => `<div class="hbar"><span class="lbl">${esc(c)}</span><span class="track"><span style="width:${(v / cmax * 100).toFixed(1)}%"></span></span><span class="val">${eur(v)}</span></div>`).join("") || `<p class="muted">Geen tickets in de laatste 3 maanden.</p>`;
  // basislijst bijleren
  const cnt = {};
  for (const t of all) for (const pid of new Set(t.regels.map(r => r.pid).filter(Boolean))) cnt[pid] = (cnt[pid] || 0) + 1;
  const inBasis = new Set(basis.map(b => b.pid));
  const sug = Object.entries(cnt).filter(([pid, n]) => n >= 2 && !inBasis.has(pid) && P[pid]).sort((a, b) => b[1] - a[1]).slice(0, 20);
  $("#tkLearn").innerHTML = sug.length ? sug.map(([pid, n]) => { const p = P[pid]; return `<div class="row rrow"><div><div class="name">${esc(p.n)}</div><div class="sub">${n}× gekocht · ${eur(p.p)}</div></div><div><button class="ghost small" data-learn="${pid}">+ Basislijst</button></div></div>`; }).join("")
    : `<p class="muted">Nog geen voorstellen. Producten die je op minstens 2 tickets koopt en nog niet op je basislijst staan, verschijnen hier.</p>`;
  // lijst van tickets
  $("#tkList").innerHTML = all.map(t => `<div class="row rrow" data-tkopen="${t.id}"><div><div class="name">${fmtDate(t.datum)}</div>
    <div class="sub">${t.regels.length} producten · ${t.regels.filter(r => !r.pid).length ? t.regels.filter(r => !r.pid).length + " niet gekoppeld" : "alles gekoppeld"}</div></div>
    <div class="price">${eur(ticketSum(t))}</div></div>`).join("");
}
function initOverviewEvents() {
  $("#tkLearn").addEventListener("click", (e) => {
    const b = e.target.closest("[data-learn]"); if (!b) return;
    const p = P[b.dataset.learn];
    const groep = /Onderhoud|Niet-voeding/.test(p.cat) ? "Huishouden" : /Lichaamsverzorging|Gezondheid|Baby/.test(p.cat) ? "Verzorging" : /Dranken|Wijn/.test(p.cat) ? "Dranken" : "Voeding";
    basis.push({ id: uid(), naam: p.n.replace(/^(BONI|EVERYDAY)\s+/i, "").replace(/\s+\d.*$/, "") || p.n, groep, pid: p.id, sel: false });
    saveBasis(); alertSoft(`${p.n} toegevoegd aan je basislijst.`); renderTickets();
  });
  $("#tkList").addEventListener("click", (e) => { const r = e.target.closest("[data-tkopen]"); if (r) openTicket(r.dataset.tkopen); });
}

// ---------- detail + prijscontrole ----------
function priceAtJs(h, date) { let a = null; for (const x of h) { if (x[0] <= date) a = x; else break; } return a; }
async function openTicket(id) {
  const t = loadTickets().find(x => x.id === id); if (!t) return;
  $("#tkDetailTitle").textContent = `Ticket van ${fmtDate(t.datum)} · ${eur(ticketSum(t))}`;
  $("#tkDetailBody").innerHTML = `<p class="muted">Prijzen controleren…</p>`;
  $("#tkDlg").showModal();
  let duurder = 0, goedkoper = 0, extra = 0;
  const rows = await Promise.all(t.regels.map(async (r) => {
    const p = r.pid && P[r.pid];
    let check = "";
    if (p && r.q > 0 && !r.kg) {
      const h = await getHistory(r.pid), at = priceAtJs(h, t.datum);
      const ref = at ? at[1] : p.p, paid = r.b / r.q;
      if (ref) {
        if (paid > ref * 1.02 + 0.01) { duurder++; extra += (paid - ref) * r.q; check = `<span class="chg up">duurder dan de lijstprijs ${eur(ref)}</span>`; }
        else if (paid < ref * 0.98 - 0.01) { goedkoper++; check = `<span class="chg down">${eur(ref - paid)} korting per stuk${at && at[2] ? " (promo)" : ""}</span>`; }
        else check = `<span class="muted">= lijstprijs</span>`;
      }
    }
    return `<tr><td>${esc(r.t)}${p ? `<div class="prod">${esc(p.n)}</div>` : `<div class="prod">niet gekoppeld</div>`}</td>
      <td class="num">${r.kg ? r.kg + " kg" : r.q}</td><td class="num">${eur(+r.b)}</td><td>${check}</td></tr>`;
  }));
  $("#tkDetailBody").innerHTML = `<p>${goedkoper ? `<b class="chg down">${goedkoper}×</b> goedkoper dan de lijstprijs (promo of korting). ` : ""}${duurder ? `<b class="chg up">${duurder}×</b> duurder dan de lijstprijs van die dag (samen ${eur(extra)}): kijk dit even na.` : "Geen producten duurder dan de lijstprijs."}</p>
    <p class="muted small">De lijstprijs komt uit de open data van één Colruyt-winkel; in jouw winkel kan die licht afwijken.</p>
    <table class="ings tk"><thead><tr><th>Product</th><th class="num">Aantal</th><th class="num">Betaald</th><th>Controle</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    <div class="toolbar"><button class="ghost danger" id="tkDel">Ticket verwijderen</button></div>`;
  $("#tkDel").onclick = () => { if (!confirm("Dit ticket verwijderen?")) return; saveTickets(loadTickets().filter(x => x.id !== id)); $("#tkDlg").close(); renderTickets(); };
}

// ---------- export (CSV, ; als scheiding, komma als decimaal: opent zo in Excel) ----------
function exportTickets() {
  const num = (v) => v == null || v === "" ? "" : String(Math.round(+v * 100) / 100).replace(".", ",");
  const cell = (v) => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [["datum", "ticket", "ticket_totaal", "tekst_op_ticket", "aantal", "kg", "bedrag", "product_id", "product", "categorie"]];
  for (const t of loadTickets().slice().sort((a, b) => a.datum.localeCompare(b.datum)))
    for (const r of t.regels) { const p = r.pid ? P[r.pid] : null;
      rows.push([t.datum, t.id, num(t.totaal), r.t, num(r.q), num(r.kg), num(r.b), r.pid || "", p ? p.n : "", p ? p.cat : ""]); }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `colruyt-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}
