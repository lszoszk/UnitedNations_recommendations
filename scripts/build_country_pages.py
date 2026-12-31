#!/usr/bin/env python3
"""Static, crawlable page for every country in UHRI+.

    python3 scripts/build_country_pages.py            # fetch from the API and write
    python3 scripts/build_country_pages.py --out DIR  # write somewhere else

The dashboard is one JavaScript page, so a search engine sees one address and none of
the data. This writes plain HTML from the live API:

    country/                 index of countries, A–Z
    country/<slug>/          numbers by mechanism, latest recommendations, themes, documents
    sitemap.xml              the block between the two "country pages" comments

A page changes only when the data of that country change, and only then does its date in
the sitemap move. Standard library only. About 450 API requests, three at a time.
"""
import argparse
import datetime as dt
import gzip
import html
import json
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = "https://150.254.115.204/uhri-api/api/data"
SITE = "https://lszoszk.github.io/UnitedNations_recommendations"
HRC = "https://lszoszk.github.io/hrc-voting/country"
MIN_COUNTRIES = 190      # fewer than this means that something went wrong upstream
FIRST_DOCS = 8           # documents shown before "Show earlier documents" (treaty bodies: the latest of each)
QUOTE = 420              # characters of a quoted recommendation

# ── names ────────────────────────────────────────────────────────────────────
SHORT = {"United Kingdom of Great Britain and Northern Ireland": "United Kingdom",
         "United States of America": "United States", "State of Palestine*": "State of Palestine"}
THE = ("Bahamas", "Central African Republic", "Comoros", "Congo", "Cook Islands", "Democratic ", "Dominican Republic",
       "European Union", "Gambia", "Holy See", "Lao People", "Marshall Islands", "Netherlands", "Niger", "Philippines",
       "Republic of ", "Russian Federation", "Solomon Islands", "State of Palestine", "Sudan", "Syrian Arab Republic",
       "United ")
# HRC Voting uses other names for these; its own pages exist only for States that voted there.
HRC_SLUG = {"Czechia": "czech-republic", "Democratic Republic of the Congo": "dr-congo",
            "Syrian Arab Republic": "syria", "United Republic of Tanzania": "tanzania"}
HRC_PAGES = set("""afghanistan albania algeria angola argentina armenia australia austria azerbaijan bahamas bahrain
bangladesh barbados belarus belgium benin bhutan bolivia bosnia-and-herzegovina botswana brazil bulgaria burkina-faso
burundi cabo-verde cameroon canada chile china colombia congo costa-rica cote-d-ivoire croatia cuba cyprus czech-republic
denmark djibouti dominican-republic dr-congo ecuador egypt el-salvador eritrea estonia eswatini ethiopia fiji finland
france gabon gambia georgia germany ghana greece guatemala guinea-bissau guinea honduras hungary iceland india indonesia
iran iraq ireland italy japan jordan kazakhstan kenya kuwait kyrgyzstan latvia lebanon lesotho liberia libya lithuania
luxembourg madagascar malawi malaysia maldives mali marshall-islands mauritania mauritius mexico mongolia montenegro
morocco mozambique namibia nepal netherlands nicaragua niger nigeria north-macedonia norway pakistan panama paraguay peru
philippines poland portugal qatar republic-of-korea republic-of-moldova romania russian-federation rwanda
sao-tome-and-principe saudi-arabia senegal sierra-leone slovakia slovenia somalia south-africa spain sri-lanka sudan
sweden switzerland syria tanzania thailand togo tunisia turkiye uganda ukraine united-arab-emirates united-kingdom
united-states uruguay uzbekistan venezuela viet-nam zambia zimbabwe""".split())
# UNHRDB has a page for every State with a treaty body decision on an individual complaint.
UNHRDB = "https://lszoszk.github.io/generalcomments/country"
UNHRDB_PAGES = set("""albania algeria angola argentina armenia australia austria azerbaijan barbados belarus belgium benin
bolivia bosnia-and-herzegovina brazil bulgaria burkina-faso burundi cabo-verde cambodia cameroon canada
central-african-republic chad chile colombia costa-rica cote-d-ivoire croatia cyprus czechia
democratic-republic-of-the-congo denmark djibouti dominican-republic ecuador equatorial-guinea estonia finland france
georgia germany ghana greece guatemala guinea guyana hungary iceland ireland italy jamaica kazakhstan kyrgyzstan latvia
libya lithuania luxembourg madagascar maldives malta mauritius mexico monaco mongolia montenegro morocco namibia nepal
netherlands new-zealand nicaragua north-macedonia norway panama paraguay peru philippines poland portugal
republic-of-korea republic-of-moldova romania russian-federation saint-vincent-and-the-grenadines saudi-arabia senegal
serbia seychelles sierra-leone slovakia slovenia south-africa spain sri-lanka state-of-palestine suriname sweden
switzerland tajikistan timor-leste togo trinidad-and-tobago tunisia turkiye turkmenistan ukraine united-kingdom
united-republic-of-tanzania uruguay uzbekistan venezuela zambia""".split())

BODY = {
    "UPR": "Universal Periodic Review",
    "CAT": "Committee against Torture (CAT)",
    "CCPR": "Human Rights Committee (CCPR)",
    "CED": "Committee on Enforced Disappearances (CED)",
    "CEDAW": "Committee on the Elimination of Discrimination against Women (CEDAW)",
    "CERD": "Committee on the Elimination of Racial Discrimination (CERD)",
    "CESCR": "Committee on Economic, Social and Cultural Rights (CESCR)",
    "CMW": "Committee on Migrant Workers (CMW)",
    "CRC": "Committee on the Rights of the Child (CRC)",
    "CRC-OP-AC": "Committee on the Rights of the Child, Optional Protocol on armed conflict",
    "CRC-OP-SC": "Committee on the Rights of the Child, Optional Protocol on the sale of children",
    "CRPD": "Committee on the Rights of Persons with Disabilities (CRPD)",
    "SPT": "Subcommittee on Prevention of Torture (SPT)",
}
ROLE = {"SR": "Special Rapporteur", "IE": "Independent Expert", "WG": "Working Group"}
# Mandates whose short label in the data does not read as a name after "on".
IN = "the situation of human rights in "
MANDATE = {
    "Afghanistan": IN + "Afghanistan", "Belarus": IN + "Belarus", "Burundi": IN + "Burundi", "Cambodia": IN + "Cambodia",
    "DPRK": IN + "the Democratic People's Republic of Korea", "Eritrea": IN + "Eritrea", "Iran": IN + "Iran",
    "Myanmar": IN + "Myanmar", "Mali": IN + "Mali", "Somalia": IN + "Somalia",
    "Central African Republic": IN + "the Central African Republic",
    "Palestinian territory": IN + "the Palestinian territories occupied since 1967",
    "Assembly & association": "freedom of peaceful assembly and of association",
    "Countering terrorism": "human rights while countering terrorism", "Climate Change": "human rights and climate change",
    "Development": "the right to development", "Education": "the right to education",
    "Environment": "human rights and the environment", "Food": "the right to food", "Health": "the right to health",
    "Housing": "the right to adequate housing", "HR Defenders": "the situation of human rights defenders",
    "IDPs": "the human rights of internally displaced persons",
    "Independence of judges": "the independence of judges and lawyers",
    "Indigenous": "the rights of Indigenous Peoples", "Migrants": "the human rights of migrants",
    "Minorities": "minority issues", "Privacy": "the right to privacy",
    "Persons with disability": "the rights of persons with disabilities",
    "Racism": "contemporary forms of racism", "Sale of children": "the sale and sexual exploitation of children",
    "Slavery": "contemporary forms of slavery",
    "Summary executions": "extrajudicial, summary or arbitrary executions",
    "Toxic wastes": "toxics and human rights", "Trafficking": "trafficking in persons",
    "Truth, justice, reparation": "truth, justice, reparation and guarantees of non-recurrence",
    "Violence against women": "violence against women and girls",
    "Water & sanitation": "the human rights to safe drinking water and sanitation",
    "Older persons": "the rights of older persons",
    "Democratic and equitable international order": "a democratic and equitable international order",
    "Sexual Orientation & gender identity": "sexual orientation and gender identity",
    "Disappearances": "enforced or involuntary disappearances", "Mercenaries": "the use of mercenaries",
    "People of african descent": "people of African descent",
    "Transnational corporations": "business and human rights",
    "Women & girls": "discrimination against women and girls",
}
FAMILY = {"tb": ("Treaty bodies", "expert committees that adopt concluding observations"),
          "upr": ("Universal Periodic Review", "recommendations of other States"),
          "sp": ("Special Procedures", "Special Rapporteurs and other independent experts")}
# 2006–2011: the index's own wording ("r) …", "> SR Health wishes …"), not that of the document
SHORTENED = re.compile(r"^\s*[crwn]\)|\s[rwn]\)\s*\S|[A-Za-z] c\)\s*\S|^\s*>")


def esc(s):
    return html.escape(str(s), quote=True)


def enc(s):
    return urllib.parse.quote(s, safe="")


def fmt(n):
    return f"{n:,}"


def plural(n, word):
    return f"{fmt(n)} {word}{'' if n == 1 else 's'}"


def slugify(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def label(name):
    """Official name, without the index's asterisk except for Kosovo*, which has a note."""
    return "State of Palestine" if name == "State of Palestine*" else name


def short(name):
    return SHORT.get(name) or re.sub(r"\s*\(.*\)$", "", name)


def slug(name):
    return slugify(short(name))


def the(name):
    n = label(name)
    return ("the " if n.startswith(THE) and n != "Nigeria" else "") + n


def body_name(code):
    if code in BODY:
        return BODY[code]
    role, _, rest = code.partition(" ")
    return f"{ROLE[role]} on {MANDATE.get(rest, rest[:1].lower() + rest[1:])}" if role in ROLE else code


def family(code):
    return "upr" if code == "UPR" else "sp" if code[:3] in ("SR ", "IE ", "WG ") else "tb"


def tidy_symbol(s):
    """UN symbols as printed: the index has "ADD.2", "Add. 3", "35/26Add.3", "Add.2Old"."""
    s = s.strip().rstrip("*")
    if "(" in s or "," in s:             # annual reports, cited as they are
        return s
    s = re.sub(r"(-Moldova|New|Old)$", "", s.upper() if s == s.lower() else s)
    return re.sub(r"/?(Add|Corr|Rev)[. ]+(\d+)\w*", lambda m: f"/{m[1].capitalize()}.{m[2]}", s, flags=re.I)


def para_key(r):
    """Order in the document: 114.2 before 114.10, (b) before (aa)."""
    m = re.match(r"\s*(?:(\d+)(?:\.(\d+))?|\(([a-z]{1,2})\))", r["TextPlainCleaned"] or "")
    return (int(m[1]), int(m[2] or 0), "") if m and m[1] else (10**6, len(m[3]), m[3]) if m else (10**7, 0, "")


def quotable(r, name):
    """A recommendation in the words of the document and, in a joint report, one that names this State."""
    text = r["TextPlainCleaned"] or ""
    return (r["AnnotationType"] == "- Recommendations"
            and not ("2006" <= r["PublicationDate"][:4] <= "2011" and SHORTENED.search(text))
            and (len(r["Countries"]) < 2 or short(name).rstrip("*") in text))


def clip(s, n):
    s = " ".join(s.split())
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0].rstrip(",;:.") + " …"


def upr_cycle(symbol):
    """Reports of cycle 1 went to Council sessions 8–19, of cycle 2 to 21–34, of cycle 3 to 36–50."""
    n = int(re.match(r"A/HRC/(\d+)/", symbol)[1])
    return 1 if n < 20 else 2 if n < 35 else 3 if n < 51 else 4


# ── data ─────────────────────────────────────────────────────────────────────
def get(path, **q):
    url = f"{API}/{path}" + ("?" + urllib.parse.urlencode(q) if q else "")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                b = r.read()
            return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)
        except OSError:
            if attempt == 3:
                raise


def fetch(name):
    out, page_no = [], 1
    while True:
        r = get("records", countries=name, page_size=1000, page=page_no, sort_by="publication_date", sort_dir="desc")
        out += r["records"]
        if page_no >= r["total_pages"]:
            break
        page_no += 1
    if len(out) != r["total_records"]:
        sys.exit(f"{name}: {len(out)} records received, {r['total_records']} announced")
    return out


def group(parts, iso3):
    """Records by country name. A few new records carry a bare code ("IT") instead of the
    name; the UN symbol (CAT/C/ITA/CO/7) says which State it is."""
    data = defaultdict(dict)
    for name, records in parts.items():
        for r in records:
            target = name if len(name) > 2 else next((iso3[p] for p in r["Symbol"].upper().split("/") if p in iso3), None)
            if target:
                data[target][r["AnnotationId"]] = r
            else:
                print(f"! {name} {r['Symbol']}: State not recognised, record left out", file=sys.stderr)
    return {n: list(v.values()) for n, v in data.items()}


def iso_names(names):
    """ISO-3 code → name used by the index, from the dashboard's own map."""
    js = (ROOT / "dashboard-map.js").read_text(encoding="utf-8")
    full = {n.rstrip("*"): n for n in names}
    return {i: full[n] for i, _, n in re.findall(r"\[\s*-?\d+,\s*-?\d+,'([A-Z]{3})',(['\"])(.*?)\2,'\w+','\w+'\]", js) if n in full}


def documents(records, name):
    docs = {}
    for r in records:
        code = r["Body"].lstrip("- ").strip()
        symbol = tidy_symbol(r["Symbol"])
        d = docs.setdefault((symbol, code), {"symbol": symbol, "code": code, "date": "", "records": []})
        d["records"].append(r)
        d["date"] = max(d["date"], r["PublicationDate"][:10])
    for d in docs.values():
        d["quotable"] = sorted((r for r in d["records"] if quotable(r, name)), key=para_key)
    return sorted(docs.values(), key=lambda d: (d["date"], d["symbol"], d["code"]), reverse=True)


# ── pages ────────────────────────────────────────────────────────────────────
def page(path, depth, title, desc, crumb, body, extra):
    up, url = "../" * depth, f"{SITE}/{path}"
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "WebPage", "@id": url, "url": url, "name": title, "description": desc, "inLanguage": "en",
         "isPartOf": {"@type": "WebSite", "name": "UHRI+", "url": f"{SITE}/"}, **extra},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": n, "item": u} for i, (n, u) in enumerate(crumb)]}]}
    trail = [f'<a href="{up}index.html">UHRI+</a>', '<a href="../">Countries</a>', f"<span>{esc(crumb[-1][0])}</span>"]
    if depth == 1:
        trail = [trail[0], "<span>Countries</span>"]
    ld_text = json.dumps(ld, ensure_ascii=False).replace("</", "<\\/")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="UHRI+">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}/social-card.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="{up}favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&amp;family=JetBrains+Mono:wght@400;500&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="{up}country/country.css">
<script type="application/ld+json">{ld_text}</script>
<script src="{up}analytics-goatcounter.js" data-path="/country" data-title="Country pages"></script>
</head>
<body>
<div class="wrap">
<nav class="crumb" aria-label="Breadcrumb">{" › ".join(trail)}</nav>
<main>
{body}
</main>
<footer>
<p>Source: OHCHR <a href="https://uhri.ohchr.org/">Universal Human Rights Index</a> (from 2006) and, for the concluding observations of 1986–2006, bayefsky.com. UHRI+ is an independent research project, not a product of the United Nations. <a href="{up}dashboard.html#view=methodology">Methodology</a> · <a href="https://doi.org/10.5281/zenodo.21319464">Cite (DOI)</a></p>
<p>Part of <a href="https://lszoszk.github.io/humanrights/">Human Rights Law as Data</a>, together with the <a href="https://lszoszk.github.io/generalcomments/">UN Human Rights Database</a>, <a href="https://lszoszk.github.io/hrc-voting/">HRC Voting</a>, <a href="https://lszoszk.github.io/travaux-preparatoires/">UN Travaux Préparatoires</a>, <a href="https://lszoszk.github.io/ECHR-Dashboard/">HUDOC Researcher</a> and <a href="https://lszoszk.github.io/african-charter-researcher/">African Charter Researcher</a>.</p>
</footer>
</div>
</body>
</html>
"""


def doc_link(symbol):
    target = re.sub(r"\s*[(,].*$", "", symbol)      # "A/57/40 (Vol. I), para. 80" opens A/57/40
    return f'<a href="https://undocs.org/{esc(urllib.parse.quote(target, safe="/.-"))}">{esc(symbol)}</a>'


def table(docs, fam):
    def row(d):
        issues = " – list of issues" if re.search(r"/Q(PR)?/", d["symbol"]) else ""
        what = f"Cycle {upr_cycle(d['symbol'])}" if fam == "upr" else body_name(d["code"]) + issues
        cells = (d["date"][:4], esc(what), doc_link(d["symbol"]), fmt(len(d["records"])))
        return '<tr role="row">' + "".join(f'<td role="cell">{c}</td>' for c in cells) + "</tr>"

    def tab(ds):             # roles are explicit because the phone layout turns the rows into grids
        cols = ("Year", "Review" if fam == "upr" else "Body", "Document", "Records")
        head = "".join(f'<th scope="col" role="columnheader">{c}</th>' for c in cols)
        return (f'<table role="table"><thead role="rowgroup"><tr role="row">{head}</tr></thead>'
                f'<tbody role="rowgroup">{"".join(map(row, ds))}</tbody></table>')

    first = docs[:FIRST_DOCS]
    if fam == "tb":
        latest = {}
        for d in docs:
            latest.setdefault(d["code"], d)
        first = list(latest.values())
    out, rest = tab(first), [d for d in docs if d not in first]
    if rest:
        out += f'<details><summary>Show {plural(len(rest), "earlier document")}</summary>{tab(rest)}</details>'
    return out


def country_page(name, records):
    n, to, s = len(records), the(name), slug(name)
    docs = documents(records, name)
    first, last = min(d["date"][:4] for d in docs), docs[0]["date"][:4]
    span = first if first == last else f"{first}–{last}"
    by = Counter(family(r["Body"].lstrip("- ").strip()) for r in records)
    themes = Counter(t for r in records for t in dict.fromkeys(r["Themes"] or []))
    groups = Counter(t for r in records for t in dict.fromkeys(r["AffectedPersons"] or []))
    search = f"../../dashboard.html#view=search&country={enc(name)}"

    title = f"{short(name)}: UN human rights recommendations" + (", UPR and concluding observations" if by["upr"] and by["tb"]
                                                                 else " and concluding observations" if by["tb"] else "")
    kinds = [k for k, has in (("concluding observations", by["tb"]), ("UPR recommendations", by["upr"]), ("reports of Special Procedures", by["sp"])) if has]
    kinds = " and ".join([", ".join(kinds[:-1]), kinds[-1]] if len(kinds) > 1 else kinds)
    desc = (f"{fmt(n)} recommendations and observations of UN human rights bodies on {to}, {span}: {kinds}, "
            f"with links to the UN documents.")

    b = [f"<h1>UN human rights recommendations to {esc(to)}</h1>",
         f"<p>UHRI+ holds {fmt(n)} recommendations and observations on {esc(to)} from {plural(len(docs), 'UN document')} ({span}).</p>",
         '<dl class="kpi">' + "".join(f"<div><dt>{v}<span>{what}</span></dt><dd>{fmt(by[k])}</dd></div>" for k, (v, what) in FAMILY.items()) + "</dl>",
         f'<p><a class="btn" href="{esc(search)}">Search and filter them in UHRI+</a></p>']

    latest = [next((d for d in docs if family(d["code"]) == f and d["quotable"]), None) for f in FAMILY]
    latest = sorted((d for d in latest if d), key=lambda d: d["date"], reverse=True)
    if latest:
        b.append("<h2>Latest recommendations</h2>")
    for d in latest:
        shown, k = d["quotable"][:3], len(d["quotable"])
        what = f"Universal Periodic Review, cycle {upr_cycle(d['symbol'])}" if d["code"] == "UPR" else body_name(d["code"])
        count = f"{len(shown)} of {plural(k, 'recommendation')}" if k > len(shown) else plural(k, "recommendation")
        if len(d["records"]) > k:
            count += f" ({fmt(len(d['records']))} records with observations)"
        b.append(f'<section class="doc"><h3>{esc(what)}, {d["date"][:4]}</h3><p class="fine">{doc_link(d["symbol"])} · {count}</p>'
                 + "".join(f"<blockquote>{esc(clip(r['TextPlainCleaned'], QUOTE))}</blockquote>" for r in shown) + "</section>")

    def rank(counter, key):
        return '<ol class="rank">' + "".join(
            f'<li><a href="{esc(search)}&amp;{key}={enc(t)}">{esc(t)}</a><span class="n">{fmt(c)}</span></li>'
            for t, c in sorted(counter.items(), key=lambda x: (-x[1], x[0]))[:8]) + "</ol>"
    b.append(f'<h2>Themes and groups</h2><div class="two"><div><h3>Most frequent themes</h3>{rank(themes, "theme")}</div>'
             f'<div><h3>Groups mentioned most often</h3>{rank(groups, "group")}</div></div>')

    b.append("<h2>UN documents</h2>")
    for f, (v, _) in FAMILY.items():
        ds = [d for d in docs if family(d["code"]) == f]
        if ds:
            b.append(f"<h3>{v}{': concluding observations and other documents' if f == 'tb' else ''}</h3>" + table(ds, f))

    b.append("<h2>How to read these numbers</h2><p>The number of records depends on the treaties ratified, the calendar of reviews and the "
             "length of the documents. Therefore, a higher number does not mean a worse human rights record."
             + (" UPR recommendations are made by other States, and the recommending State is given in parentheses at the end. The list does not show "
                "whether the State under review accepted or noted a recommendation." if by["upr"] else " The UPR covers the UN Member States only.")
             + "</p>")
    if name == "Kosovo*":
        b.append('<p class="fine">* The asterisk comes from the OHCHR index. References to Kosovo shall be understood in the context of '
                 "Security Council resolution 1244 (1999).</p>")
    v, also = HRC_SLUG.get(name, s), []
    if s in UNHRDB_PAGES:
        also.append(f'<a href="{UNHRDB}/{s}/">UN treaty body decisions on complaints against {esc(to)}</a>')
    if v in HRC_PAGES:
        also.append(f'<a href="{HRC}/{v}/">how {esc(to)} voted in the Commission on Human Rights and the Human Rights Council</a>')
    if also:
        b.append(f'<p>See also: {" and ".join(also)}.</p>')
    crumb = [("UHRI+", f"{SITE}/"), ("Countries", f"{SITE}/country/"), (label(name), f"{SITE}/country/{s}/")]
    return page(f"country/{s}/", 2, title, desc, crumb, "\n".join(b), {"about": {"@type": "Place", "name": label(name)}})


def index_page(data, total):
    names = sorted(data, key=lambda n: slugify(label(n)))
    li = "".join(f'<li><a href="{slug(n)}/">{esc(label(n))}</a><span class="n">{fmt(len(data[n]))}</span></li>' for n in names)
    title = "UN human rights recommendations by country | UHRI+"
    desc = (f"Recommendations and observations of UN treaty bodies, the Universal Periodic Review and Special Procedures on "
            f"{len(names) - 1} countries and territories and the European Union, with links to the UN documents.")
    body = (f"<h1>UN human rights recommendations by country</h1>\n<p>UHRI+ holds {fmt(total)} recommendations and observations of UN treaty "
            f"bodies, the Universal Periodic Review (UPR) and Special Procedures. The country pages present the latest recommendations, the "
            f'most frequent themes and the list of UN documents.</p>\n<ul class="az">{li}</ul>\n'
            f'<p class="fine">The figures show the number of records in UHRI+. Names follow the OHCHR index.</p>')
    return page("country/", 1, title, desc, [("UHRI+", f"{SITE}/"), ("Countries", f"{SITE}/country/")], body, {})


def write(out, pages):
    """Write the pages; a page whose content has not changed keeps its date in the sitemap."""
    sm = out / "sitemap.xml"
    xml = (sm if sm.exists() else ROOT / "sitemap.xml").read_text(encoding="utf-8")
    old = dict(re.findall(r"<loc>([^<]+)</loc><lastmod>([^<]+)</lastmod>", xml))
    today, changed, lines = dt.date.today().isoformat(), 0, []
    for path, text in pages.items():
        p, url, date = out / path / "index.html", f"{SITE}/{path}", today
        if p.exists() and p.read_text(encoding="utf-8") == text:
            date = old.get(url, today)
        else:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding="utf-8")
            changed += 1
        lines.append(f"  <url><loc>{url}</loc><lastmod>{date}</lastmod></url>")
    block = "\n".join(["  <!-- country pages: start -->", *lines, "  <!-- country pages: end -->", ""])
    xml = re.sub(r"  <!-- country pages: start -->.*?<!-- country pages: end -->\n", "", xml, flags=re.S)
    sm.write_text(xml.replace("</urlset>", block + "</urlset>"), encoding="utf-8")
    return changed


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=ROOT)
    out = ap.parse_args().out
    facets = get("facets")
    names = facets["countries"]
    with ThreadPoolExecutor(3) as pool:
        parts = dict(zip(names, pool.map(fetch, names)))
    data = group(parts, iso_names(names))
    if len(data) < MIN_COUNTRIES or len({slug(n) for n in data}) != len(data):
        sys.exit(f"{len(data)} countries or repeated addresses: nothing written")
    pages = {"country/": index_page(data, facets["total_records"]), **{f"country/{slug(n)}/": country_page(n, data[n]) for n in sorted(data)}}
    print(f"{len(data)} countries; {write(out, pages)} of {len(pages)} pages changed")


if __name__ == "__main__":
    main()
