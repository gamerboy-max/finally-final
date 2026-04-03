const EXAMPLES = [
  "What is the most valuable company in the world?",
  "How does the James Webb Space Telescope work?",
  "Best programming languages to learn in 2025",
  "Why is the sky blue?",
  "Explain quantum computing simply",
  "What is the difference between AI and machine learning?",
];

// ── State ─────────────────────────────────────────────────────────────────────
let recentSearches = [];
try { recentSearches = JSON.parse(localStorage.getItem("atlas_recents") || "[]"); } catch(e) {}
let currentMode = "normal";

// ── DOM ───────────────────────────────────────────────────────────────────────
const homeQuery       = document.getElementById("homeQuery");
const homeAskBtn      = document.getElementById("homeAskBtn");
const topQuery        = document.getElementById("topQuery");
const topAskBtn       = document.getElementById("topAskBtn");
const topWeatherQuery = document.getElementById("topWeatherQuery");
const topWeatherBtn   = document.getElementById("topWeatherBtn");
const queryDisplay    = document.getElementById("queryDisplay");
const answerSkeleton  = document.getElementById("answerSkeleton");
const answerBody      = document.getElementById("answerBody");
const answerMeta      = document.getElementById("answerMeta");
const metaMode        = document.getElementById("metaMode");
const metaConf        = document.getElementById("metaConf");
const sourcesList     = document.getElementById("sourcesList");
const sourcesStrip    = document.getElementById("sourcesStrip");
const homeExamples    = document.getElementById("homeExamples");
const weatherContent  = document.getElementById("weatherContent");
const weatherHome     = document.getElementById("weatherHome");
const sidebarRecents  = document.getElementById("sidebarRecents");
const translateInput  = document.getElementById("translateInput");
const translateOutput = document.getElementById("translateOutput");
const translateBtn    = document.getElementById("translateBtn");
const charCount       = document.getElementById("charCount");

// ── Boot ──────────────────────────────────────────────────────────────────────
renderExamples();
renderRecents();
[homeQuery, topQuery, topWeatherQuery].forEach(autoResize);

homeAskBtn.addEventListener("click",    () => submitQuery(homeQuery.value));
topAskBtn.addEventListener("click",     () => submitQuery(topQuery.value));
topWeatherBtn.addEventListener("click", () => submitWeather(topWeatherQuery.value));
translateBtn.addEventListener("click",  () => doTranslate());

[homeQuery, topQuery].forEach(el =>
  el.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitQuery(el.value); }
  })
);
topWeatherQuery.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitWeather(topWeatherQuery.value); }
});
translateInput.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); doTranslate(); }
});
translateInput.addEventListener("input", () => {
  const len = translateInput.value.length;
  charCount.textContent = `${len} / 2000`;
  if (len > 2000) translateInput.value = translateInput.value.slice(0, 2000);
});

document.getElementById("swapLangs").addEventListener("click", () => {
  const src = document.getElementById("sourceLang");
  const tgt = document.getElementById("targetLang");
  const srcVal = src.value === "auto" ? "en" : src.value;
  const tgtVal = tgt.value;
  // swap
  src.value = tgtVal;
  tgt.value = srcVal;
  // also swap text
  const outText = translateOutput.innerText;
  if (outText && outText !== "Translation will appear here...") {
    translateInput.value = outText;
    translateOutput.innerHTML = `<span class="muted-text">Translation will appear here...</span>`;
    charCount.textContent = `${translateInput.value.length} / 2000`;
  }
});

// ── Modes ─────────────────────────────────────────────────────────────────────
function setMode(mode) {
  currentMode = mode;
  ["fast","normal","thinking"].forEach(m => {
    document.getElementById("mode"+m)?.classList.toggle("active", m === mode);
  });
  try { localStorage.setItem("atlas_mode", mode); } catch(e) {}
}

// Restore saved mode
try {
  const saved = localStorage.getItem("atlas_mode");
  if (saved && ["fast","normal","thinking"].includes(saved)) setMode(saved);
} catch(e) {}

// ── Navigation ────────────────────────────────────────────────────────────────
function navigateTo(page) {
  const mapped = page === "search" ? "home" : page;
  ["home","results","weather","translate"].forEach(p => {
    const el = document.getElementById("page" + cap(p));
    if (el) { el.classList.toggle("hidden", p !== mapped); el.classList.toggle("active", p === mapped); }
  });
  document.getElementById("navSearch")?.classList.toggle("active", mapped === "home" || mapped === "results");
  document.getElementById("navWeather")?.classList.toggle("active", mapped === "weather");
  document.getElementById("navTranslate")?.classList.toggle("active", mapped === "translate");
  if (mapped === "home") {
    if (weatherContent) weatherContent.classList.add("hidden");
    if (weatherHome) weatherHome.classList.remove("hidden");
    homeQuery.value = "";
    setTimeout(() => homeQuery.focus(), 50);
  }
  closeSidebar();
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function toggleSidebar() {
  document.getElementById("sidebar").classList.toggle("open");
  document.getElementById("sidebarOverlay").classList.toggle("hidden");
}
function closeSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebarOverlay").classList.add("hidden");
}

// ── Search ────────────────────────────────────────────────────────────────────
async function submitQuery(raw) {
  const query = raw.trim();
  if (!query) return;
  addRecent(query, "search");
  navigateTo("results");
  queryDisplay.textContent = query;
  topQuery.value = "";
  setLoading();
  window.scrollTo(0, 0);
  try {
    renderAnswer(await fetchAnswer(query));
  } catch (err) {
    renderError(err.message);
  }
}

async function fetchAnswer(query) {
  const resp = await fetch("/api/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, mode: currentMode }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || "Request failed");
  return json;
}

// ── Weather ───────────────────────────────────────────────────────────────────
async function submitWeather(raw) {
  const city = raw.trim();
  if (!city) return;
  addRecent(city, "weather");
  navigateTo("weather");
  topWeatherQuery.value = "";
  weatherHome.classList.add("hidden");
  weatherContent.classList.remove("hidden");
  weatherContent.innerHTML = `<div class="weather-loading"><div class="weather-spinner">🌍</div><p>Fetching weather for <strong>${escHtml(city)}</strong>...</p></div>`;
  window.scrollTo(0, 0);
  try {
    renderWeather(await fetchWeather(city));
  } catch (err) {
    weatherContent.innerHTML = `<div class="weather-error">⚠ ${escHtml(err.message)}</div>`;
  }
}

async function fetchWeather(city) {
  const resp = await fetch(`/api/weather?city=${encodeURIComponent(city)}`);
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || "Could not fetch weather");
  return json;
}

function renderWeather(d) {
  weatherContent.innerHTML = `
    <div class="weather-card ${getWeatherBg(d.icon)}">
      <div class="weather-city">${escHtml(d.city)}</div>
      <div class="weather-main">
        <span class="weather-icon-big">${d.icon}</span>
        <span class="weather-temp">${d.temp}${d.unit}</span>
      </div>
      <div class="weather-desc">${escHtml(d.desc)}</div>
      <div class="weather-details">
        <div class="weather-detail-item"><span class="detail-label">Feels like</span><span class="detail-val">${d.feels_like}°</span></div>
        <div class="weather-detail-item"><span class="detail-label">Humidity</span><span class="detail-val">${d.humidity}%</span></div>
        <div class="weather-detail-item"><span class="detail-label">Wind</span><span class="detail-val">${d.wind} km/h</span></div>
        <div class="weather-detail-item"><span class="detail-label">UV Index</span><span class="detail-val">${d.uv}</span></div>
        <div class="weather-detail-item"><span class="detail-label">Visibility</span><span class="detail-val">${d.visibility} km</span></div>
        <div class="weather-detail-item"><span class="detail-label">Rain</span><span class="detail-val">${d.precip} mm</span></div>
      </div>
    </div>
    <div class="forecast-heading">7-Day Forecast</div>
    <div class="forecast-grid">
      ${d.forecast.map((f,i) => `
        <div class="forecast-card">
          <div class="forecast-day">${i===0?"Today":escHtml(f.day)}</div>
          <div class="forecast-icon">${f.icon}</div>
          <div class="forecast-desc">${escHtml(f.desc)}</div>
          <div class="forecast-temps"><span class="temp-high">${f.high}°</span><span class="temp-sep">/</span><span class="temp-low">${f.low}°</span></div>
          ${f.precip>0?`<div class="forecast-precip">💧 ${f.precip}mm</div>`:""}
          <div class="forecast-wind">💨 ${f.wind} km/h</div>
          ${f.sunrise?`<div class="forecast-sun">🌅 ${f.sunrise}</div>`:""}
        </div>`).join("")}
    </div>`;
}

function getWeatherBg(icon) {
  if (icon==="☀️") return "bg-sunny";
  if (["🌤️","⛅"].includes(icon)) return "bg-partly";
  if (["☁️","🌫️"].includes(icon)) return "bg-cloudy";
  if (["🌧️","🌦️"].includes(icon)) return "bg-rainy";
  if (icon==="❄️") return "bg-snowy";
  if (icon==="⛈️") return "bg-stormy";
  return "bg-partly";
}

// ── Translate ─────────────────────────────────────────────────────────────────
async function doTranslate() {
  const text = translateInput.value.trim();
  if (!text) return;
  const source = document.getElementById("sourceLang").value;
  const target = document.getElementById("targetLang").value;
  addRecent(text.slice(0,40) + (text.length > 40 ? "…" : ""), "translate");
  translateOutput.innerHTML = `<span class="translate-loading">Translating...</span>`;
  document.getElementById("translateBtnText").textContent = "⏳ Translating...";
  translateBtn.disabled = true;
  try {
    const resp = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, source, target }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(json.error || "Translation failed");
    translateOutput.innerHTML = `<span class="translate-result">${escHtml(json.translated)}</span>`;
  } catch (err) {
    translateOutput.innerHTML = `<span style="color:var(--warn)">⚠ ${escHtml(err.message)}</span>`;
  } finally {
    document.getElementById("translateBtnText").textContent = "🌐 Translate";
    translateBtn.disabled = false;
  }
}

function quickTranslate(text) {
  navigateTo("translate");
  translateInput.value = text;
  charCount.textContent = `${text.length} / 2000`;
  doTranslate();
}

function clearTranslate() {
  translateInput.value = "";
  translateOutput.innerHTML = `<span class="muted-text">Translation will appear here...</span>`;
  charCount.textContent = "0 / 2000";
  translateInput.focus();
}

function copyTranslation() {
  const text = translateOutput.querySelector(".translate-result")?.textContent;
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById("copyBtn");
    btn.textContent = "✅ Copied!";
    setTimeout(() => btn.textContent = "📋 Copy", 2000);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────
function setLoading() {
  answerSkeleton.classList.remove("hidden");
  answerBody.classList.add("hidden");
  answerBody.innerHTML = "";
  answerMeta.classList.add("hidden");
  sourcesList.innerHTML = `<div class="source-skeleton">${"<div class='skel-block'></div>".repeat(4)}</div>`;
  sourcesStrip.innerHTML = "";
}

// ── Render answer ─────────────────────────────────────────────────────────────
function renderAnswer(data) {
  const sources = data.sources || [];
  renderSources(sources);
  answerSkeleton.classList.add("hidden");
  answerBody.innerHTML = buildAnswerHtml(data.answer || "No answer returned.", sources);
  answerBody.classList.remove("hidden");
  if (data.mode || data.confidence_label) {
    metaMode.textContent = data.mode || "";
    metaConf.textContent = data.confidence_label || "";
    answerMeta.classList.remove("hidden");
  }
}

function renderSources(sources) {
  if (!sources.length) {
    sourcesList.innerHTML = `<p class="muted-text" style="font-size:0.82rem">No sources found.</p>`;
    return;
  }
  sourcesList.innerHTML = sources.map((s,i) => `
    <a class="source-card" href="${escHtml(s.url||"#")}" target="_blank" rel="noopener">
      <div class="source-card-top">
        <span class="source-num">${i+1}</span>
        <img class="source-favicon-sm" src="https://www.google.com/s2/favicons?domain=${escHtml(getDomain(s.url))}&sz=32" alt="" loading="lazy" onerror="this.style.display='none'">
        <span class="source-domain">${escHtml(getDomain(s.url))}</span>
      </div>
      <div class="source-title">${escHtml(s.title||s.source||"Source")}</div>
      ${s.snippet?`<div class="source-snippet">${escHtml(s.snippet.slice(0,100))}…</div>`:""}
    </a>`).join("");
  sourcesStrip.innerHTML = sources.map((s,i) => `
    <a class="source-chip" href="${escHtml(s.url||"#")}" target="_blank" rel="noopener">
      <img class="source-favicon" src="https://www.google.com/s2/favicons?domain=${escHtml(getDomain(s.url))}&sz=32" alt="" loading="lazy" onerror="this.style.display='none'">
      ${escHtml(getDomain(s.url)||`Source ${i+1}`)}
    </a>`).join("");
}

function renderError(msg) {
  answerSkeleton.classList.add("hidden");
  answerBody.innerHTML = `<p style="color:var(--warn)">⚠ ${escHtml(msg)}</p>
    <p style="margin-top:10px;color:var(--muted);font-size:0.9rem">Make sure the server is running and your <code>GROQ_API_KEY</code> is set.</p>`;
  answerBody.classList.remove("hidden");
  sourcesList.innerHTML = "";
}

// ── Answer HTML builder ───────────────────────────────────────────────────────
function buildAnswerHtml(text, sources) {
  if (!sources.length && text.includes("**")) {
    const match = text.match(/\*\*(.+?)\*\*/);
    const big = match ? match[1] : text;
    const sub = text.replace(/\*\*.*?\*\*/, "").replace(/=/g,"").trim();
    return `<div class="local-result"><div class="big-answer">${escHtml(big)}</div><div class="sub">${escHtml(sub)}</div></div>`;
  }
  return text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean).map(block => {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length===1 && lines[0].startsWith("## "))
      return `<h2 class="answer-h2">${formatInline(lines[0].slice(3),sources)}</h2>`;
    if (lines.length===1 && lines[0].startsWith("### "))
      return `<h3 class="answer-h3">${formatInline(lines[0].slice(4),sources)}</h3>`;
    if (lines.every(l => /^[-*•]\s/.test(l)))
      return `<ul>${lines.map(l=>`<li>${formatInline(l.replace(/^[-*•]\s+/,""),sources)}</li>`).join("")}</ul>`;
    if (lines.every(l => /^\d+\.\s/.test(l)))
      return `<ol>${lines.map(l=>`<li>${formatInline(l.replace(/^\d+\.\s+/,""),sources)}</li>`).join("")}</ol>`;
    return `<p>${lines.map(l => {
      if (l.startsWith("## ")) return `<strong>${formatInline(l.slice(3),sources)}</strong>`;
      if (l.startsWith("### ")) return `<em>${formatInline(l.slice(4),sources)}</em>`;
      return formatInline(l,sources);
    }).join("<br>")}</p>`;
  }).join("\n");
}

function formatInline(text, sources) {
  text = text.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>");
  text = text.replace(/\*(.+?)\*/g,"<em>$1</em>");
  text = text.replace(/`(.+?)`/g,"<code>$1</code>");
  text = text.replace(/\[(\d+)\]/g,(_,n) => {
    const src = sources[parseInt(n)-1];
    const url = src ? escHtml(src.url||"#") : "#";
    return `<a class="citation" href="${url}" target="_blank" rel="noopener" title="${src?escHtml(src.title||""):""}">${n}</a>`;
  });
  return text;
}

// ── Examples ──────────────────────────────────────────────────────────────────
function renderExamples() {
  EXAMPLES.forEach(ex => {
    const btn = document.createElement("button");
    btn.className = "example-chip";
    btn.textContent = ex;
    btn.onclick = () => { homeQuery.value = ex; submitQuery(ex); };
    homeExamples.appendChild(btn);
  });
}

// ── Recent searches ───────────────────────────────────────────────────────────
function addRecent(query, type) {
  recentSearches = recentSearches.filter(r => r.query !== query);
  recentSearches.unshift({ query, type });
  if (recentSearches.length > 12) recentSearches.pop();
  try { localStorage.setItem("atlas_recents", JSON.stringify(recentSearches)); } catch(e) {}
  renderRecents();
}

function renderRecents() {
  if (!recentSearches.length) {
    sidebarRecents.innerHTML = `<p class="sidebar-empty">No recent searches yet.</p>`;
    return;
  }
  const icons = { search:"🔍", weather:"🌤️", translate:"🌐" };
  sidebarRecents.innerHTML = recentSearches.map(r => {
    const fn = r.type==="weather" ? "submitWeather" : r.type==="translate" ? "quickTranslate" : "submitQuery";
    return `<button class="sidebar-recent-item" onclick="${fn}(${JSON.stringify(r.query)})">
      <span class="recent-icon">${icons[r.type]||"🔍"}</span>
      <span class="recent-label">${escHtml(r.query)}</span>
    </button>`;
  }).join("");
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function autoResize(el) {
  if (!el) return;
  el.addEventListener("input", () => { el.style.height="auto"; el.style.height=el.scrollHeight+"px"; });
}
function getDomain(url) {
  if (!url) return "";
  try { return new URL(url).hostname.replace("www.",""); } catch { return url; }
}
function escHtml(str) {
  return String(str||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
