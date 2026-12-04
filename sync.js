// Colruyt-prijzen — versleutelde synchronisatie via je eigen GitHub-repo.
// Alle localStorage-sleutels die met "colruyt-" beginnen worden (versleuteld met jouw wachtwoord)
// bewaard in het bestand state.enc op de branch "mijn". Per sleutel geldt: de nieuwste wijziging wint.
(function () {
  const CFG_KEY = "colruyt-sync-cfg", TS_KEY = "colruyt-_ts";
  const NOSYNC = new Set([CFG_KEY, TS_KEY, "colruyt-_sha"]);
  const BRANCH = "mijn", FILE = "state.enc";
  const enc = new TextEncoder(), dec = new TextDecoder();
  let keyCache = {}, sha = null, pushTimer = null, busy = false, listeners = [], statusFn = () => {};
  let lastSync = null, lastError = null, initial = true;

  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  const cfg = () => { try { return JSON.parse(ls.get(CFG_KEY) || "null"); } catch { return null; } };
  const tsMap = () => { try { return JSON.parse(ls.get(TS_KEY) || "{}"); } catch { return {}; } };

  function defaultRepo() {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/);
    const repo = location.pathname.split("/").filter(Boolean)[0];
    return m ? { owner: m[1], repo: repo || "" } : { owner: "", repo: "" };
  }

  // ---- crypto ----
  const b64 = (buf) => { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function deriveKey(pw, salt) {
    const id = pw + "|" + salt;
    if (keyCache[id]) return keyCache[id];
    const base = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]);
    keyCache = { [id]: await crypto.subtle.deriveKey({ name: "PBKDF2", salt: unb64(salt), iterations: 250000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]) };
    return keyCache[id];
  }
  let fileSalt = null;
  async function encrypt(obj, pw) {
    fileSalt = fileSalt || b64(crypto.getRandomValues(new Uint8Array(16)));
    const key = await deriveKey(pw, fileSalt), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
    return JSON.stringify({ v: 1, salt: fileSalt, iv: b64(iv), data: b64(data) });
  }
  async function decrypt(text, pw) {
    const f = JSON.parse(text);
    fileSalt = f.salt;
    const key = await deriveKey(pw, f.salt);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(f.iv) }, key, unb64(f.data));
      return JSON.parse(dec.decode(plain));
    } catch { throw new Error("Verkeerd wachtwoord (de gegevens konden niet ontsleuteld worden)."); }
  }

  // ---- GitHub API ----
  async function gh(path, opts = {}) {
    const c = cfg();
    const r = await fetch(`https://api.github.com/repos/${c.owner}/${c.repo}${path}`, {
      ...opts, cache: "no-store",
      headers: { Authorization: `Bearer ${c.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers || {}) },
    });
    if (r.status === 401) throw new Error("GitHub-sleutel ongeldig of verlopen.");
    if (r.status === 403) throw new Error("GitHub weigert de toegang: heeft de sleutel 'Contents: Read and write' op deze repo?");
    return r;
  }
  async function ensureBranch() {
    const r = await gh(`/git/ref/heads/${BRANCH}`);
    if (r.ok) return;
    const repo = await (await gh("")).json();
    const main = await (await gh(`/git/ref/heads/${repo.default_branch || "main"}`)).json();
    const c = await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: main.object.sha }) });
    if (!c.ok && c.status !== 422) throw new Error("Kon de branch 'mijn' niet aanmaken (" + c.status + ").");
  }
  async function fetchRemote() {
    const r = await gh(`/contents/${FILE}?ref=${BRANCH}`);
    if (r.status === 404) { sha = null; return null; }
    if (!r.ok) throw new Error("GitHub-fout " + r.status);
    const j = await r.json();
    sha = j.sha;
    let text;
    if (j.content) text = dec.decode(unb64(j.content.replace(/\n/g, "")));
    else {
      const b = await (await gh(`/git/blobs/${j.sha}`)).json();
      text = dec.decode(unb64(b.content.replace(/\n/g, "")));
    }
    return decrypt(text, cfg().pw);
  }
  async function putRemote(snapshot) {
    const body = { message: "Sync " + new Date().toISOString(), branch: BRANCH, content: b64(enc.encode(await encrypt(snapshot, cfg().pw))) };
    if (sha) body.sha = sha;
    let r = await gh(`/contents/${FILE}`, { method: "PUT", body: JSON.stringify(body) });
    if (r.status === 404) { await ensureBranch(); r = await gh(`/contents/${FILE}`, { method: "PUT", body: JSON.stringify(body) }); }
    if (r.status === 409 || r.status === 422) return false; // iemand anders schreef intussen
    if (!r.ok) throw new Error("Opslaan mislukt (" + r.status + ")");
    sha = (await r.json()).content.sha;
    return true;
  }

  // ---- lokale toestand ----
  function localSnapshot() {
    const ts = tsMap(), out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("colruyt-") && !NOSYNC.has(k)) out[k] = { t: ts[k] || 0, v: ls.get(k) };
    }
    for (const [k, t] of Object.entries(ts)) if (!(k in out) && !NOSYNC.has(k)) out[k] = { t, v: null }; // verwijderd
    return out;
  }
  // voegt remote samen in lokaal; geeft [lokaalGewijzigd, remoteMoetBij]
  function merge(remote) {
    const ts = tsMap(), local = localSnapshot(), changed = [];
    let needPush = false;
    for (const [k, r] of Object.entries(remote || {})) {
      const l = local[k];
      if (!l || r.t > l.t) { ls.set(k, r.v); ts[k] = r.t; changed.push(k); }
      else if (l.t > r.t) needPush = true;
    }
    for (const k of Object.keys(local)) if (!remote || !(k in remote)) needPush = needPush || local[k].t > 0 || local[k].v != null;
    ls.set(TS_KEY, JSON.stringify(ts));
    return [changed, needPush];
  }

  function setStatus(s) { statusFn(s, { lastSync, lastError }); }

  async function syncNow() {
    if (!cfg() || busy) return;
    busy = true; setStatus("bezig");
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await fetchRemote();
        const [changed, needPush] = merge(remote);
        if (changed.length || initial) listeners.forEach(f => { try { f(changed); } catch (e) { console.error(e); } });
        initial = false;
        if (!needPush && remote) break;
        if (await putRemote(localSnapshot())) break;
      }
      lastSync = new Date(); lastError = null; setStatus("ok");
    } catch (e) {
      lastError = e.message || String(e); setStatus("fout"); console.error(e);
    } finally { busy = false; }
  }

  window.Sync = {
    get enabled() { return !!cfg(); },
    config: cfg, defaultRepo,
    // na elke lokale wijziging aanroepen
    touch(key) {
      if (NOSYNC.has(key)) return;
      const ts = tsMap(); ts[key] = Date.now(); ls.set(TS_KEY, JSON.stringify(ts));
      if (!cfg()) return;
      clearTimeout(pushTimer); pushTimer = setTimeout(syncNow, 1500);
    },
    onChange(f) { listeners.push(f); },
    onStatus(f) { statusFn = f; },
    syncNow,
    async connect({ owner, repo, token, pw }) {
      ls.set(CFG_KEY, JSON.stringify({ owner, repo, token, pw }));
      sha = null; fileSalt = null; keyCache = {}; initial = true;
      try { await syncNow(); if (lastError) throw new Error(lastError); }
      catch (e) { ls.set(CFG_KEY, null); throw e; }
    },
    disconnect() { ls.set(CFG_KEY, null); sha = null; setStatus("uit"); },
    setupLink(base) {
      const c = cfg(); if (!c) return null;
      return base + "#setup=" + btoa(unescape(encodeURIComponent(JSON.stringify(c))));
    },
    // lijst.html#setup=... : koppeling overnemen en hash wissen
    acceptSetupFromHash() {
      const m = location.hash.match(/setup=([^&]+)/);
      if (!m) return false;
      try { ls.set(CFG_KEY, decodeURIComponent(escape(atob(m[1])))); } catch {}
      history.replaceState(null, "", location.pathname);
      return true;
    },
    get state() { return { lastSync, lastError }; },
  };
  // af en toe en bij terugkeren naar de pagina opnieuw ophalen
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncNow(); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 60000);
})();
