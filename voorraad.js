// Voorraad: wat er in de voorraadkasten en de diepvries zit.
// Elk product heeft een eigen sleutel (colruyt-vr-<id>), zodat pc en gsm elkaars wijzigingen niet overschrijven.
(function () {
  const PRE = "colruyt-vr-", K_PL = "colruyt-vrplaatsen", K_KEUZE = "colruyt-vrkeuze", K_GEKOCHT = "colruyt-vrgekocht", K_OP = "colruyt-vropeten", K_OPV = "colruyt-vropeten-v";
  const LV = ["op", "bijna op", "genoeg"];
  const STD_PL = [{ id: "kast", n: "Voorraadkast", s: "kast" }, { id: "vries", n: "Diepvries", s: "vries" }];
  const hooks = { toList: null, onList: null, search: null }; // de site vult deze in; op de gsm gelden de standaarden

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} if (window.Sync) Sync.touch(k); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const vandaag = () => new Date().toLocaleDateString("sv-SE");
  const dagen = (a, b) => Math.round((new Date(a + "T12:00") - new Date(b + "T12:00")) / 864e5);

  // ---- gegevens ----
  // product: { id, n naam, pl plaats-id, m "tel"|"niv", q aantal, lv 0|1|2, min (bijna op vanaf), pid, c inhoud, cat, d eerst op tegen }
  function all() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PRE)) { const x = get(k, null); if (x && x.n) out.push(x); }
    }
    return out.sort((a, b) => a.n.localeCompare(b.n, "nl"));
  }
  const one = (id) => get(PRE + id, null);
  const save = (x) => { put(PRE + x.id, x); return x; };
  const del = (id) => put(PRE + id, null);
  const places = () => { const p = get(K_PL, null); return p && p.length ? p : STD_PL; };
  const placeOf = (x) => places().find(p => p.id === x.pl) || places()[0];
  const has = (x) => x.m === "niv" ? x.lv > 0 : x.q > 0;
  const isOp = (x) => !has(x);
  const low = (x) => x.m === "niv" ? x.lv < 2 : x.q <= (x.min || 0);
  const inhoud = (x) => x.c && !norm(x.n).includes(norm(x.c)) ? x.c : ""; // staat vaak al in de naam
  const stand = (x) => x.m === "niv" ? LV[x.lv] : String(x.q);

  // olie, bloem, kruiden ...: niet tellen
  const NIV = /olie\b|azijn|\bbloem\b|\b(bak)?meel\b|\bsuiker\b|zout\b|\bpeper\b|poeder\b|kruiden\b|nootmuskaat|oregano|tijm\b|basilicum|kaneel|komijn|laurier|kurkuma|masala|sambal|sojasaus|ketjap|mosterd|mayonaise|ketchup|honing|bouillon|paneermeel|maizena|sesamzaad/;
  const guessMode = (n) => { const t = norm(n); return NIV.test(t) && !/tonijn|sardien|sardine|ansjovis|makreel|\bin\b/.test(t) ? "niv" : "tel"; };
  function add(o) {
    const m = o.m || guessMode(o.n);
    return save({ id: uid(), n: o.n.trim(), pl: o.pl || places()[0].id, m, q: m === "tel" ? (o.q ?? 1) : 0, lv: m === "niv" ? (o.lv ?? 2) : 0,
      ...(o.pid ? { pid: String(o.pid) } : {}), ...(o.c ? { c: o.c } : {}), ...(o.cat ? { cat: o.cat } : {}), ...(o.d ? { d: o.d } : {}) });
  }

  // ---- herkennen: hoort dit product bij dit ingrediënt / deze aankoop? ----
  const STOP = new Set(["de", "het", "een", "van", "met", "voor", "en", "of", "in", "boni", "everyday", "colruyt", "vers", "verse", "diepvries"]);
  const words = (s) => norm(s).replace(/\([^)]*\)/g, " ").split(/[^a-z0-9]+/).filter(w => w.length > 1 && !/^\d/.test(w) && !STOP.has(w));
  const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 3 && Math.abs(a.length - b.length) <= 2 && (a.startsWith(b) || b.startsWith(a)))
    || (a === "ui" && b === "uien") || (a === "uien" && b === "ui") || (a === "olie" && b.endsWith("olie")) || (b === "olie" && a.endsWith("olie"));
  const within = (a, b) => a.length > 0 && a.every(w => b.some(v => same(w, v)));
  function forIng(e, items) {
    const pids = [e.pid, ...(e.alt || [])].filter(Boolean).map(String), w = words(e.n);
    const rank = (x) => x.pid && pids.includes(x.pid) ? 0 : within(w, words(x.n)) ? 1 : within(words(x.n), w) ? 2 : 9;
    return (items || all()).map(x => [rank(x), x]).filter(([r]) => r < 9)
      .sort((a, b) => isOp(a[1]) - isOp(b[1]) || a[0] - b[0]).map(([, x]) => x);
  }
  const inHuis = (e, items) => { const x = forIng(e, items)[0]; return x && has(x) ? x : null; };
  const tag = (x) => `<span class="vr-tag">in huis: ${x.m === "niv" ? LV[x.lv] : x.q + "×"}</span>`;

  // ---- op het boodschappenlijstje ----
  function toList(x) {
    if (hooks.toList) { hooks.toList(x); return; }
    const list = get("colruyt-lijst", {}), view = get("colruyt-lijst-view", []), k = x.pid || "t:" + x.n;
    if (list[k]) return;
    list[k] = x.pid ? 1 : { t: x.n, n: 1 };
    if (!view.some(v => v.k === k)) view.push(x.pid ? { k, n: x.n, c: x.c || "", cat: x.cat || "", p: 0, q: 1 } : { k, n: x.n, q: 1, t: 1 });
    put("colruyt-lijst", list); put("colruyt-lijst-view", view);
  }
  const onList = (x) => { const l = hooks.onList ? hooks.onList() : get("colruyt-lijst", {}); return !!l[x.pid || "t:" + x.n]; };

  // ---- hulpjes voor vensters ----
  function toast(msg) {
    let t = document.getElementById("vrToast");
    if (!t) { t = document.createElement("div"); t.id = "vrToast"; }
    document.body.appendChild(t); t.textContent = msg; t.className = "show"; clearTimeout(t._h); t._h = setTimeout(() => t.className = "", 2600);
  }
  function dialog(html) {
    const d = document.createElement("dialog"); d.className = "vr-dlg"; d.innerHTML = html;
    document.body.appendChild(d); d.addEventListener("close", () => d.remove());
    d.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) d.close(); });
    d.showModal(); return d;
  }
  const opts = (sel) => places().map(p => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(p.n)}</option>`).join("");
  const seg = (lv, attr) => `<span class="vr-seg">${[2, 1, 0].map(l => `<button type="button" class="l${l}${lv === l ? " on" : ""}" ${attr}="${l}">${LV[l]}</button>`).join("")}</span>`;

  // ---- aankopen in de voorraad ----
  // lines: [{ pid?, n, q, cat, c }]; ticketDate: enkel bij een kasticket, om niet dubbel te tellen wat al via de lijst binnenkwam
  function purchase(lines, { ticketDate, done } = {}) {
    let log = get(K_GEKOCHT, []).filter(g => dagen(vandaag(), g.d) <= 21);
    if (ticketDate) {
      lines = lines.map(l => {
        let q = l.q;
        for (const g of log) if (q > 0 && g.q > 0 && l.pid && g.pid === String(l.pid) && Math.abs(dagen(ticketDate, g.d)) <= 4) { const w = Math.min(q, g.q); q -= w; g.q -= w; }
        return { ...l, q };
      }).filter(l => l.q > 0);
      log = log.filter(g => g.q > 0);
    }
    const finish = () => { put(K_GEKOCHT, log); done && done(); };
    if (!lines.length) { finish(); return; }
    const items = all(), keuze = get(K_KEUZE, {}), pls = places();
    const key = (l) => l.pid ? String(l.pid) : norm(l.n);
    const rows = lines.map(l => {
      const w = words(l.n);
      const ex = items.filter(x => (l.pid && x.pid === String(l.pid)) || norm(x.n) === norm(l.n) || (!(x.pid && l.pid) && within(words(x.n), w)))
        .sort((a, b) => (b.pid === String(l.pid)) - (a.pid === String(l.pid)));
      const eerste = (s) => (pls.find(p => p.s === s) || pls[0]).id;
      let sel = "";
      if (ex.length) sel = "+" + ex[0].id;
      else if (key(l) in keuze) sel = pls.some(p => p.id === keuze[key(l)]) ? keuze[key(l)] : "";
      else if (l.cat === "Diepvries") sel = eerste("vries");
      else if (/^(Kruidenierswaren|Conserven)/.test(l.cat || "")) sel = eerste("kast");
      return { l, ex, sel };
    });
    const d = dialog(`<h2>Aankopen in je voorraad zetten</h2>
      <p class="vr-m">Kijk na waar alles naartoe gaat. Je keuze wordt onthouden voor de volgende keer.</p>
      ${rows.map((r, i) => `<div class="vr-r"><span><b>${r.l.q}×</b> ${esc(r.l.n)}${r.l.c ? ` <span class="vr-m">${esc(r.l.c)}</span>` : ""}</span>
        <select data-r="${i}" aria-label="Plaats voor ${esc(r.l.n)}"><option value="">Niet bijhouden</option>
          ${r.ex.map(x => `<option value="+${x.id}"${r.sel === "+" + x.id ? " selected" : ""}>Bij: ${esc(x.n)} (${esc(placeOf(x).n)})</option>`).join("")}
          ${opts(r.sel)}</select></div>`).join("")}
      <div class="vr-foot"><button class="vr-btn" data-dicht>Overslaan</button><button class="vr-btn main" data-ok>In voorraad zetten</button></div>`);
    d.querySelector("[data-ok]").onclick = () => {
      let n = 0;
      rows.forEach((r, i) => {
        const v = d.querySelector(`[data-r="${i}"]`).value, l = r.l;
        if (v.startsWith("+")) {
          const x = one(v.slice(1)); if (!x) return;
          if (x.m === "niv") x.lv = 2; else x.q += l.q;
          if (l.pid && !x.pid) Object.assign(x, { pid: String(l.pid), c: l.c || x.c, cat: l.cat || x.cat });
          save(x); n++;
        } else { keuze[key(l)] = v; if (v) { add({ ...l, pl: v }); n++; } }
        if (!ticketDate && l.pid) log.push({ pid: String(l.pid), q: l.q, d: vandaag() });
      });
      put(K_KEUZE, keuze); d.close(); refresh();
      toast(`${n} ${n === 1 ? "product" : "producten"} in je voorraad gezet.`);
    };
    d.addEventListener("close", finish);
  }

  // ---- gekookt: ingrediënten eraf ----
  // voorstel in hele pakken; minder dan een half pak gebruikt = voorlopig niets eraf
  function suggest(e, need, x) {
    if (!e.s || e.k === "perkg") return 1;
    const f = need / e.s;
    return f < 0.5 ? 0 : Math.round(f);
  }
  function cooked(r, n) {
    const items = all(), seen = new Set(), rows = [];
    for (const e of r.ing) {
      const x = inHuis(e, items); if (!x || seen.has(x.id)) continue;
      seen.add(x.id);
      rows.push({ x, af: x.m === "tel" ? Math.min(x.q, suggest(e, e.q * n / (r.personen || 4), x)) : 0, lv: x.lv });
    }
    if (!rows.length) { toast("Geen ingrediënten van dit recept gevonden in je voorraad."); return; }
    rows.sort((a, b) => (a.x.m === "niv") - (b.x.m === "niv"));
    const d = dialog(`<h2>Gekookt: wat mag eraf?</h2><p class="vr-m">Voorstel voor ${n} ${n === 1 ? "persoon" : "personen"}, in hele pakken. Is een pak nog niet leeg, zet het dan op 0.</p>
      <div data-body></div><div class="vr-foot"><button class="vr-btn" data-dicht>Annuleren</button><button class="vr-btn main" data-ok>Voorraad bijwerken</button></div>`);
    const body = d.querySelector("[data-body]");
    const draw = () => body.innerHTML = rows.map((o, i) => `<div class="vr-r" data-i="${i}"><span>${esc(o.x.n)}<br><span class="vr-m">${esc(placeOf(o.x).n)}${o.x.m === "tel" ? ` · ${o.x.q} in huis, dan nog ${o.x.q - o.af}` : ""}</span></span>
      ${o.x.m === "tel" ? `<span class="vr-q"><button data-d="-1" aria-label="Minder eraf">−</button><b>${o.af}</b><button data-d="1" aria-label="Meer eraf">+</button></span>` : seg(o.lv, "data-l")}</div>`).join("");
    draw();
    body.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const o = rows[b.closest("[data-i]").dataset.i];
      if (b.dataset.d) o.af = Math.max(0, Math.min(o.x.q, o.af + Number(b.dataset.d))); else o.lv = Number(b.dataset.l);
      draw();
    };
    d.querySelector("[data-ok]").onclick = () => {
      for (const o of rows) {
        const x = one(o.x.id); if (!x) continue;
        if (x.m === "tel") { if (!o.af) continue; x.q = Math.max(0, x.q - o.af); } else { if (x.lv === o.lv) continue; x.lv = o.lv; }
        save(x);
      }
      d.close(); refresh(); toast("Voorraad bijgewerkt.");
    };
  }

  // ---- lijst inladen / kopiëren ----
  // per regel: plaats | naam | aantal of genoeg/bijna op/op | eerst op tegen (jjjj-mm-dd, mag leeg) | Colruyt-id (mag leeg)
  function parse(text) {
    return text.split(/\r?\n/).map(l => l.split("|").map(s => s.trim())).filter(c => c.length >= 2 && c[1]).map(([pl, n, st = "1", dt = "", pid = ""]) => {
      const lv = LV.indexOf(norm(st));
      return { pl: pl || "Voorraadkast", n, m: lv >= 0 ? "niv" : "tel", q: lv >= 0 ? 0 : Math.max(0, Math.round(Number(st.replace(",", "."))) || 0), lv: Math.max(0, lv), d: /^\d{4}-\d\d-\d\d$/.test(dt) ? dt : "", pid: /^\d+$/.test(pid) ? pid : "" };
    });
  }
  function load(rows) {
    const pls = places().map(p => ({ ...p })), items = all();
    for (const r of rows) {
      let p = pls.find(x => norm(x.n) === norm(r.pl));
      if (!p) { p = { id: uid(), n: r.pl, s: /vries|lade/.test(norm(r.pl)) ? "vries" : "kast" }; pls.push(p); }
      const x = items.find(i => norm(i.n) === norm(r.n) && i.pl === p.id);
      if (x) save({ ...x, m: r.m, q: r.q, lv: r.lv, ...(r.d ? { d: r.d } : {}), ...(r.pid ? { pid: r.pid } : {}) });
      else items.push(add({ ...r, pl: p.id }));
    }
    put(K_PL, pls.filter(p => !STD_PL.some(s => s.id === p.id && s.n === p.n) || items.some(i => i.pl === p.id) || pls.length <= 2));
    return rows.length;
  }
  const asText = () => all().sort((a, b) => placeOf(a).n.localeCompare(placeOf(b).n, "nl")).map(x => [placeOf(x).n, x.n, stand(x), x.d || "", x.pid || ""].join(" | ").replace(/( \| )+$/, "")).join("\n");
  function openLoad() {
    const d = dialog(`<h2>Lijst inladen of kopiëren</h2><p class="vr-m">Eén product per regel: <b>plaats | naam | aantal</b>. In plaats van een aantal mag ook genoeg, bijna op of op. Bestaat een product al op die plaats, dan wordt de stand vervangen.</p>
      <textarea rows="10" placeholder="Diepvries lade 1 | Spinazie | 2&#10;Voorraadkast | Olijfolie | genoeg"></textarea><p class="vr-m" data-n></p>
      <div class="vr-foot"><button class="vr-btn weg" data-kopie style="color:inherit">Huidige voorraad tonen</button><button class="vr-btn" data-dicht>Sluiten</button><button class="vr-btn main" data-ok disabled>Inladen</button></div>`);
    const t = d.querySelector("textarea"), ok = d.querySelector("[data-ok]");
    t.oninput = () => { const n = parse(t.value).length; ok.disabled = !n; d.querySelector("[data-n]").textContent = n ? `${n} producten herkend.` : ""; };
    d.querySelector("[data-kopie]").onclick = () => { t.value = asText(); t.oninput(); t.select(); };
    ok.onclick = () => { const n = load(parse(t.value)); d.close(); refresh(); toast(`${n} producten ingeladen.`); };
  }

  // ---- plaatsen ----
  function openPlaces() {
    let pls = places().map(p => ({ ...p }));
    const d = dialog(`<h2>Plaatsen</h2><p class="vr-m">Bijvoorbeeld "Kast links, plank 2" of "Diepvries, lade 1". De volgorde hier is de volgorde in je voorraad.</p><div data-body></div>
      <button class="vr-btn" data-nieuw>+ Plaats</button>
      <div class="vr-foot"><button class="vr-btn" data-dicht>Annuleren</button><button class="vr-btn main" data-ok>Opslaan</button></div>`);
    const body = d.querySelector("[data-body]"), used = new Set(all().map(x => x.pl));
    const draw = () => body.innerHTML = pls.map((p, i) => `<div class="vr-r" data-i="${i}"><input value="${esc(p.n)}" aria-label="Naam van de plaats">
      <select style="flex:0 0 auto" aria-label="Soort"><option value="kast">Kast</option><option value="vries"${p.s === "vries" ? " selected" : ""}>Diepvries</option></select>
      <button class="vr-btn" data-op aria-label="Naar boven"${i ? "" : " disabled"}>↑</button>
      <button class="vr-btn weg" data-weg aria-label="Verwijderen"${used.has(p.id) || pls.length < 2 ? ' disabled title="Er zit nog iets in"' : ""}>✕</button></div>`).join("");
    draw();
    body.oninput = (e) => { const p = pls[e.target.closest("[data-i]").dataset.i]; if (e.target.tagName === "INPUT") p.n = e.target.value; else p.s = e.target.value; };
    body.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; const i = Number(b.closest("[data-i]").dataset.i);
      if ("op" in b.dataset) [pls[i - 1], pls[i]] = [pls[i], pls[i - 1]]; else pls.splice(i, 1);
      draw();
    };
    d.querySelector("[data-nieuw]").onclick = () => { pls.push({ id: uid(), n: "", s: "kast" }); draw(); body.querySelector(".vr-r:last-child input").focus(); };
    d.querySelector("[data-ok]").onclick = () => {
      pls.forEach(p => { p.n = p.n.trim(); });
      pls = pls.filter(p => p.n || used.has(p.id)).map(p => ({ ...p, n: p.n || "Zonder naam" }));
      if (pls.length) put(K_PL, pls);
      d.close(); refresh();
    };
  }

  // ---- één product aanpassen ----
  function openItem(id) {
    const x = one(id); if (!x) return;
    const d = dialog(`<h2>Product aanpassen</h2>
      <label>Naam<input data-f="n" value="${esc(x.n)}"></label>
      <label>Plaats<select data-f="pl">${opts(x.pl)}</select></label>
      <label>Bijhouden<select data-f="m"><option value="tel">Tellen met + en −</option><option value="niv"${x.m === "niv" ? " selected" : ""}>Genoeg, bijna op of op</option></select></label>
      <label data-min>Melden als er nog zoveel zijn (0 = pas als het op is)<input data-f="min" type="number" min="0" inputmode="numeric" value="${x.min || 0}"></label>
      <label>Eerst op tegen (mag leeg)<input data-f="d" type="date" value="${esc(x.d || "")}"></label>
      <div class="vr-foot"><button class="vr-btn weg" data-weg>Verwijderen</button><button class="vr-btn" data-dicht>Annuleren</button><button class="vr-btn main" data-ok>Opslaan</button></div>`);
    const f = (k) => d.querySelector(`[data-f="${k}"]`), sync = () => { d.querySelector("[data-min]").style.display = f("m").value === "tel" ? "" : "none"; };
    f("m").onchange = sync; sync();
    d.querySelector("[data-weg]").onclick = () => { del(id); d.close(); refresh(); toast(`${x.n} verwijderd.`); };
    d.querySelector("[data-ok]").onclick = () => {
      const y = one(id) || x, m = f("m").value;
      if (m !== y.m) { if (m === "tel") y.q = y.lv > 0 ? 1 : 0; else y.lv = y.q > 0 ? 2 : 0; }
      Object.assign(y, { n: f("n").value.trim() || y.n, pl: f("pl").value, m, min: Math.max(0, parseInt(f("min").value, 10) || 0) });
      if (f("d").value) y.d = f("d").value; else delete y.d;
      save(y); d.close(); refresh();
    };
  }

  // ---- leegeten: afvinklijst met gerechten om een lade of kast leeg te eten ----
  // lijst: { id, t titel, r: [{ t gerecht, s uitleg, k [bij te kopen] }] }; vinkjes apart: { id, v: { rijnummer: datum } }
  // komt binnen via een link (#leegeten=...), zodat de inhoud niet in de publieke repo staat
  let opOpen = true;
  function takePlan() {
    const m = location.hash.match(/leegeten=([\w-]+)/); if (!m) return;
    history.replaceState(null, "", location.pathname);
    try {
      const b = atob(m[1].replace(/-/g, "+").replace(/_/g, "/")), pl = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0))));
      if (!pl.id || !Array.isArray(pl.r)) throw 0;
      put(K_OP, pl); // zelfde id opnieuw geopend: vinkjes blijven staan
      setTimeout(() => toast("Afvinklijst toegevoegd."), 300);
    } catch { setTimeout(() => toast("Deze link is niet volledig. Open hem opnieuw."), 300); }
  }
  const ticks = (pl) => { const v = get(K_OPV, null); return v && v.id === pl.id ? v.v : {}; };
  function planHtml() {
    const pl = get(K_OP, null); if (!pl) return "";
    const v = ticks(pl), rs = pl.r.map((x, i) => ({ ...x, i })), todo = rs.filter(x => !v[x.i]), done = rs.filter(x => v[x.i]);
    const li = (x) => {
      const koop = v[x.i] ? [] : (x.k || []), op = koop.length > 0 && koop.every(n => onList({ n }));
      return `<div class="vr-i vr-p${v[x.i] ? " af" : ""}" data-p="${x.i}"><button type="button" class="vr-t" data-vink role="checkbox" aria-checked="${!!v[x.i]}"><span class="vr-box">${v[x.i] ? "✓" : ""}</span><span><b>${esc(x.t)}</b>${x.s ? `<span class="vr-m">${esc(x.s)}</span>` : ""}${koop.length ? `<br><span class="vr-m">Nog nodig: ${esc(koop.join(", ").toLowerCase())}</span>` : ""}</span></button>
        ${koop.length ? `<button type="button" class="vr-btn" data-koop${op ? " disabled" : ""}>${op ? "✓ op lijstje" : "Op lijstje"}</button>` : ""}</div>`;
    };
    return `<details class="vr-plan"${opOpen ? " open" : ""}><summary><b>${esc(pl.t)}</b> <span class="vr-m">${done.length} van ${rs.length} op</span></summary>
      ${todo.length ? "" : `<p class="vr-klaar">Alles is op! Laat het weten in je thread, dan doen we de volgende lade.</p>`}
      ${todo.map(li).join("")}${done.length ? `<h3>Op <span class="vr-m">${done.length}</span></h3>${done.map(li).join("")}` : ""}
      ${done.length ? `<button type="button" class="vr-btn" data-planwis>Opnieuw beginnen (vinkjes wissen)</button>` : ""}
      ${todo.length ? "" : `<button type="button" class="vr-btn" data-planweg>Lijst weghalen</button>`}</details>`;
  }
  function planClick(e) {
    const b = e.target.closest("button"), pl = get(K_OP, null); if (!b || !pl) return;
    if ("planweg" in b.dataset) { put(K_OP, null); put(K_OPV, null); draw(); return; }
    if ("planwis" in b.dataset) {
      const d = dialog(`<h2>Alle vinkjes wissen?</h2><p>Alle gerechten komen terug op de lijst.</p><div class="vr-foot"><button class="vr-btn" data-dicht>Annuleren</button><button class="vr-btn main" data-ok>Wissen</button></div>`);
      d.querySelector("[data-ok]").onclick = () => { put(K_OPV, null); d.close(); draw(); toast("Alle vinkjes zijn gewist."); };
      return;
    }
    const i = b.closest("[data-p]").dataset.p;
    if ("koop" in b.dataset) { const k = pl.r[i].k; k.forEach(n => toList({ n })); toast(`${k.join(", ")} op je lijstje gezet.`); }
    else { const v = { ...ticks(pl) }; if (v[i]) delete v[i]; else v[i] = vandaag(); put(K_OPV, { id: pl.id, v }); }
    draw();
  }

  // ---- overzicht ----
  let root = null, filter = "alles", q = "", lastPl = null;
  function refresh() { if (root) draw(); }
  function mount(el) {
    root = el; el.classList.add("vr"); takePlan();
    el.innerHTML = `<div data-plan></div><form class="vr-add"><input data-new placeholder="Product toevoegen…" autocomplete="off" enterkeyhint="done" aria-label="Product toevoegen"><select data-pl aria-label="Plaats"></select><button class="vr-btn main">Toevoegen</button><div class="vr-sug"></div></form>
      <div class="vr-bar"><span class="vr-seg" data-seg><button type="button" data-f="alles">Alles</button><button type="button" data-f="kast">Kast</button><button type="button" data-f="vries">Diepvries</button></span>
        <input type="search" data-q placeholder="Zoek in je voorraad…" autocomplete="off" aria-label="Zoek in je voorraad">
        <button type="button" class="vr-btn" data-plaatsen>Plaatsen</button><button type="button" class="vr-btn" data-laden>Lijst inladen</button></div><div data-out></div>`;
    const plan = el.querySelector("[data-plan]");
    plan.onclick = planClick;
    const inp = el.querySelector("[data-new]"), sug = el.querySelector(".vr-sug"), sel = el.querySelector("[data-pl]");
    let found = [];
    const addNew = (o) => {
      const pl = sel.value, ex = all().find(x => x.pl === pl && (o.pid ? x.pid === String(o.pid) : norm(x.n) === norm(o.n)));
      if (ex) { if (ex.m === "niv") ex.lv = 2; else ex.q++; save(ex); } else add({ ...o, pl });
      lastPl = pl; inp.value = ""; sug.innerHTML = ""; draw(); inp.focus();
    };
    el.querySelector("form").onsubmit = (e) => { e.preventDefault(); if (inp.value.trim()) addNew({ n: inp.value }); };
    inp.oninput = () => {
      found = hooks.search && inp.value.trim().length > 2 ? hooks.search(inp.value) : [];
      sug.innerHTML = found.map((p, i) => `<button type="button" data-s="${i}">${esc(p.n)} <span class="vr-m">${esc(inhoud(p))}</span></button>`).join("");
    };
    sug.onclick = (e) => { const b = e.target.closest("[data-s]"); if (b) addNew(found[b.dataset.s]); };
    el.querySelector("[data-q]").oninput = (e) => { q = e.target.value; draw(); };
    el.querySelector("[data-seg]").onclick = (e) => { const b = e.target.closest("[data-f]"); if (b) { filter = b.dataset.f; draw(); } };
    el.querySelector("[data-plaatsen]").onclick = openPlaces;
    el.querySelector("[data-laden]").onclick = openLoad;
    el.querySelector("[data-out]").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("alle" in b.dataset) { const xs = all().filter(x => low(x) && !onList(x)); xs.forEach(toList); toast(`${xs.length} op je lijstje gezet.`); draw(); return; }
      const x = one(b.closest("[data-id]").dataset.id); if (!x) return;
      if (b.dataset.d) { x.q = Math.max(0, x.q + Number(b.dataset.d)); save(x); }
      else if (b.dataset.l) { x.lv = Number(b.dataset.l); save(x); }
      else if ("lijst" in b.dataset) { toList(x); toast(`${x.n} staat op je lijstje.`); }
      else { openItem(x.id); return; }
      draw();
    };
    draw();
  }
  function rowHtml(x, metPlaats) {
    const n = x.d ? dagen(x.d, vandaag()) : null;
    const dt = n == null || isOp(x) ? "" : `<span class="${n <= 14 ? "vr-let" : ""}">${n < 0 ? "over datum" : "eerst op tegen " + new Date(x.d + "T12:00").toLocaleDateString("nl-BE", { day: "numeric", month: "short", year: "numeric" })}</span>`;
    const sub = [metPlaats ? esc(placeOf(x).n) : "", esc(inhoud(x)), dt].filter(Boolean).join(" · ");
    return `<div class="vr-i${isOp(x) ? " leeg" : ""}" data-id="${esc(x.id)}"><button type="button" class="vr-t" title="Aanpassen"><b>${esc(x.n)}</b>${sub ? `<span class="vr-m">${sub}</span>` : ""}</button>
      ${metPlaats ? `<button type="button" class="vr-btn" data-lijst${onList(x) ? " disabled" : ""}>${onList(x) ? "✓ op lijstje" : "Op lijstje"}</button>` : ""}
      ${x.m === "niv" ? seg(x.lv, "data-l") : `<span class="vr-q"><button type="button" data-d="-1" aria-label="Eentje minder">−</button><b>${x.q}</b><button type="button" data-d="1" aria-label="Eentje meer">+</button></span>`}</div>`;
  }
  function draw() {
    const plan = root.querySelector("[data-plan]"), open = plan.querySelector("details");
    if (open) opOpen = open.open;
    plan.innerHTML = planHtml();
    const pls = places(), sel = root.querySelector("[data-pl]"), keep = sel.value || lastPl;
    sel.innerHTML = opts(pls.some(p => p.id === keep) ? keep : pls[0].id);
    root.querySelectorAll("[data-seg] button").forEach(b => b.classList.toggle("on", b.dataset.f === filter));
    const every = all(), nq = norm(q).trim();
    const xs = every.filter(x => (filter === "alles" || placeOf(x).s === filter) && (!nq || norm(x.n).includes(nq)));
    const out = root.querySelector("[data-out]");
    if (!every.length) { out.innerHTML = `<p class="vr-leeg">Je voorraad is nog leeg.<br>Voeg hierboven een product toe, of kies "Lijst inladen".</p>`; return; }
    if (!xs.length) { out.innerHTML = `<p class="vr-leeg">Niets gevonden.</p>`; return; }
    const soon = nq ? [] : xs.filter(x => x.d && has(x) && dagen(x.d, vandaag()) <= 14).sort((a, b) => a.d.localeCompare(b.d));
    const lows = nq ? [] : xs.filter(low);
    out.innerHTML =
      (soon.length ? `<h3>Eerst op te maken <span class="vr-m">${soon.map(x => esc(x.n)).join(", ")}</span></h3>` : "") +
      (lows.length ? `<h3>Bijna op of op <span class="vr-m">${lows.length}</span>${lows.some(x => !onList(x)) && filter === "alles" ? `<button type="button" class="vr-btn" data-alle>Alles op lijstje</button>` : ""}</h3>` + lows.map(x => rowHtml(x, true)).join("") : "") +
      pls.map(p => { const ys = xs.filter(x => placeOf(x).id === p.id && !lows.includes(x)); return ys.length ? `<h3>${p.s === "vries" ? "❄" : "🗄"} ${esc(p.n)} <span class="vr-m">${ys.length}</span></h3>` + ys.map(x => rowHtml(x)).join("") : ""; }).join("");
  }

  if (window.Sync) Sync.onChange(refresh);
  window.Voorraad = { hooks, all, add, save, places, inHuis, tag, has, purchase, cooked, mount, refresh, load, parse };
})();
