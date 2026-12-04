# NHRAP Evidence Compiler (prototype)

A preparatory compilation of UN human rights recommendations for a national human rights action plan (NHRAP), built on the [UHRI+](../) data.

Authors: Łukasz Szoszkiewicz (Adam Mickiewicz University in Poznań) and Magdalena Marynowska (University of Warsaw).

Live: <https://lszoszk.github.io/UnitedNations_recommendations/nhrap-compiler/>

## What it does

1. Takes a State's recommendations and concerns from the UHRI+ API (Universal Periodic Review, treaty bodies, Special Procedures).
2. Groups them by the ten areas that the OHCHR Handbook on National Human Rights Plans of Action (2002, sec. 9.7) suggests for a plan's content, through a mapping of the 100 UHRI themes to these areas. Empty areas are shown (Chalabi's criterion of comprehensive scope).
3. Shows how the picture changes with the choice of mechanisms (UPR, treaty bodies, Special Procedures).
4. Exports a compilation to Word (.docx) or CSV, with empty columns for the people preparing the plan: accepted, implementing activities, lead body and partners, timeframe, resources, indicator (Chalabi 2025, criteria 4, 5, 6, 9 and 10; Handbook secs 9.5 and 9.6).

The compilation uses no AI model: the tool counts and groups the labels that UHRI already gives the recommendations, and every recommendation links to its source document.

## The axis from the talk

Above the areas, a strip shows the five ways of dividing work between AI and people from the talk in Valencia (slide 3) and where each appears in the tool: generating a draft (not offered), supporting judgement ("Suggest activities (AI)"), sorting ("Sort into your plan"), building tools (the areas and the download, without a model reading the recommendations) and human only (the empty columns of the download and the choice of priorities). Its buttons lead to those parts. The same strip opens the "Sort into your plan" tab, there with "You are here" on sorting. It is shown open the first time a State is loaded on a computer and folded to one line afterwards and on phones; a person's own choice to open or fold it is remembered.

## Layout

The page follows the system's light or dark setting. The footer with the authors stays at the bottom of the screen; on phones it keeps only the names and the link to UHRI+.

## Simple and advanced view

The page opens in a simple view for people who prepare national plans but have not used AI tools: three numbered steps (choose a State, areas of the plan, download), one "Suggest activities (AI)" button per recommendation, and filters folded away. "Advanced view" (top right, remembered in the browser) adds the mechanisms comparison, the mapping editor, the AI settings (model, sources, side-by-side comparison), the UHRI theme labels on each recommendation and the file upload.

## Recurring recommendations

Above the areas, a box lists what the UN has asked the State for again and again, counted from the text without a model:

- **Ratifications asked for:** recommendations that ask to ratify or accede to a treaty, found by the treaty's name (20 treaties and protocols, e.g. OP-ICESCR, ICPPED, ICRMW, OP-CAT, ILO Conventions 169, 189 and 190).
- **The same demand, repeated:** recommendations in near-identical words (TF-IDF cosine of at least 0.5, every pair in a group that close, compared only within one UHRI theme), at least three of them, from at least two mechanisms or over at least three years. Ratification requests and procedural requests (reports, follow-up within a year) are left out.

Each group shows the number of recommendations and mechanisms, the years and a timeline, and lists the recommendations with links. Groups are ordered by years × mechanisms. The CSV export has a column "Recurring (counted without a model)". A recommendation that returns may show an unresolved issue, but also partial progress or a mechanism's follow-up; the tool says "recurring", not "unimplemented".

Checked on 1 December 2026 against a Python prototype on Poland (11 treaties, 6 groups), Spain and Kenya; of 333 ratification hits in the three States, one was a request to withdraw a reservation (since excluded).

## Mapping

`DRAFT` in `index.html` assigns each UHRI theme to one Handbook area or leaves it unassigned. It is a draft by the authors (1 December 2026) and involves judgement; users can change it in the "Mapping" tab (saved in their browser only). A recommendation is listed under every area its themes point to. Three themes are left unassigned on purpose:

- "Constitutional & legislative framework" and "Legal & institutional reform", which UHRI attaches to almost any recommendation to legislate or reform;
- "Reservations", which in the current UHRI+ export also appears on many recommendations that do not concern reservations to treaties (under review).

## Sorting under a plan's own themes

The "Sort into your plan" tab sorts the recommendations of one UN document (at most 60) under the themes of a plan that the user pastes, in two ways, as in the pilot study of the chapter:

- **A, without a model:** the user links each UHRI theme found in the document to one of the plan's themes (or to none), and the recommendations follow their labels. The result is the same every time. The mapping can be downloaded as JSON and compared with another person's mapping (share of recommendations with the same themes).
- **B, with a model:** the model (Sonnet 5.5 by default) places each recommendation under one or more themes, 20 recommendations per call, with structured output. Another run may place some recommendations differently.

The tool shows where A and B give the same themes, partly the same or different ones, with the share of agreement. Where they differ, a person chooses A, B, both or neither; that choice is sent as a rating (`kind=sort`). The result downloads as CSV. Do not use it on Finland, Georgia or the Republic of Moldova before the references of the pilot study are fixed.

## Tour for first-time visitors

On the first visit a six-step tour shows the three steps, the AI button and the advanced view, and links each step to the slides of the talk in Valencia (<https://lszoszk.github.io/talks/nhrap-valencia-2026/>). "How it works" in the header opens it again; `?notour` skips it.

## Optional "AI suggests" step

For one recommendation at a time, a Claude model (Sonnet 5.5 or Haiku 5.5, or both side by side) proposes two or three implementing activities, each with a lead body named by its function and an output indicator. Suggestions are marked as AI-generated; only what a person accepts goes into the export, tagged "[AI-suggested]".

- The call goes from the browser to `api.anthropic.com` with the user's own API key (`@anthropic-ai/sdk` 1.9.0, `dangerouslyAllowBrowser`). The key is kept in memory, or in `sessionStorage` if the user asks.
- The first click asks for a workshop code or an API key. A workshop code works only if `workshop-key.json` (an API key encrypted with the code: PBKDF2-SHA256, 600,000 iterations, AES-GCM) sits next to the page; the browser decrypts it locally. Anyone with the code can read the key in the browser, so use a key with a low spend limit and revoke it after the workshop.
- In the simple view one call is made with Claude Sonnet 5.5 and the sources; the advanced view lets the user change both.
- Sent: the recommendation text, the State, the mechanism, the document symbol and the Handbook area. Nothing else.
- Use a key from a separate Console workspace with a spend limit.

### With sources

With "Use additional sources", the model first searches:

- UN human rights texts, above all General Comments, through the UN Human Rights Database MCP server (`/unhrdb-mcp-rpc/mcp`);
- views of the UN treaty bodies on individual communications concerning the State, through the same server (scope `jur`);
- the State's constitution in force, through the Constitute Project API (searched by the browser; CC BY-NC);
- for Council of Europe States, the case law of the European Court of Human Rights (HUDOC Researcher, `/echr-api/mcp`); for African Union States, the African human rights system (African Charter Researcher, `/banjul-mcp/mcp`).

The MCP servers are called by Anthropic's API (MCP connector, beta `mcp-client-2025-11-20`). Each activity lists one to three grounds with a citation and a quote of at most 30 words. If the search fails, the tool offers to try again without sources. The tool checks every quote against the texts the searches returned and marks it ✓ (found) or ✗ (not found). Unverified citations are marked "(unverified)" in the export.

The side-by-side comparison runs either the two models or the same model with and without sources.

### Ratings

Under each suggested activity, people click "Good" (keeps it for the download) or "Not good" (drops it) and, after "Not good", may add a short comment; "Add the good ones to the download" takes the activities rated Good. One decision per activity, so every accepted activity is also a rating. The page explains why it asks (research on where AI suggestions help in preparing action plans and where they fail) and the About tab lists what is stored. Each rating is a GET request to the UHRI+ API (`/api/data/health?nhrap_fb=1&...`) with the recommendation's identifier and symbol, the State, the area, the model, whether sources were used, the rated activity, the number of grounds (and of grounds found) and the comment, so it is recorded in the server's access log. No name is asked for; the log also holds the IP address, which the extraction script does not copy. Nothing is sent from a local copy (`localhost`). In the comparison views each column has its own suggestion id, so ratings of the two columns for the same recommendation can be paired.

## Limitations

- The UHRI labels are OHCHR's and are not exhaustive; the compilation inherits their gaps and errors. Since 2019–20 OHCHR assigns them with machine-learning support (HURIDOCS: algorithms suggest themes, groups and SDGs), so "no model" in this tool means that no model reads the recommendations in the tool's own steps (except the optional AI steps).
- If the UHRI+ API does not answer (e.g. on a conference network), saved copies of Spain, Poland and Côte d'Ivoire from 1 December 2026 are used (`fallback/`).
- National evidence (legislation, statistics, reports of national human rights institutions and civil society) is not included.
- The tool does not set priorities or decide which recommendations enter a plan.

## Local testing

The UHRI+ API accepts requests only from `https://lszoszk.github.io`. For a local copy, run `python3 nhrap-compiler/dev_server.py` from the repository folder: it serves the repository and passes `/uhri-api/` on to the API, so the page and the data come from one address. Then open <http://localhost:8786/nhrap-compiler/?api=http://localhost:8786/uhri-api> (the `api` parameter accepts only `localhost` and `127.0.0.1`). Ratings are not sent from a local copy.

## Sources

- OHCHR, *Handbook on National Human Rights Plans of Action* (Professional Training Series No 10, 2002).
- Azadeh Chalabi, 'Developments and Challenges of Designing National Human Rights Action Plans: 1994–2024' (2025) 17(2) *Journal of Human Rights Practice* huaf002, <https://doi.org/10.1093/jhuman/huaf002>.
- OHCHR, UN Doc A/HRC/41/25 (2019), para 18(d).
- Data: OHCHR [Universal Human Rights Index](https://uhri.ohchr.org/en), cleaned in UHRI+ (<https://doi.org/10.5281/zenodo.21319464>).

Prepared for the workshop on National Human Rights Action Planning (Valencia, 3–4 December 2026), as part of a chapter by Magdalena Marynowska and Łukasz Szoszkiewicz. The code was written with an AI coding assistant.
