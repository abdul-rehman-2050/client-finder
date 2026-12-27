import { h, render } from "preact";
import { useState, useEffect, useMemo } from "preact/hooks";
import htm from "htm";
import { SAMPLE } from "./data.js";

const html = htm.bind(h);

const CONFIG = {
  SHEET_API_URL: "https://script.google.com/macros/s/AKfycbxpdI8a6Wi0URq2EllRkAeBx_D6kpjEwhR-F2ULL_imnA5z5N3pP23kKjm1cIy728b9/exec"
};
const STATUSES = ["New", "Shortlisted", "Bidding", "Skipped"];

/* ================= STORE (tiny shared state) ================= */
const store = {
  clients: [],
  source: "loading",   // loading | sheet | sample | nokey | badkey
  error: "",
  toast: "",
  listeners: new Set()
};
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
function toast(msg) {
  store.toast = msg;
  emit();
  setTimeout(() => { store.toast = ""; emit(); }, 2600);
}

/* ================= KEY + THEME (localStorage, wrapped in try/catch) ================= */
const keyStore = {
  get() { try { return localStorage.getItem("cf_key") || ""; } catch (e) { return ""; } },
  set(k) { try { localStorage.setItem("cf_key", k); } catch (e) {} },
  clear() { try { localStorage.removeItem("cf_key"); } catch (e) {} }
};
function getTheme() { try { return localStorage.getItem("cf_theme") || "system"; } catch (e) { return "system"; } }
function applyTheme(t) {
  try { localStorage.setItem("cf_theme", t); } catch (e) {}
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

/* ================= DATA ================= */
function withIds(rows) {
  return rows.map((c, i) => ({ ...c, id: String(c.row ?? i + 1), status: c.status || "New" }));
}

async function loadClients() {
  const key = keyStore.get();
  if (!key) {
    store.source = "nokey"; store.clients = []; emit(); return;
  }
  store.source = "loading"; emit();
  try {
    const res = await fetch(`${CONFIG.SHEET_API_URL}?action=list&key=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (!data.ok) {
      if (/key/i.test(data.error || "")) {
        keyStore.clear();
        store.source = "badkey"; store.clients = []; store.error = data.error;
      } else {
        store.source = "sample"; store.error = data.error; store.clients = withIds(SAMPLE);
      }
    } else {
      store.source = "sheet"; store.error = ""; store.clients = withIds(data.rows);
    }
  } catch (err) {
    store.source = "sample"; store.error = String(err.message || err); store.clients = withIds(SAMPLE);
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
  if (store.source !== "sheet") {
    toast(`${status} (not saved: offline sample)`);
    return;
  }
  try {
    const url = `${CONFIG.SHEET_API_URL}?action=update&key=${encodeURIComponent(keyStore.get())}` +
      `&title=${encodeURIComponent(client.title)}&status=${encodeURIComponent(status)}`;
    const data = await (await fetch(url)).json();
    if (!data.ok) throw new Error(data.error || "Update failed");
    toast(`Saved to sheet: ${status}`);
  } catch (err) {
    patchClient(client.id, { status: old });
    toast(`Could not save: ${err.message}`);
  }
}

/* ================= ROUTER (hash based, works on GitHub Pages) ================= */
function parseRoute() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  return {
    name: parts[0] || "home",
    id: parts[1] ? decodeURIComponent(parts[1]) : null,
    params: new URLSearchParams(qs)
  };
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

/* ================= HELPERS ================= */
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function Hl({ text, terms }) {
  const t = String(text ?? "");
  if (!terms || !terms.length) return t;
  const re = new RegExp("(" + terms.map(escRe).join("|") + ")", "gi");
  return t.split(re).map((p, i) => (i % 2 ? html`<mark>${p}</mark>` : p));
}
function filterClients(clients, q, f) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  let out = clients.filter(c => {
    if (f.status && c.status !== f.status) return false;
    if (f.country && c.country !== f.country) return false;
    if (!terms.length) return true;
    const hay = [c.title, c.country, c.requirements, c.skills, c.resources, c.notes, c.status].join(" ").toLowerCase();
    return terms.every(t => hay.includes(t));
  });
  if (f.sort === "title") out = [...out].sort((a, b) => a.title.localeCompare(b.title));
  if (f.sort === "status") out = [...out].sort((a, b) => a.status.localeCompare(b.status));
  return out;
}
function statusClass(s) { return "st-" + String(s || "New").replace(/\s+/g, ""); }
function sourceLabel(s) {
  switch (s.source) {
    case "sheet": return `${s.clients.length} clients · live from Google Sheet`;
    case "sample": return `${s.clients.length} clients · offline sample`;
    case "nokey": return "Not connected";
    case "badkey": return "Key rejected";
    default: return "Loading…";
  }
}
function bannerFor(s) {
  if (s.source === "nokey") return html`<div class="banner">No key yet. <a href="#/settings">Enter your key in Settings</a> to load the sheet.</div>`;
  if (s.source === "badkey") return html`<div class="banner">The key was rejected. <a href="#/settings">Check it in Settings</a>.</div>`;
  if (s.source === "sample") return html`<div class="banner">Offline sample (${s.error || "sheet unreachable"}). Changes are not saved.</div>`;
  return null;
}

/* ================= SHARED UI ================= */
function Header({ query, showSearch }) {
  const [q, setQ] = useState(query || "");
  useEffect(() => setQ(query || ""), [query]);
  return html`
    <header class="top">
      <a class="mini-logo" href="#/">Client Finder</a>
      ${showSearch && html`
        <form class="mini-search" onSubmit=${e => { e.preventDefault(); go(`/search?q=${encodeURIComponent(q.trim())}`); }}>
          <input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search clients" aria-label="Search clients" />
        </form>`}
      <nav>
        <a href="#/shortlist">Shortlist</a>
        <a href="#/settings">Settings</a>
      </nav>
    </header>`;
}

function StatusButtons({ client }) {
  return html`
    <div class="status-btns" role="group" aria-label="Set status">
      ${STATUSES.map(s => html`
        <button class=${"btn" + (client.status === s ? " primary" : "")} onClick=${() => setStatus(client, s)}>${s}</button>`)}
    </div>`;
}

function Empty({ children }) { return html`<p class="empty">${children}</p>`; }

/* ================= PAGES ================= */
function Home() {
  const s = useStore();
  const [q, setQ] = useState("");
  const random = () => {
    if (!s.clients.length) return;
    const pick = s.clients[Math.floor(Math.random() * s.clients.length)];
    go(`/flash/${pick.id}`);
  };
  return html`
    <main class="home">
      <p class="label">Freelance leads · ${s.clients.length} in the pile</p>
      <h1>Find the next <em>client.</em></h1>
      <form class="big-search" onSubmit=${e => { e.preventDefault(); go(`/search?q=${encodeURIComponent(q.trim())}`); }}>
        <input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search title, skills, country…" aria-label="Search clients" autofocus />
        <div class="btns">
          <button class="btn" type="submit">Search</button>
          <button class="btn primary" type="button" onClick=${random} disabled=${!s.clients.length}>Random client</button>
        </div>
      </form>
      <p class="muted">${sourceLabel(s)}</p>
      ${bannerFor(s)}
    </main>`;
}

function Results({ params }) {
  const s = useStore();
  const q = params.get("q") || "";
  const f = { status: params.get("status") || "", country: params.get("country") || "", sort: params.get("sort") || "" };
  const results = useMemo(() => filterClients(s.clients, q, f), [s.clients, q, f.status, f.country, f.sort]);
  const countries = useMemo(() => [...new Set(s.clients.map(c => c.country).filter(Boolean))].sort(), [s.clients]);
  const setParam = (k, v) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    go(`/search?${p.toString()}`);
  };
  const terms = q.split(/\s+/).filter(Boolean);
  return html`
    <main class="results-page">
      <aside class="filters">
        <label>Status
          <select value=${f.status} onChange=${e => setParam("status", e.target.value)}>
            <option value="">All</option>
            ${STATUSES.map(x => html`<option value=${x} selected=${f.status === x}>${x}</option>`)}
          </select>
        </label>
        <label>Country
          <select value=${f.country} onChange=${e => setParam("country", e.target.value)}>
            <option value="">All</option>
            ${countries.map(x => html`<option value=${x} selected=${f.country === x}>${x}</option>`)}
          </select>
        </label>
        <label>Sort
          <select value=${f.sort} onChange=${e => setParam("sort", e.target.value)}>
            <option value="">Sheet order</option>
            <option value="title" selected=${f.sort === "title"}>Title A–Z</option>
            <option value="status" selected=${f.sort === "status"}>Status</option>
          </select>
        </label>
      </aside>
      <section class="results">
        <div class="count-line"><strong>${results.length}</strong><span class="label">of ${s.clients.length} clients${q ? ` · “${q}”` : ""}</span></div>
        ${bannerFor(s)}
        ${results.length === 0 && html`<${Empty}>No clients match. Clear a filter or try fewer words.<//>`}
        ${results.length > 0 && html`<div class="ledger-head label"><span>Posted</span><span>Country</span><span>Job</span><span>Status</span></div>`}
        <ul class="ledger">
          ${results.map(c => html`
            <li key=${c.id}>
              <a class="row" href=${`#/client/${c.id}`}>
                <span class="date">${c.date || "—"}</span>
                <span class="place">${c.country || "Unknown"}</span>
                <span class="title"><${Hl} text=${c.title} terms=${terms} /><span class="skills"><${Hl} text=${(c.skills || "").slice(0, 200)} terms=${terms} /></span></span>
                <span class=${"chip state " + statusClass(c.status)}>${c.status}</span>
              </a>
            </li>`)}
        </ul>
      </section>
    </main>`;
}

function ClientPage({ id }) {
  const s = useStore();
  const c = s.clients.find(x => x.id === id);
  if (!c) return s.clients.length ? html`<${NotFound} />` : html`<main class="page"><p class="muted">Loading…</p></main>`;
  return html`
    <main class="page">
      <a class="back" href="#/search">← Back to results</a>
      <article class="dossier">
        <div class="head">
          <span class="chip">${c.country || "Unknown country"}</span>
          <span class=${"chip state " + statusClass(c.status)}>${c.status}</span>
          <span class="chip">${c.date || "—"}</span>
        </div>
        <h1>${c.title}</h1>
        <div class="actions">
          <${StatusButtons} client=${c} />
          <a class="btn quiet" href=${c.source} target="_blank" rel="noopener">Open job ↗</a>
          <a class="btn quiet" href=${`#/flash/${c.id}`}>Flash card</a>
        </div>
        <dl>
          <div class="field"><dt>Skills</dt><dd>${c.skills || "—"}</dd></div>
          <div class="field"><dt>Requirements</dt><dd>${c.requirements || "—"}</dd></div>
          <div class="field"><dt>Resources</dt><dd>${c.resources || "—"}</dd></div>
          <div class="field"><dt>Notes</dt><dd>${c.notes || "—"}</dd></div>
        </dl>
      </article>
    </main>`;
}

function FlashPage({ id, params }) {
  const s = useStore();
  const status = params.get("status") || "";
  const list = useMemo(() => s.clients.filter(c => !status || c.status === status), [s.clients, status]);
  const idx = list.findIndex(c => c.id === id);
  const c = list[idx];
  const [flipped, setFlipped] = useState(false);
  useEffect(() => setFlipped(false), [id]);

  const goTo = (i) => {
    if (!list.length) return;
    const n = ((i % list.length) + list.length) % list.length;
    go(`/flash/${list[n].id}${status ? `?status=${status}` : ""}`);
  };
  const randomNext = () => {
    if (list.length < 2) return;
    let i;
    do { i = Math.floor(Math.random() * list.length); } while (i === idx);
    goTo(i);
  };

  useEffect(() => {
    if (!c) return;
    const onKey = e => {
      if (e.target.matches && e.target.matches("input, select, textarea")) return;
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

  if (!c) return s.clients.length ? html`<${NotFound} />` : html`<main class="page"><p class="muted">Loading…</p></main>`;

  return html`
    <main class="flash-page">
      <div class="flash-top"><span class="counter">${idx + 1}<span class="of"> / ${list.length}</span></span><span class="label">${status || "All leads"}</span></div>
      <div class=${"flip" + (flipped ? " turned" : "")} onClick=${() => setFlipped(f => !f)} role="button" tabindex="0" aria-label="Flip card">
        <div class="face front">${c.status !== "New" && html`<span class=${"stamp s-" + c.status}>${c.status}</span>`}
          <div class="meta">
            <span class="chip">${c.country || "Unknown country"}</span>
            <span class=${"chip " + statusClass(c.status)}>${c.status}</span>
          </div>
          <h2>${c.title}</h2>
          <h4>Skills</h4><p>${c.skills || "—"}</p>
          <h4>Posted</h4><p>${c.date || "—"}</p>
          <div class="hint">Click or press Space to flip</div>
        </div>
        <div class="face back">
          <h2>Details</h2>
          <h4>Requirements</h4><p>${c.requirements || "—"}</p>
          <h4>Resources and build time</h4><p>${c.resources || "—"}</p>
          <h4>Notes</h4><p>${c.notes || "—"}</p>
          <div class="hint">Click or press Space to flip back</div>
        </div>
      </div>
      <div class="card-actions">
        <button class="btn" onClick=${() => goTo(idx - 1)}>← Previous</button>
        <button class="btn primary" onClick=${randomNext}>Random (R)</button>
        <button class="btn" onClick=${() => goTo(idx + 1)}>Next →</button>
        <button class="btn" onClick=${() => setStatus(c, "Shortlisted")}>Shortlist (S)</button>
        <button class="btn" onClick=${() => setStatus(c, "Skipped")}>Skip (X)</button>
        <a class="btn ghost" href=${`#/client/${c.id}`}>Full details</a>
      </div>
    </main>`;
}

function Shortlist() {
  const s = useStore();
  const list = s.clients.filter(c => c.status === "Shortlisted");
  return html`
    <main class="page">
      <h1>Shortlist</h1>
      ${bannerFor(s)}
      ${list.length === 0 && html`<${Empty}>Nothing shortlisted yet. Open a client and press Shortlist.<//>`}
      ${list.map(c => html`
        <a class="result" href=${`#/client/${c.id}`} key=${c.id}>
          <h3>${c.title}</h3>
          <p>${c.country || ""}</p>
        </a>`)}
    </main>`;
}

function Settings() {
  const s = useStore();
  const [key, setKey] = useState("");
  const [theme, setTheme] = useState(getTheme());
  const save = e => {
    e.preventDefault();
    if (!key.trim()) return;
    keyStore.set(key.trim());
    setKey("");
    toast("Key saved in this browser");
    loadClients().then(() => go("/"));
  };
  return html`
    <main class="page">
      <h1>Settings</h1>
      <section class="block">
        <h2>Sheet key</h2>
        <p class="muted">Stored only in this browser. The sheet data stays private. Status: ${sourceLabel(s)}.</p>
        <form class="inline" onSubmit=${save}>
          <input type="password" value=${key} onInput=${e => setKey(e.target.value)} placeholder="Paste your API_KEY" aria-label="API key" autocomplete="off" />
          <button class="btn primary" type="submit">Save key</button>
        </form>
        <div class="actions">
          <button class="btn" onClick=${() => { keyStore.clear(); loadClients(); toast("Key removed from this browser"); }}>Forget key</button>
          <button class="btn" onClick=${() => { loadClients(); toast("Reloading from sheet"); }}>Reload data</button>
        </div>
        ${bannerFor(s)}
      </section>
      <section class="block">
        <h2>Appearance</h2>
        <label>Theme
          <select value=${theme} onChange=${e => { setTheme(e.target.value); applyTheme(e.target.value); }}>
            <option value="system">Match device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>
    </main>`;
}

function NotFound() {
  return html`
    <main class="page">
      <h1>Page not found</h1>
      <p><a href="#/">Go home</a></p>
    </main>`;
}

/* ================= APP SHELL ================= */
function App() {
  const s = useStore();
  const route = useRoute();
  const q = route.params.get("q") || "";
  let page;
  switch (route.name) {
    case "home": page = html`<${Home} />`; break;
    case "search": page = html`<${Results} params=${route.params} />`; break;
    case "client": page = html`<${ClientPage} id=${route.id} />`; break;
    case "flash": page = html`<${FlashPage} id=${route.id} params=${route.params} />`; break;
    case "shortlist": page = html`<${Shortlist} />`; break;
    case "settings": page = html`<${Settings} />`; break;
    default: page = html`<${NotFound} />`;
  }
  return html`
    <${Header} query=${q} showSearch=${route.name !== "home"} />
    ${page}
    ${s.toast && html`<div class="toast" role="status">${s.toast}</div>`}`;
}

/* ================= BOOT ================= */
applyTheme(getTheme());
render(html`<${App} />`, document.getElementById("app"));
loadClients();
