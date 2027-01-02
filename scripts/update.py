#!/usr/bin/env python3
"""
Colruyt tracker - update script.

Haalt de dagelijkse Colruyt-productdumps op uit de open data van
BelgianNoise/colruyt-products-scraper (https://s3.nasaj.be/colruyt-data/)
en bouwt daaruit compacte bestanden voor de website:

  data/products.json   huidige catalogus (één regel per product)
  data/history/NN.json prijsgeschiedenis (enkel de wijzigingen), verdeeld over 100 bestanden
  data/stats.json      stijgers/dalers, promo's, prijsindex
  data/state.json      welke dumps al verwerkt zijn

Enkel standaard-Python nodig (3.9+), geen pip-installaties.

Gebruik:
  python scripts/update.py                 # normale run (nieuwe dumps)
  python scripts/update.py --max-files 300 # grote inhaalbeweging
  python scripts/update.py --place-id 3294 # andere winkel
  python scripts/update.py --source-dir testdumps   # lokale testbestanden
"""

import argparse
import datetime as dt
import gzip
import json
import math
import os
import statistics
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

BUCKET_URL = "https://s3.nasaj.be/colruyt-data"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
USER_AGENT = "colruyt-tracker (persoonlijk project; 1 download per dag)"

# Hoe ver terug we dagelijks willen gaan; ouder dan dit nemen we 1 dump per week.
DAILY_WINDOW_DAYS = 30


# --------------------------------------------------------------------------
# Hulpfuncties
# --------------------------------------------------------------------------

def log(*a):
    print(*a, flush=True)


def http_get(url, retries=3):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
                if r.headers.get("Content-Encoding", "").lower() == "gzip":
                    body = gzip.decompress(body)
                return body
        except Exception as e:  # noqa: BLE001
            last = e
            log(f"  ! poging {attempt + 1} mislukt: {e}")
            time.sleep(5 * (attempt + 1))
    raise last


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save_json(path, obj, pretty=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        if pretty:
            json.dump(obj, f, ensure_ascii=False, indent=1)
        else:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def g(obj, *keys, default=None):
    """Eerste niet-lege waarde van een van de sleutels (dumps verschillen soms in hoofdletters)."""
    if not isinstance(obj, dict):
        return default
    for k in keys:
        v = obj.get(k)
        if v not in (None, ""):
            return v
    return default


def to_float(v):
    try:
        f = float(str(v).replace(",", "."))
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def r2(v):
    return None if v is None else round(v, 2)


SHARDS = 100


def shard_of(pid):
    """Zelfde berekening als in de website (app.js)."""
    h = 0
    for ch in pid:
        h = (h * 31 + ord(ch)) % SHARDS
    return h


def load_history():
    history = {}
    for f in sorted((DATA / "history").glob("*.json")):
        history.update(load_json(f, {}))
    return history


def save_history(history):
    shards = [{} for _ in range(SHARDS)]
    for pid, h in history.items():
        shards[shard_of(pid)][pid] = h
    for i, sh in enumerate(shards):
        save_json(DATA / "history" / f"{i:02d}.json", sh)


def key_date(key):
    """'products/605/2026-12-02-08-00-00.json' -> '2026-12-02'"""
    return Path(key).name[:10]


# --------------------------------------------------------------------------
# Dumps vinden
# --------------------------------------------------------------------------

def list_remote_keys(place_id):
    keys, token = [], None
    ns = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
    while True:
        params = {"list-type": "2", "prefix": f"products/{place_id}/"}
        if token:
            params["continuation-token"] = token
        xml = http_get(BUCKET_URL + "?" + urllib.parse.urlencode(params))
        try:
            root = ET.fromstring(xml)
        except ET.ParseError:
            sys.exit("Onverwacht antwoord van de dataserver (geen XML):\n" + xml[:800].decode("utf-8", "replace"))
        # namespace kan ontbreken; probeer beide
        found = root.findall("s3:Contents/s3:Key", ns) or root.findall("Contents/Key")
        keys += [k.text for k in found if k.text and k.text.endswith(".json")]
        trunc = root.find("s3:IsTruncated", ns)
        if trunc is None:
            trunc = root.find("IsTruncated")
        if trunc is None or trunc.text != "true":
            break
        tok = root.find("s3:NextContinuationToken", ns)
        if tok is None:
            tok = root.find("NextContinuationToken")
        token = tok.text if tok is not None else None
        if not token:
            break
    return sorted(keys)


def list_local_keys(source_dir):
    return sorted(str(p) for p in Path(source_dir).glob("*.json"))


def select_keys(all_keys, last_date, today):
    """Eén dump per dag; ouder dan DAILY_WINDOW_DAYS: één per week. Enkel na last_date."""
    cutoff = (today - dt.timedelta(days=DAILY_WINDOW_DAYS)).isoformat()
    per_day = {}
    for k in all_keys:
        d = key_date(k)
        if d not in per_day:
            per_day[d] = k  # eerste dump van die dag
    chosen, seen_weeks = [], set()
    for d in sorted(per_day):
        if last_date and d <= last_date:
            continue
        if d >= cutoff:
            chosen.append(per_day[d])
        else:
            y, w, _ = dt.date.fromisoformat(d).isocalendar()
            if (y, w) not in seen_weeks:
                seen_weeks.add((y, w))
                chosen.append(per_day[d])
    return chosen


def read_dump(key, source_dir):
    if source_dir:
        raw = Path(key).read_bytes()
    else:
        raw = http_get(f"{BUCKET_URL}/{key}")
    data = json.loads(raw)
    if isinstance(data, dict):  # voor de zekerheid: soms {products: [...]}
        data = data.get("products", [])
    return data


# --------------------------------------------------------------------------
# Verwerken
# --------------------------------------------------------------------------

def parse_product(p):
    pid = str(g(p, "productId", "ProductID", "id", default=""))
    if not pid:
        return None
    price = g(p, "price", "Price", default={}) or {}
    basic = to_float(g(price, "basicPrice", "BasicPrice"))
    if g(p, "isPriceAvailable", "IsPriceAvailable", default=True) is False:
        basic = None
    if basic is not None and basic <= 0:
        basic = None
    promos = g(p, "promotion", "Promotion", default=[]) or []
    promo_end = None
    for pr in promos if isinstance(promos, list) else []:
        e = g(pr, "publicationEndDate", "PublicationEndDate")
        if e:
            e = str(e)[:10]
            promo_end = max(promo_end or e, e)
    qp = to_float(g(price, "quantityPrice", "QuantityPrice"))
    qpq = g(price, "quantityPriceQuantity", "QuantityPriceQuantity")
    rec = {
        "id": pid,
        "n": (g(p, "LongName", "name", "Name", "ShortName", default="") or "").strip(),
        "b": (g(p, "brand", "Brand", default="") or "").strip(),
        "c": (g(p, "content", "Content", default="") or "").strip(),
        "cat": (g(p, "topCategoryName", "TopCategoryName", default="Overige") or "Overige").strip(),
        "img": "" if "noPic" in str(g(p, "thumbNail", default="")) else g(p, "thumbNail", "squareImage", "ThumbNail", default=""),
        "p": r2(basic),
        "up": r2(to_float(g(price, "measurementUnitPrice", "MeasurementUnitPrice"))),
        "u": g(price, "measurementUnit", "MeasurementUnit", default=""),
        "red": 1 if g(price, "isRedPrice", "IsRedPrice") else 0,
        "pr": 1 if g(p, "inPromo", "InPromo") else 0,
        "pe": promo_end,
        "bio": 1 if g(p, "IsBio", "isBio") else 0,
        "hm": 1 if g(p, "IsPrivateLabel", "isPrivateLabel") else 0,
        "w": g(p, "walkRouteSequenceNumber", default=None),
        "art": g(p, "commercialArticleNumber", default=""),
    }
    if qp and qp > 0 and basic and qp < basic - 0.005 and qpq:
        rec["qp"] = r2(qp)
        rec["qpq"] = str(qpq)
    return rec


def process_dump(date, items, products, history):
    seen = 0
    for p in items:
        rec = parse_product(p)
        if not rec:
            continue
        seen += 1
        pid = rec["id"]
        old = products.get(pid)
        if old is None:
            rec["fs"] = date  # first seen
        else:
            rec["fs"] = old.get("fs", date)
            # behoud oude naam/afbeelding als ze nu leeg zijn
            for k in ("n", "b", "c", "img"):
                if not rec[k] and old.get(k):
                    rec[k] = old[k]
        rec["ls"] = date  # last seen
        products[pid] = rec

        if rec["p"] is None:
            continue
        h = history.setdefault(pid, [])
        if not h or h[-1][1] != rec["p"] or h[-1][2] != rec["pr"]:
            h.append([date, rec["p"], rec["pr"]])
    return seen


def price_at(h, date):
    """Prijs (zonder promo-onderscheid) op een datum: laatste wijziging <= date."""
    lo, hi, ans = 0, len(h) - 1, None
    while lo <= hi:
        mid = (lo + hi) // 2
        if h[mid][0] <= date:
            ans = h[mid][1]
            lo = mid + 1
        else:
            hi = mid - 1
    return ans


def compute_stats(products, history, dates, latest):
    stats = {"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
             "latest": latest, "first": dates[0] if dates else None,
             "dates": len(dates)}
    for p in products.values():  # afgeleide velden opnieuw berekenen
        for k in ("d30", "d365", "min", "max"):
            p.pop(k, None)
    current = {pid: p for pid, p in products.items() if p.get("ls") == latest and p.get("p")}
    stats["count"] = len(current)

    # --- stijgers & dalers per periode ---
    ld = dt.date.fromisoformat(latest)
    periods = {"week": 7, "maand": 30, "kwartaal": 91, "jaar": 365, "start": None}
    movers = {}
    for name, days in periods.items():
        ref = dates[0] if days is None else (ld - dt.timedelta(days=days)).isoformat()
        if dates and ref < dates[0]:
            ref = dates[0]
        rows = []
        for pid, p in current.items():
            h = history.get(pid)
            if not h:
                continue
            if days is None:  # sinds de eerste meting van dit product
                old = h[0][1]
            elif p.get("fs", latest) > ref:
                continue
            else:
                old = price_at(h, ref)
            if not old:
                continue
            pct = (p["p"] - old) / old * 100
            if abs(pct) < 0.5:
                continue
            rows.append([pid, round(pct, 1), old])
        rows.sort(key=lambda r: r[1])
        movers[name] = {"ref": ref, "up": rows[::-1][:100], "down": rows[:100],
                        "n_up": sum(1 for r in rows if r[1] > 0),
                        "n_down": sum(1 for r in rows if r[1] < 0)}
        # per product de % wijziging bijhouden voor zoeken/sorteren
        if name in ("maand", "jaar"):
            key = "d30" if name == "maand" else "d365"
            for pid, pct, _ in rows:
                products[pid][key] = pct
    stats["movers"] = movers

    # --- laagste / hoogste prijs ooit ---
    for pid, p in current.items():
        h = history.get(pid, [])
        if len(h) > 1:
            prices = [x[1] for x in h]
            p["min"], p["max"] = min(prices), max(prices)

    # --- prijsindex (ketting-index, Jevons), per week ---
    idx_dates = []
    seen_w = set()
    for d in dates:
        y, w, _ = dt.date.fromisoformat(d).isocalendar()
        if (y, w) not in seen_w:
            seen_w.add((y, w))
            idx_dates.append(d)
    if latest and (not idx_dates or idx_dates[-1] != latest):
        idx_dates.append(latest)

    def chain_index(pids):
        series, level = [], 100.0
        for i, d in enumerate(idx_dates):
            if i == 0:
                series.append([d, 100.0])
                continue
            prev = idx_dates[i - 1]
            logs = []
            for pid in pids:
                p = products[pid]
                if p.get("fs", "9999") > prev or p.get("ls", "0000") < d:
                    continue
                h = history.get(pid)
                if not h:
                    continue
                a, b = price_at(h, prev), price_at(h, d)
                if a and b and 1 / 3 < b / a < 3:
                    logs.append(math.log(b / a))
            if len(logs) >= 5:
                level *= math.exp(sum(logs) / len(logs))
            series.append([d, round(level, 2)])
        return series

    by_cat = {}
    for pid, p in products.items():
        by_cat.setdefault(p.get("cat") or "Overige", []).append(pid)
    stats["index"] = {"Alles": chain_index(list(products))}
    for cat, pids in sorted(by_cat.items(), key=lambda kv: -len(kv[1])):
        if len(pids) >= 30:
            stats["index"][cat] = chain_index(pids)

    # --- promo's & nieuw ---
    stats["promos"] = sorted((pid for pid, p in current.items() if p.get("pr")),
                             key=lambda pid: (products[pid].get("cat", ""), products[pid].get("n", "")))
    new_ref = (ld - dt.timedelta(days=30)).isoformat()
    stats["new"] = sorted((pid for pid, p in current.items()
                           if p.get("fs", "") > max(new_ref, dates[0] if dates else "")),
                          key=lambda pid: products[pid].get("fs", ""), reverse=True)[:300]
    stats["categories"] = sorted({p.get("cat") or "Overige" for p in current.values()})
    return stats


# --------------------------------------------------------------------------
# Recepten & weekmenu
# --------------------------------------------------------------------------

import random
import re
import unicodedata

NON_FOOD = ("Huisdieren", "Baby", "Lichaamsverzorging", "Niet-voeding", "Onderhoud", "Gezondheid", "Wijn")
SIZE_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l|st)\b")
MULTI_RE = re.compile(r"(\d+)\s*x\s*±?\s*(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l|st)\b")
TO_BASE = {"kg": ("m", 1000), "g": ("m", 1), "l": ("m", 1000), "cl": ("m", 10), "ml": ("m", 1), "st": ("st", 1)}


def norm_txt(s):
    return unicodedata.normalize("NFD", (s or "").lower()).encode("ascii", "ignore").decode()


def tokens(s):
    return re.findall(r"[a-z0-9]+", norm_txt(s))


def term_hit(term, toks):
    if term.endswith("*"):
        t = term[:-1]
        return any(x.startswith(t) for x in toks)
    return term in toks


def product_size(p):
    """('pack', grootte in g/ml of st, dim) | ('perkg', 1000, 'm') | ('perst', 1, 'st') | None"""
    c = norm_txt(p.get("c", ""))
    price, up, u = p.get("p"), p.get("up"), (p.get("u") or "").upper()
    if "±" in (p.get("c") or ""):
        return ("perkg", 1000, "m")
    for txt in (c, norm_txt(p.get("n", ""))):
        if not txt:
            continue
        m = MULTI_RE.search(txt)
        if m:
            dim, f = TO_BASE[m.group(3)]
            return ("pack", int(m.group(1)) * float(m.group(2).replace(",", ".")) * f, dim)
        ms = SIZE_RE.findall(txt)
        if ms:
            num, unit = ms[-1] if txt is not c else ms[0]
            dim, f = TO_BASE[unit]
            val = float(num.replace(",", ".")) * f
            if val > 0:
                return ("pack", val, dim)
    if not c and u in ("K", "L") and up and price and abs(price - up) < 0.011:
        return ("perkg", 1000, "m")
    if not c and u == "S":
        return ("perst", 1, "st")
    return None


def ingredient_cost(kind, size, price, need):
    if kind == "pack":
        packs = max(1, math.ceil(need / size - 1e-9))
        return packs, packs * price, need / size * price
    if kind == "perkg":
        c = need / 1000 * price
        return None, c, c
    packs = max(1, math.ceil(need - 1e-9))
    return packs, packs * price, need * price


def match_ingredient(ing, current):
    need, unit = ing["q"], ing["u"]
    want_dim = "st" if unit == "st" else "m"
    cats = ing.get("c")
    excl = [norm_txt(x) for x in ing.get("x", [])]
    cands = {}
    for q in ing.get("z", []):
        terms = norm_txt(q).split()
        for pid, p, toks in current:
            if pid in cands:
                continue
            if cats and not any(p["cat"].startswith(c) for c in cats):
                continue
            if not cats and p["cat"].startswith(NON_FOOD):
                continue
            if not all(term_hit(t, toks) for t in terms):
                continue
            if any(term_hit(x, toks) for x in excl):
                continue
            sz = product_size(p)
            if not sz or sz[2] != want_dim:
                continue
            packs, cart, used = ingredient_cost(sz[0], sz[1], p["p"], need)
            cands[pid] = (cart, used, sz)
    if not cands:
        return None
    key = (lambda kv: (kv[1][1], kv[1][0])) if ing.get("v") else (lambda kv: (kv[1][0], kv[1][1]))
    ranked = sorted(cands.items(), key=key)
    return ranked


def season_veg(r, seizoen):
    """Seizoensgroenten in een recept. Een * vooraan: diepvries of blik, dus nooit 'buiten het seizoen'."""
    out = {}
    for ing in r["ing"]:
        name = ing["n"].lower()
        kept = bool(re.search(r"diepvries|blik", name))
        for veg, s in seizoen.items():
            if re.fullmatch(s["z"], re.sub(r"\s*\(.*", "", name)):
                out[veg] = out.get(veg, True) and kept
    return [("*" if kept else "") + veg for veg, kept in out.items()]


def season_factor(gr, seizoen, month):
    """Kleiner dan 1 = voorrang. Houd dit gelijk met seasonFactor() in app.js."""
    good = sum(month in seizoen[g.lstrip("*")]["m"] for g in gr)
    bad = sum(not g.startswith("*") and month not in seizoen[g]["m"] for g in gr)
    return 0.75 ** min(good, 2) * 1.25 ** min(bad, 2)


def compute_recipes(products, latest, today):
    src = load_json(ROOT / "recepten.json", None)
    seizoen = load_json(ROOT / "seizoen.json", {})
    maanden = {k: v["m"] for k, v in seizoen.items()}
    if not src:
        return None
    current = [(pid, p, tokens(p.get("n", ""))) for pid, p in products.items()
               if p.get("ls") == latest and p.get("p")]
    out = []
    for r in src["recepten"]:
        base = r.get("personen", 4)
        ings, cpp, cart, promos, missing = [], 0.0, 0.0, 0, []
        for ing in r["ing"]:
            e = {"n": ing["n"], "q": ing["q"], "u": ing["u"]}
            if ing.get("v"):
                e["v"] = 1
            ranked = match_ingredient(ing, current) if ing.get("z") else None
            if ranked:
                pid, (c_cart, c_used, sz) = ranked[0]
                e.update(pid=pid, k=sz[0], s=round(sz[1], 2), alt=[k for k, _ in ranked[1:4]])
                cpp += c_used
                if not ing.get("v"):
                    cart += c_cart
                    promos += products[pid].get("pr", 0)
            elif not ing.get("v"):
                missing.append(ing["n"])
            ings.append(e)
        out.append({"id": r["id"], "naam": r["naam"], "tijd": r.get("tijd"), "eiwit": r.get("eiwit"),
                    "personen": base, "ing": ings, "stappen": r.get("stappen", []),
                    "cpp": round(cpp / base, 2), "kar": round(cart, 2), "promo": promos, "mist": missing,
                    "gr": season_veg(r, seizoen)})

    # ---- weekmenu: 5 recepten, wisselend per week ----
    # het menu loopt van maandag tot vrijdag: in het weekend plannen we al de komende week
    plan_day = today + dt.timedelta(days=7 - today.weekday()) if today.weekday() >= 5 else today
    y, w, _ = plan_day.isocalendar()
    week = f"{y}-W{w:02d}"
    month = dt.date.fromisocalendar(y, w, 1).month
    menus = load_json(DATA / "menus.json", {})
    if week not in menus:
        recent = {rid for k in sorted(menus)[-2:] for rid in menus[k]}
        rnd = random.Random(week)
        pool = [r for r in out if not r["mist"]]
        def score(r):
            return r["cpp"] * rnd.uniform(0.8, 1.25) * (1 - 0.08 * min(r["promo"], 3)) \
                * season_factor(r["gr"], seizoen, month)
        ranked = sorted(pool, key=score)
        fresh = [r for r in ranked if r["id"] not in recent] or ranked
        menu, per_eiwit = [], {}
        vega = next((r for r in fresh if r["eiwit"] == "vega"), None)
        if vega:
            menu.append(vega); per_eiwit["vega"] = 1
        for r in fresh + ranked:
            if len(menu) == 5:
                break
            if r in menu or per_eiwit.get(r["eiwit"], 0) >= 2:
                continue
            # niet twee keer dezelfde groente of twee keer soep in één week
            if {g.lstrip("*") for g in r["gr"]} & {g.lstrip("*") for x in menu for g in x["gr"]}:
                continue
            if "soep" in r["naam"].lower() and any("soep" in x["naam"].lower() for x in menu):
                continue
            menu.append(r); per_eiwit[r["eiwit"]] = per_eiwit.get(r["eiwit"], 0) + 1
        chosen = [r["id"] for r in sorted(menu, key=lambda r: rnd.random())]
        if len(chosen) < 5:  # te weinig bruikbare recepten: niets vastleggen
            return {"latest": latest, "week": week, "menu": chosen, "seizoen": maanden, "recepten": out}
        menus[week] = chosen
        menus = {k: menus[k] for k in sorted(menus)[-12:]}
        save_json(DATA / "menus.json", menus, pretty=True)
    return {"latest": latest, "week": week, "menu": menus[week], "seizoen": maanden, "recepten": out}


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--place-id", default=os.environ.get("PLACE_ID", "605"))
    ap.add_argument("--max-files", type=int, default=int(os.environ.get("MAX_FILES", "40")),
                    help="maximum aantal dumps per run (inhalen gebeurt over meerdere runs)")
    ap.add_argument("--source-dir", help="lokale map met dumps i.p.v. downloaden (voor tests)")
    ap.add_argument("--today", help="datum overschrijven (tests)")
    args = ap.parse_args()

    today = dt.date.fromisoformat(args.today) if args.today else dt.date.today()
    state = load_json(DATA / "state.json", {})
    if state.get("place_id") not in (None, args.place_id):
        sys.exit(f"data/ bevat winkel {state['place_id']}, niet {args.place_id}. "
                 "Wis de map data/ om van winkel te wisselen.")
    products = load_json(DATA / "products.json", {"products": {}})["products"]
    history = load_history()
    dates = state.get("dates", [])

    log(f"Winkel {args.place_id} | laatst verwerkt: {state.get('last_date', '-')}")
    all_keys = list_local_keys(args.source_dir) if args.source_dir else list_remote_keys(args.place_id)
    log(f"{len(all_keys)} dumps beschikbaar")
    if not all_keys:
        sys.exit(f"FOUT: geen dumps gevonden voor winkel {args.place_id}.")
    todo = select_keys(all_keys, state.get("last_date"), today)
    log(f"{len(todo)} te verwerken, deze run max {args.max_files}")
    todo = todo[: args.max_files]

    for i, key in enumerate(todo, 1):
        d = key_date(key)
        t0 = time.time()
        try:
            items = read_dump(key, args.source_dir)
        except Exception as e:  # noqa: BLE001
            log(f"[{i}/{len(todo)}] {d}: overslaan ({e})")
            continue
        n = process_dump(d, items, products, history)
        if n < 1000 and not args.source_dir:
            log(f"[{i}/{len(todo)}] {d}: slechts {n} producten, waarschijnlijk onvolledige dump")
        dates.append(d)
        state.update(last_date=d, last_key=key, place_id=args.place_id, dates=dates)
        log(f"[{i}/{len(todo)}] {d}: {n} producten ({time.time() - t0:.1f}s)")
        if not args.source_dir:
            time.sleep(2)  # vriendelijk blijven voor de server

    if not dates:
        sys.exit("FOUT: geen enkele dump kon verwerkt worden (zie de meldingen hierboven).")
    latest = dates[-1]
    stats = compute_stats(products, history, dates, latest)
    state["remaining"] = max(0, len(select_keys(all_keys, state.get("last_date"), today)))
    save_json(DATA / "products.json", {"latest": latest, "products": products})
    save_history(history)
    save_json(DATA / "stats.json", stats)
    rec = compute_recipes(products, latest, today)
    if rec:
        save_json(DATA / "recipes.json", rec)
    save_json(DATA / "state.json", state, pretty=True)
    log(f"Klaar: {stats['count']} producten op {latest}; nog {state['remaining']} dumps in te halen.")


if __name__ == "__main__":
    main()
