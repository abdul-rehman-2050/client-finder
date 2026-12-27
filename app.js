import { h, render } from "preact";
import { useState, useEffect, useRef } from "preact/hooks";
import htm from "htm";
import { SAMPLE } from "./data.js";

const html = htm.bind(h);

const CONFIG = {
  SHEET_API_URL: "https://script.google.com/macros/s/AKfycbxpdI8a6Wi0URq2EllRkAeBx_D6kpjEwhR-F2ULL_imnA5z5N3pP23kKjm1cIy728b9/exec"
};
const STATUSES = ["New", "Shortlisted", "Bidding", "Skipped"];
const TYPES = ["Fixed price", "Hourly", "Not stated"];
const QUICK = ["Agentic", "Python", "ESP32", "IoT", "YOLO", "MATLAB", "Dashboard", "PCB"];
const PER_PAGE = 10;
const DEMO = new URLSearchParams(location.search).has("demo");

/* ================= STORE ================= */
const store = { clients: [], source: "loading", error: "", toast: "", listeners: new Set() };
function emit() { store.listeners.forEach(fn => fn()); }
function useStore() {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump(n => n + 1);
    store.listeners.add(fn);
    fn(); // catch up on changes that happened before this component subscribed
    return () => store.listeners.delete(fn);
  }, []);
  return store;
}
let toastTimer;
function toast(msg) {
  clearTimeout(toastTimer);
  store.toast = msg; emit();
  toastTimer = setTimeout(() => { store.toast = ""; emit(); }, 2600);
}

/* ================= KEY + THEME ================= */
const keyStore = {
  get() { try { return localStorage.getItem("cf_key") || ""; } catch (e) { return ""; } },
  set(k) { try { localStorage.setItem("cf_key", k); } catch (e) {} },
  clear() { try { localStorage.removeItem("cf_key"); } catch (e) {} }
};
function getTheme() { try { return localStorage.getItem("cf_theme") || "light"; } catch (e) { return "light"; } }
function applyTheme(t) {
  try { localStorage.setItem("cf_theme", t); } catch (e) {}
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

/* ================= DATA ================= */
// Budget and job type are read from the Notes text, build time from Resources.
function budgetOf(c) {
  const m = String(c.notes || "").match(/(?:C\$|\$|€|£|₹)\s?[\d,.]+(?:\s*(?:-|–|to)\s*(?:\$|€|£|₹)?[\d,.]+)?\s*(\/\s?h(?:ou)?r?\b|fixed)/i);
  if (!m) return { type: "Not stated", amount: "" };
  const hourly = m[1].startsWith("/");
  const amount = m[0].slice(0, m[0].length - m[1].length).trim();
  return { type: hourly ? "Hourly" : "Fixed price", amount };
}
function buildTimeOf(c) {
  const m = String(c.resources || "").match(/~\s?(\d+(?:\s?[-–]\s?\d+)?)\s?h\b/i);
  return m ? `${m[1]} hrs` : "";
}
function prepare(rows) {
  return rows.map((c, i) => ({
    ...c,
    id: String(c.row ?? i + 1),
    status: c.status || "New",
    budget: budgetOf(c),
    buildTime: buildTimeOf(c),
    tags: String(c.skills || "").split(/,\s*(?![^()]*\))/).map(s => s.trim()).filter(Boolean),
    time: Date.parse(c.date) || 0
  }));
}
function useSample(reason) {
  store.source = "sample"; store.error = reason; store.clients = prepare(SAMPLE);
}

async function loadClients() {
  if (DEMO) { useSample("demo"); emit(); return; }
  const key = keyStore.get();
  if (!key) { store.source = "nokey"; store.clients = []; emit(); return; }
  store.source = "loading"; emit();
  try {
    const res = await fetch(`${CONFIG.SHEET_API_URL}?action=list&key=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (data.ok) {
      store.source = "sheet"; store.error = ""; store.clients = prepare(data.rows);
    } else if (/key/i.test(data.error || "")) {
      keyStore.clear();
      store.source = "badkey"; store.clients = [];
    } else {
      useSample(data.error);
    }
  } catch (err) {
    useSample(String(err.message || err));
  }
  emit();
}

function patchClient(id, patch) {
  store.clients = store.clients.map(c => (c.id === id ? { ...c, ...patch } : c));
  emit();
}
async function setStatus(client, status) {
  const old = client.status;
  patchClient(client.id, { status });
  const label = { Shortlisted: "Saved", Skipped: "Marked not interested", Bidding: "Marked as bidding", New: "Reset to new" }[status];
  if (store.source !== "sheet") { toast(`${label} (demo only, not written to the sheet)`); return; }
  try {
    const url = `${CONFIG.SHEET_API_URL}?action=update&key=${encodeURIComponent(keyStore.get())}` +
      `&title=${encodeURIComponent(client.title)}&status=${encodeURIComponent(status)}`;
    const data = await (await fetch(url)).json();
    if (!data.ok) throw new Error(data.error || "Update failed");
    toast(label);
  } catch (err) {
    patchClient(client.id, { status: old });
    toast(`Could not save: ${err.message}`);
  }
}

/* ================= ROUTER ================= */
function parseRoute() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  return { name: parts[0] || "home", id: parts[1] ? decodeURIComponent(parts[1]) : null, params: new URLSearchParams(qs) };
}
function useRoute() {
  const [route, setRoute] = useState(parseRoute());
  useEffect(() => {
    const fn = () => setRoute(parseRoute());
    addEventListener("hashchange", fn);
    return () => removeEventListener("hashchange", fn);
  }, []);
  return route;
}
function go(path) { location.hash = path; }
function link(path, params) {
  const qs = params ? params.toString() : "";
  return `#${path}${qs ? `?${qs}` : ""}`;
}
function searchFor(q) { go(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : "/search"); }

/* ================= HELPERS ================= */
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function Hl({ text, terms }) {
  const t = String(text ?? "");
  if (!terms || !terms.length) return t;
  const re = new RegExp("(" + terms.map(escRe).join("|") + ")", "gi");
  return t.split(re).map((p, i) => (i % 2 ? html`<mark>${p}</mark>` : p));
}
const listParam = (params, k) => (params.get(k) || "").split("|").filter(Boolean);
function matches(c, terms) {
  const hay = [c.title, c.country, c.requirements, c.skills, c.resources, c.notes, c.status].join(" ").toLowerCase();
  return terms.every(t => hay.includes(t));
}
function metaLine(c) {
  const parts = [];
  parts.push(c.budget.amount ? `${c.budget.type}: ${c.budget.amount}` : "Budget not stated");
  if (c.buildTime) parts.push(`Est. build: ${c.buildTime}`);
  return parts.join("  ·  ");
}

/* ================= ICONS ================= */
const PATHS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5 12 4.5 4.5",
  heart: "M12 20s-8-4.6-8-10.4C4 6.8 6 5 8.3 5c1.6 0 3 .9 3.7 2.2C12.700 5.900 14.100 5 15.700 5 18 5 20 6.800 20 9.600 20 15.400 12 20 12 20z",
  down: "M7 4v10m0 0 4 7c1.500 0 2.200-1 2-2.500L12.500 14H18c1.200 0 2.200-1.100 2-2.300l-1.100-6C18.700 4.700 17.900 4 17 4H4v10h3",
  back: "M20 12H4m0 0 7-7m-7 7 7 7",
  external: "M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  pin: "M12 21s-6-5.500-6-11a6 6 0 0 1 12 0c0 5.500-6 11-6 11zm0-8.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  sliders: "M4 7h10m4 0h2M4 17h2m4 0h10M16 5v4M8 15v4",
  close: "M6 6l12 12M18 6 6 18"
};
function Icon({ name, filled }) {
  return html`<svg class="icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"
    fill=${filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d=${PATHS[name]} /></svg>`;
}

/* ================= SHARED UI ================= */
function SearchBar({ initial = "", big, autofocus }) {
  const [q, setQ] = useState(initial);
  useEffect(() => setQ(initial), [initial]);
  return html`
    <form class=${"searchbar" + (big ? " big" : "")} role="search" onSubmit=${e => { e.preventDefault(); searchFor(q); }}>
      <${Icon} name="search" />
      <input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search for jobs" aria-label="Search for jobs" autofocus=${autofocus} />
      ${q && html`<button type="button" class="clear" aria-label="Clear search" onClick=${() => { setQ(""); searchFor(""); }}><${Icon} name="close" /></button>`}
    </form>`;
}

function Header({ route }) {
  const s = useStore();
  const saved = s.clients.filter(c => c.status === "Shortlisted").length;
  const on = name => (route.name === name ? "on" : "");
  return html`
    <header class="top">
      <div class="top-main">
        <a class="brand" href="#/">client<b>finder</b></a>
        <nav>
          <a class=${on("search")} href="#/search">Find work</a>
          <a class=${on("shortlist")} href="#/shortlist">Saved jobs${saved ? html` <span class="count">${saved}</span>` : ""}</a>
          <a class=${on("settings")} href="#/settings">Settings</a>
        </nav>
      </div>
      <nav class="cats" aria-label="Quick searches">
        ${QUICK.map(k => html`<a href=${`#/search?q=${k}`} class=${(route.params.get("q") || "").toLowerCase() === k.toLowerCase() ? "on" : ""}>${k}</a>`)}
      </nav>
    </header>`;
}

function Banner({ s }) {
  if (s.source === "nokey") return html`<div class="banner">Connect your sheet to see jobs. <a href="#/settings">Add your key in Settings</a></div>`;
  if (s.source === "badkey") return html`<div class="banner error">The sheet rejected that key. <a href="#/settings">Check it in Settings</a></div>`;
  if (s.source === "sample") return html`<div class="banner">${s.error === "demo" ? "Demo data" : `Offline sample: ${s.error || "sheet unreachable"}`}. Changes are not saved to your sheet.</div>`;
  return null;
}

function SaveButtons({ c }) {
  const saved = c.status === "Shortlisted";
  const no = c.status === "Skipped";
  const press = (e, status) => { e.stopPropagation(); setStatus(c, status); };
  return html`
    <div class="tile-actions">
      <button class=${"round" + (no ? " on-no" : "")} aria-pressed=${no} aria-label="Not interested" title="Not interested" onClick=${e => press(e, no ? "New" : "Skipped")}><${Icon} name="down" /></button>
      <button class=${"round" + (saved ? " on-yes" : "")} aria-pressed=${saved} aria-label="Save job" title="Save job" onClick=${e => press(e, saved ? "New" : "Shortlisted")}><${Icon} name="heart" filled=${saved} /></button>
    </div>`;
}

function Tags({ tags, terms, max }) {
  const shown = max ? tags.slice(0, max) : tags;
  return html`
    <div class="tags">
      ${shown.map(t => html`<a class="tag" href=${`#/search?q=${encodeURIComponent(t.split(/[ (/]/)[0])}`} onClick=${e => e.stopPropagation()}><${Hl} text=${t} terms=${terms} /></a>`)}
      ${tags.length > shown.length && html`<span class="tag">+${tags.length - shown.length}</span>`}
    </div>`;
}

function Tile({ c, terms, params }) {
  const href = link(`/client/${c.id}`, params);
  return html`
    <article class=${"tile" + (c.status === "Skipped" ? " dim" : "")} onClick=${() => { location.hash = href; }}>
      <div class="tile-head">
        <div>
          <small>Posted ${c.date || "date unknown"}${c.status !== "New" ? html`<span class=${"badge st-" + c.status}>${c.status === "Shortlisted" ? "Saved" : c.status}</span>` : ""}</small>
          <h2><a href=${href} onClick=${e => e.stopPropagation()}><${Hl} text=${c.title} terms=${terms} /></a></h2>
        </div>
        <${SaveButtons} c=${c} />
      </div>
      <p class="meta">${metaLine(c)}</p>
      <p class="desc"><${Hl} text=${String(c.requirements || "").replace(/^OVERVIEW\s+/, "")} terms=${terms} /></p>
      <${Tags} tags=${c.tags} terms=${terms} max=${5} />
      <p class="where"><${Icon} name="pin" /> ${c.country || "Worldwide"}</p>
    </article>`;
}

/* ================= PAGES ================= */
function Home() {
  const s = useStore();
  const [q, setQ] = useState("");
  const random = () => {
    const pool = s.clients.filter(c => c.status !== "Skipped");
    if (pool.length) go(`/flash/${pool[Math.floor(Math.random() * pool.length)].id}`);
  };
  return html`
    <main class="home">
      <h1>Find your next <span>client</span></h1>
      <form class="home-form" role="search" onSubmit=${e => { e.preventDefault(); searchFor(q); }}>
        <div class="searchbar big">
          <${Icon} name="search" />
          <input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search by skill, title or country" aria-label="Search for jobs" autofocus />
        </div>
        <div class="home-btns">
          <button class="btn primary" type="submit">Search jobs</button>
          <button class="btn outline" type="button" onClick=${random} disabled=${!s.clients.length}>Random client</button>
        </div>
      </form>
      <p class="muted">${s.source === "loading" ? "Loading jobs…" : s.clients.length ? `${s.clients.length} jobs in your sheet` : ""}</p>
      <${Banner} s=${s} />
    </main>`;
}

function Results({ params, savedOnly, base }) {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const q = params.get("q") || "";
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const sel = { status: listParam(params, "status"), type: listParam(params, "type"), country: listParam(params, "country") };
  const sort = params.get("sort") || "newest";

  const pool = s.clients.filter(c => (!savedOnly || c.status === "Shortlisted") && matches(c, terms));
  let results = pool.filter(c =>
    (!sel.status.length || sel.status.includes(c.status)) &&
    (!sel.type.length || sel.type.includes(c.budget.type)) &&
    (!sel.country.length || sel.country.includes(c.country)));
  if (sort === "newest") results = [...results].sort((a, b) => b.time - a.time);
  if (sort === "title") results = [...results].sort((a, b) => a.title.localeCompare(b.title));

  const pages = Math.max(1, Math.ceil(results.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number(params.get("page")) || 1));
  const visible = results.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const update = (changes) => {
    const p = new URLSearchParams(params);
    p.delete("page");
    Object.entries(changes).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k)));
    location.hash = link(base, p);
  };
  const toggle = (k, v) => update({ [k]: (sel[k].includes(v) ? sel[k].filter(x => x !== v) : [...sel[k], v]).join("|") });
  const active = sel.status.length + sel.type.length + sel.country.length;
  const countries = [...new Set(s.clients.map(c => c.country).filter(Boolean))].sort();

  const group = (title, key, options, field) => html`
    <fieldset>
      <legend>${title}</legend>
      ${options.map(o => html`
        <label class="check">
          <input type="checkbox" checked=${sel[key].includes(o)} onChange=${() => toggle(key, o)} />
          <span>${o === "Shortlisted" ? "Saved" : o}</span>
          <em>${pool.filter(c => field(c) === o).length}</em>
        </label>`)}
    </fieldset>`;

  return html`
    <main class="results-page">
      <div class="search-row">
        <${SearchBar} initial=${q} />
        <button class=${"round filter-toggle" + (open ? " on-yes" : "")} aria-label="Filters" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name="sliders" /></button>
      </div>
      <div class="tabs">
        <a class=${savedOnly ? "" : "on"} href=${link("/search", params)}>Jobs</a>
        <a class=${savedOnly ? "on" : ""} href="#/shortlist">Saved</a>
      </div>
      <div class="columns">
        <aside class=${"filters" + (open ? " open" : "")}>
          <div class="filters-head">
            <strong>Filter by</strong>
            ${active > 0 && html`<button class="textlink" onClick=${() => update({ status: "", type: "", country: "" })}>Clear ${active}</button>`}
          </div>
          ${group("Job type", "type", TYPES, c => c.budget.type)}
          ${group("Status", "status", STATUSES, c => c.status)}
          ${countries.length > 0 && group("Client location", "country", countries, c => c.country)}
        </aside>
        <section>
          <div class="list-head">
            <span>${results.length} ${results.length === 1 ? "job" : "jobs"} found</span>
            <label>Sort by
              <select value=${sort} onChange=${e => update({ sort: e.target.value })}>
                <option value="newest">Newest</option>
                <option value="sheet">Sheet order</option>
                <option value="title">Title A–Z</option>
              </select>
            </label>
          </div>
          <${Banner} s=${s} />
          ${s.source === "loading" && html`<p class="empty">Loading jobs…</p>`}
          ${s.source !== "loading" && s.clients.length > 0 && !results.length && html`
            <p class="empty">${savedOnly && !q && !active ? "No saved jobs yet. Press the heart on a job to save it." : "No jobs match. Clear a filter or try fewer words."}</p>`}
          ${visible.map(c => html`<${Tile} key=${c.id} c=${c} terms=${terms} params=${savedOnly ? new URLSearchParams("from=saved") : params} />`)}
          ${pages > 1 && html`
            <nav class="pager" aria-label="Pages">
              <button disabled=${page === 1} onClick=${() => { update({ page: String(page - 1) }); scrollTo(0, 0); }}>Previous</button>
              <span>Page ${page} of ${pages}</span>
              <button disabled=${page === pages} onClick=${() => { update({ page: String(page + 1) }); scrollTo(0, 0); }}>Next</button>
            </nav>`}
        </section>
      </div>
    </main>`;
}

// Job details slide over the results, so the list and scroll position stay put.
function Drawer({ id, params }) {
  const s = useStore();
  const ref = useRef(null);
  const c = s.clients.find(x => x.id === id);
  const back = params.get("from") === "saved" ? "#/shortlist" : link("/search", params);
  const close = () => { location.hash = back; };

  useEffect(() => {
    const onKey = e => { if (e.key === "Escape") close(); };
    addEventListener("keydown", onKey);
    document.body.classList.add("locked");
    ref.current?.focus();
    return () => { removeEventListener("keydown", onKey); document.body.classList.remove("locked"); };
  }, [id]);

  return html`
    <div class="overlay" onClick=${e => { if (e.target === e.currentTarget) close(); }}>
      <div class="drawer" role="dialog" aria-modal="true" aria-label="Job details" tabindex="-1" ref=${ref}>
        <div class="drawer-bar">
          <button class="iconbtn" aria-label="Back to results" onClick=${close}><${Icon} name="back" /></button>
          ${c && html`<a class="textlink" href=${c.source} target="_blank" rel="noopener">Open job in a new window <${Icon} name="external" /></a>`}
        </div>
        ${!c && html`<p class="empty">${s.source === "loading" ? "Loading job…" : "That job is not in your sheet."}</p>`}
        ${c && html`
          <div class="drawer-grid">
            <div>
              <section>
                <h1>${c.title}</h1>
                <small>Posted ${c.date || "date unknown"}</small>
                <p class="where"><${Icon} name="pin" /> ${c.country || "Worldwide"}</p>
              </section>
              <section><h3>Summary</h3><p>${c.requirements || "No summary in the sheet."}</p></section>
              <section class="facts">
                <div><strong>${c.budget.amount || "Not stated"}</strong><small>${c.budget.amount ? c.budget.type : "Budget"}</small></div>
                <div><strong>${c.buildTime || "Not stated"}</strong><small>Estimated build</small></div>
              </section>
              <section><h3>Skills and expertise</h3><${Tags} tags=${c.tags} /></section>
              <section><h3>Resources</h3><p>${c.resources || "None listed."}</p></section>
              <section><h3>My notes</h3><p>${c.notes || "None yet."}</p></section>
            </div>
            <aside>
              <a class="btn primary" href=${c.source} target="_blank" rel="noopener">Apply on site</a>
              <button class="btn outline" aria-pressed=${c.status === "Shortlisted"} onClick=${() => setStatus(c, c.status === "Shortlisted" ? "New" : "Shortlisted")}>
                <${Icon} name="heart" filled=${c.status === "Shortlisted"} /> ${c.status === "Shortlisted" ? "Saved" : "Save job"}
              </button>
              <label class="status-select">Status
                <select value=${c.status} onChange=${e => setStatus(c, e.target.value)}>
                  ${STATUSES.map(x => html`<option value=${x} selected=${c.status === x}>${x}</option>`)}
                </select>
              </label>
              <a class="textlink" href=${`#/flash/${c.id}`}>View as flash card</a>
            </aside>
          </div>`}
      </div>
    </div>`;
}

function FlashPage({ id }) {
  const s = useStore();
  const list = s.clients;
  const idx = list.findIndex(c => c.id === id);
  const c = list[idx];
  const [flipped, setFlipped] = useState(false);
  useEffect(() => setFlipped(false), [id]);

  const goTo = i => { if (list.length) go(`/flash/${list[(i + list.length) % list.length].id}`); };
  const randomNext = () => {
    if (list.length < 2) return;
    let i;
    do { i = Math.floor(Math.random() * list.length); } while (i === idx);
    goTo(i);
  };

  useEffect(() => {
    if (!c) return;
    const onKey = e => {
      if (e.target.matches && e.target.matches("input, select, textarea, button, a")) return;
      const k = e.key.toLowerCase();
      if (e.key === " ") { e.preventDefault(); setFlipped(f => !f); }
      else if (e.key === "ArrowRight") goTo(idx + 1);
      else if (e.key === "ArrowLeft") goTo(idx - 1);
      else if (k === "r") randomNext();
      else if (k === "s") setStatus(c, "Shortlisted");
      else if (k === "x") setStatus(c, "Skipped");
      else if (e.key === "Escape") go("/search");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [c && c.id, idx, list.length]);

  if (!c) return html`<main class="page"><p class="empty">${s.source === "loading" ? "Loading jobs…" : "That job is not in your sheet."}</p><${Banner} s=${s} /></main>`;

  return html`
    <main class="flash-page">
      <div class="list-head"><span>Job ${idx + 1} of ${list.length}</span><a class="textlink" href=${`#/client/${c.id}`}>Full details</a></div>
      <div class=${"flip" + (flipped ? " turned" : "")} onClick=${() => setFlipped(f => !f)} role="button" tabindex="0" aria-label="Flip card"
        onKeyDown=${e => { if (e.key === "Enter") setFlipped(f => !f); }}>
        <div class="face front">
          <div class="tile-head">
            <small>Posted ${c.date || "date unknown"}${c.status !== "New" ? html`<span class=${"badge st-" + c.status}>${c.status === "Shortlisted" ? "Saved" : c.status}</span>` : ""}</small>
            <${SaveButtons} c=${c} />
          </div>
          <h2>${c.title}</h2>
          <p class="meta">${metaLine(c)}</p>
          <${Tags} tags=${c.tags} />
          <p class="where"><${Icon} name="pin" /> ${c.country || "Worldwide"}</p>
          <p class="hint">Click or press Space to flip</p>
        </div>
        <div class="face back">
          <h3>Summary</h3><p>${c.requirements}</p>
          <h3>Resources</h3><p>${c.resources}</p>
          <h3>My notes</h3><p>${c.notes}</p>
          <p class="hint">Click or press Space to flip back</p>
        </div>
      </div>
      <div class="card-btns">
        <button class="btn outline" onClick=${() => goTo(idx - 1)}>Previous</button>
        <button class="btn primary" onClick=${randomNext}>Random client</button>
        <button class="btn outline" onClick=${() => goTo(idx + 1)}>Next</button>
      </div>
      <p class="muted center">Keys: R random, S save, X not interested, arrows move</p>
    </main>`;
}

function Settings() {
  const s = useStore();
  const [key, setKey] = useState("");
  const [theme, setTheme] = useState(getTheme());
  const status = {
    sheet: `Connected. ${s.clients.length} jobs loaded.`, sample: "Showing sample data.",
    nokey: "Not connected.", badkey: "Key rejected.", loading: "Connecting…"
  }[s.source];
  const save = async e => {
    e.preventDefault();
    if (!key.trim()) return;
    keyStore.set(key.trim()); setKey("");
    await loadClients();
    if (store.source === "sheet") { toast("Sheet connected"); go("/search"); }
  };
  return html`
    <main class="page">
      <h1>Settings</h1>
      <section class="card">
        <h3>Sheet key</h3>
        <p class="muted">${status} The key is stored only in this browser.</p>
        <form class="inline" onSubmit=${save}>
          <input type="password" value=${key} onInput=${e => setKey(e.target.value)} placeholder="Paste your API_KEY" aria-label="API key" autocomplete="off" />
          <button class="btn primary" type="submit">Save key</button>
        </form>
        <div class="row-btns">
          <button class="textlink" onClick=${() => loadClients().then(() => toast("Reloaded"))}>Reload jobs</button>
          <button class="textlink" onClick=${() => { keyStore.clear(); loadClients(); toast("Key removed"); }}>Forget key</button>
        </div>
        <${Banner} s=${s} />
      </section>
      <section class="card">
        <h3>Appearance</h3>
        <label class="status-select">Theme
          <select value=${theme} onChange=${e => { setTheme(e.target.value); applyTheme(e.target.value); }}>
            <option value="light" selected=${theme === "light"}>Light</option>
            <option value="dark" selected=${theme === "dark"}>Dark</option>
            <option value="system" selected=${theme === "system"}>Match device</option>
          </select>
        </label>
      </section>
    </main>`;
}

/* ================= APP SHELL ================= */
function App() {
  const s = useStore();
  const route = useRoute();
  let page;
  switch (route.name) {
    case "home": page = html`<${Home} />`; break;
    case "search":
    case "shortlist":
    case "client": {
      // One wrapper for all three, so opening a job does not rebuild the list behind it.
      const saved = route.name === "shortlist" || (route.name === "client" && route.params.get("from") === "saved");
      const params = route.name === "client" && saved ? new URLSearchParams() : route.params;
      page = html`
        <div>
          <${Results} params=${params} base=${saved ? "/shortlist" : "/search"} savedOnly=${saved} />
          ${route.name === "client" && html`<${Drawer} id=${route.id} params=${route.params} />`}
        </div>`;
      break;
    }
    case "flash": page = html`<${FlashPage} id=${route.id} />`; break;
    case "settings": page = html`<${Settings} />`; break;
    default: page = html`<main class="page"><h1>Page not found</h1><a class="textlink" href="#/">Go to home</a></main>`;
  }
  return html`
    <${Header} route=${route} />
    ${page}
    ${s.toast && html`<div class="toast" role="status">${s.toast}</div>`}`;
}

/* ================= BOOT ================= */
applyTheme(getTheme());
render(html`<${App} />`, document.getElementById("app"));
loadClients();
