import json
import os
import time
import datetime
from urllib import error, parse, request

from flask import Flask, jsonify, request as freq, send_from_directory

app = Flask(__name__, static_folder=".", static_url_path="")

GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "").strip()
GROQ_MODEL   = os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile").strip()
GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_HEADERS = {"User-Agent": "AtlasAnswerEngine/2.0"}

# ── Mode configs ──────────────────────────────────────────────────────────────
MODES = {
    "fast": {
        "max_tokens": 512,
        "temperature": 0.2,
        "max_sources": 5,
        "label": "⚡ Fast",
        "system": """You are Atlas in Fast mode. Give a SHORT, direct answer in 2-4 sentences max.
No headings, no bullet points unless essential. Just the key facts. Cite sources as [1],[2] etc."""
    },
    "normal": {
        "max_tokens": 1536,
        "temperature": 0.4,
        "max_sources": 8,
        "label": "● Normal",
        "system": """You are Atlas, an intelligent search engine. Answer clearly using web search results.
- Start with a 1-2 sentence direct answer
- Use ## headings to break into sections
- Use **bold** for key terms and numbers
- Use bullet points where appropriate
- Cite sources inline as [1],[2],[3]
- End with a ## Key Takeaways section with 3-5 bullets
- Aim for 300-500 words
- Never use preamble like "Great question!" or "Sure!""""
    },
    "thinking": {
        "max_tokens": 3000,
        "temperature": 0.5,
        "max_sources": 10,
        "label": "🧠 Thinking",
        "system": """You are Atlas in deep Thinking mode. Give a thorough, expert-level answer.
- Start with a clear direct answer
- Use ## headings for each major section
- Use ### subheadings for detail
- Use **bold** for key terms, *italic* for nuance
- Include real-world examples, comparisons, context
- Cite sources as [1],[2],[3] throughout
- Include a ## Analysis section with deeper insight
- Include a ## Key Takeaways section
- Include a ## Further Reading note pointing to key sources
- Aim for 600-900 words — comprehensive but not padded
- Think through all angles of the question thoroughly"""
    },
}


# ── Routes ────────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory(".", "index.html")


@app.route("/api/answer", methods=["POST"])
def answer():
    body  = freq.get_json(silent=True) or {}
    query = str(body.get("query", "")).strip()
    mode  = str(body.get("mode", "normal")).strip().lower()
    if mode not in MODES:
        mode = "normal"
    if not query:
        return jsonify({"error": "Query required"}), 400
    try:
        return jsonify(answer_query(query, mode))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/weather", methods=["GET"])
def weather():
    city = freq.args.get("city", "").strip()
    if not city:
        return jsonify({"error": "City required"}), 400
    try:
        return jsonify(get_weather(city))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/translate", methods=["POST"])
def translate():
    body   = freq.get_json(silent=True) or {}
    text   = str(body.get("text", "")).strip()
    target = str(body.get("target", "es")).strip()
    source = str(body.get("source", "auto")).strip()
    if not text:
        return jsonify({"error": "Text required"}), 400
    try:
        return jsonify(do_translate(text, source, target))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


# ── Translation ───────────────────────────────────────────────────────────────

def do_translate(text, source, target):
    langpair = f"{source}|{target}" if source != "auto" else f"en|{target}"
    # Detect source lang if auto
    if source == "auto":
        detect_url = "https://api.mymemory.translated.net/get?" + parse.urlencode({
            "q": text[:200], "langpair": "en|es"
        })
        d = http_get_json(detect_url)
        detected = d.get("responseData", {}).get("detectedLanguage", "en")
        if detected and detected != target:
            langpair = f"{detected}|{target}"

    url = "https://api.mymemory.translated.net/get?" + parse.urlencode({
        "q": text, "langpair": langpair
    })
    data = http_get_json(url)
    if not data or data.get("responseStatus") not in (200, "200"):
        raise RuntimeError("Translation failed. Try again.")
    translated = data.get("responseData", {}).get("translatedText", "")
    if not translated:
        raise RuntimeError("No translation returned.")
    return {"translated": translated, "langpair": langpair}


# ── Web search ────────────────────────────────────────────────────────────────

def search_web(query, max_results=10):
    results = []
    ddg = search_duckduckgo_instant(query)
    if ddg:
        results.append(ddg)
    for r in search_duckduckgo_html(query, max_results):
        if not any(x.get("url") == r.get("url") for x in results):
            results.append(r)
    wiki = search_wikipedia_summary(query)
    if wiki and not any(r.get("url") == wiki.get("url") for r in results):
        results.insert(1, wiki)
    return results[:max_results]


def search_duckduckgo_instant(query):
    url = "https://api.duckduckgo.com/?" + parse.urlencode({
        "q": query, "format": "json", "no_html": 1,
        "skip_disambig": 1, "no_redirect": 1,
    })
    p = http_get_json(url)
    ans = str(p.get("AbstractText") or p.get("Answer") or "").strip()
    if ans:
        return {"title": str(p.get("Heading") or query), "snippet": ans,
                "url": str(p.get("AbstractURL") or ""), "source": "DuckDuckGo"}
    for item in p.get("RelatedTopics", []):
        if isinstance(item, dict) and item.get("Text"):
            return {"title": item["Text"][:80], "snippet": item["Text"],
                    "url": item.get("FirstURL",""), "source": "DuckDuckGo"}
    return None


def search_duckduckgo_html(query, max_results=8):
    import re
    results = []
    url = "https://html.duckduckgo.com/html/?" + parse.urlencode({"q": query})
    req = request.Request(url, headers={**DEFAULT_HEADERS, "Accept": "text/html"}, method="GET")
    try:
        with request.urlopen(req, timeout=12) as resp:
            html = resp.read().decode("utf-8", errors="replace")
    except Exception:
        return results
    for href, th, sh in re.findall(
        r'<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>(.+?)</a>.*?'
        r'<a[^>]+class="result__snippet"[^>]*>(.+?)</a>', html, re.DOTALL)[:max_results]:
        if "uddg=" in href:
            try: href = parse.unquote(href.split("uddg=")[1].split("&")[0])
            except: pass
        title   = re.sub(r"<[^>]+>","",th).strip()
        snippet = re.sub(r"<[^>]+>","",sh).strip()
        if title and snippet and href.startswith("http"):
            results.append({"title":title,"snippet":snippet,"url":href,"source":extract_domain(href)})
    return results


def search_wikipedia_summary(query):
    p = http_get_json("https://en.wikipedia.org/w/api.php?" + parse.urlencode({
        "action":"query","list":"search","srsearch":query,"format":"json","srlimit":1}))
    hits = p.get("query",{}).get("search",[])
    if not hits: return None
    title = hits[0].get("title","").strip()
    if not title: return None
    s = http_get_json(f"https://en.wikipedia.org/api/rest_v1/page/summary/{parse.quote(title)}")
    extract = str(s.get("extract","")).strip()
    link    = s.get("content_urls",{}).get("desktop",{}).get("page","")
    return {"title":title,"snippet":extract[:600],"url":link,"source":"Wikipedia"} if extract else None


def extract_domain(url):
    try: return parse.urlparse(url).netloc.replace("www.","")
    except: return "web"


# ── AI answer ─────────────────────────────────────────────────────────────────

def build_search_context(query, results):
    lines = [f'Web search results for: "{query}"\n']
    for i, r in enumerate(results, 1):
        lines += [f"[{i}] Title: {r['title']}", f"    URL: {r['url']}",
                  f"    Content: {r['snippet'][:500]}", ""]
    return "\n".join(lines)


def generate_groq_answer(query, context, mode_cfg):
    if not GROQ_API_KEY:
        raise RuntimeError("No GROQ_API_KEY set.")
    body = {
        "model": GROQ_MODEL,
        "max_tokens": mode_cfg["max_tokens"],
        "temperature": mode_cfg["temperature"],
        "messages": [
            {"role": "system", "content": mode_cfg["system"]},
            {"role": "user",   "content": f"{context}\n\nUser question: {query}" if context else query},
        ],
    }
    last_err = None
    for attempt in range(2):
        req = request.Request(GROQ_API_URL,
            data=json.dumps(body).encode(),
            headers={**DEFAULT_HEADERS, "Content-Type":"application/json",
                     "Authorization": f"Bearer {GROQ_API_KEY}"},
            method="POST")
        try:
            with request.urlopen(req, timeout=60) as resp:
                payload = json.loads(resp.read().decode())
            text = payload.get("choices",[{}])[0].get("message",{}).get("content","")
            if not text: raise RuntimeError("Groq returned no output.")
            return text.strip()
        except error.HTTPError as exc:
            details = exc.read().decode("utf-8","replace")
            last_err = RuntimeError(f"Groq API error ({exc.code}): {details}")
            if exc.code >= 500 and attempt == 0: time.sleep(1); continue
            raise last_err from exc
        except error.URLError as exc:
            last_err = RuntimeError(f"Cannot reach Groq: {exc.reason}")
            if attempt == 0: time.sleep(1); continue
            raise last_err from exc
    raise last_err or RuntimeError("Groq API failed.")


def answer_query(query, mode="normal"):
    local = try_local_answer(query)
    if local: return local
    cfg = MODES[mode]
    results = []
    try: results = search_web(query, cfg["max_sources"])
    except: pass
    context = build_search_context(query, results) if results else ""
    ai_error = ""
    answer_text = ""
    try:
        answer_text = generate_groq_answer(query, context, cfg)
    except RuntimeError as exc:
        ai_error = str(exc)
    if not answer_text:
        answer_text = build_fallback_text(query, results, ai_error)
    return {
        "confidence_label": "AI + Web" if not ai_error else "Web only",
        "mode": cfg["label"] + (f" · {len(results)} sources" if not ai_error else " · fallback"),
        "answer": answer_text,
        "sources": results,
    }


def build_fallback_text(query, results, err):
    if not results: return f"No results found for '{query}'."
    lines = ["## Search Results\n"]
    for i, r in enumerate(results[:5],1):
        lines.append(f"**[{i}] {r['title']}**\n{r['snippet'][:300]}\n")
    if err: lines.append("\n*AI synthesis unavailable.*")
    return "\n".join(lines)


# ── Local solvers ─────────────────────────────────────────────────────────────

UNIT_FACTORS = {
    "length": {"meter":1,"meters":1,"m":1,"kilometer":1000,"kilometers":1000,"km":1000,
               "centimeter":0.01,"centimeters":0.01,"cm":0.01,"mile":1609.344,"miles":1609.344,
               "mi":1609.344,"foot":0.3048,"feet":0.3048,"ft":0.3048,"inch":0.0254,"inches":0.0254},
    "weight": {"gram":1,"grams":1,"g":1,"kilogram":1000,"kilograms":1000,"kg":1000,
               "pound":453.59237,"pounds":453.59237,"lb":453.59237,"lbs":453.59237},
}

def try_local_answer(query):
    import re
    q = query.lower().strip().rstrip("?")
    expr = q
    for w,o in [("plus","+"),("minus","-"),("times","*"),("multiplied by","*"),
                ("divided by","/"),("what is",""),("calculate",""),("solve","")]:
        expr = expr.replace(w,o)
    expr = expr.replace(" ","")
    if re.match(r'^[0-9+\-*/().^%]+$',expr) and re.search(r'[0-9]',expr):
        try:
            r = eval(expr.replace("^","**"),{"__builtins__":{}})
            if isinstance(r,(int,float)) and abs(r)<1e15:
                return {"confidence_label":"Exact","mode":"🧮 Math solver",
                        "answer":f"{query} = **{r:g}**","sources":[]}
        except: pass
    m = re.match(r'(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)',q)
    if m:
        p,t = float(m[1]),float(m[2])
        return {"confidence_label":"Exact","mode":"🧮 Math solver",
                "answer":f"{p}% of {t} = **{p/100*t:g}**","sources":[]}
    m = re.match(r'convert\s+(\d+(?:\.\d+)?)\s+(\w+)\s+(?:to|into)\s+(\w+)',q)
    if m:
        val,frm,to = float(m[1]),m[2],m[3]
        for tbl in UNIT_FACTORS.values():
            if frm in tbl and to in tbl:
                r = val*tbl[frm]/tbl[to]
                return {"confidence_label":"Exact","mode":"🧮 Unit converter",
                        "answer":f"{val} {frm} = **{r:g} {to}**","sources":[]}
    return None


# ── Weather ───────────────────────────────────────────────────────────────────

WEATHER_CODES = {
    0:("Clear Sky","☀️"),1:("Mainly Clear","🌤️"),2:("Partly Cloudy","⛅"),
    3:("Overcast","☁️"),45:("Foggy","🌫️"),48:("Icy Fog","🌫️"),
    51:("Light Drizzle","🌦️"),53:("Drizzle","🌦️"),55:("Heavy Drizzle","🌦️"),
    61:("Light Rain","🌧️"),63:("Rain","🌧️"),65:("Heavy Rain","🌧️"),
    71:("Light Snow","❄️"),73:("Snow","❄️"),75:("Heavy Snow","❄️"),
    77:("Snow Grains","❄️"),80:("Light Showers","🌦️"),81:("Showers","🌧️"),
    82:("Heavy Showers","🌧️"),85:("Snow Showers","❄️"),86:("Heavy Snow Showers","❄️"),
    95:("Thunderstorm","⛈️"),96:("Thunderstorm w/ Hail","⛈️"),99:("Thunderstorm w/ Heavy Hail","⛈️"),
}
DAYS   = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]
MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]

def get_weather(city):
    geo = http_get_json("https://geocoding-api.open-meteo.com/v1/search?" +
        parse.urlencode({"name":city,"count":1,"language":"en","format":"json"}))
    locs = geo.get("results",[])
    if not locs: raise RuntimeError(f"Location not found: {city}")
    loc  = locs[0]
    lat,lon = loc["latitude"],loc["longitude"]
    display = f"{loc.get('name',city)}{', '+loc.get('admin1','') if loc.get('admin1') else ''}{', '+loc.get('country','') if loc.get('country') else ''}"
    w = http_get_json("https://api.open-meteo.com/v1/forecast?" + parse.urlencode({
        "latitude":lat,"longitude":lon,"timezone":"auto","forecast_days":7,
        "current":"temperature_2m,apparent_temperature,weathercode,windspeed_10m,relativehumidity_2m,precipitation,uv_index,visibility",
        "daily":"weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max,uv_index_max,sunrise,sunset",
    }))
    if not w: raise RuntimeError("Weather data unavailable.")
    cur,daily = w.get("current",{}),w.get("daily",{})
    desc,icon = WEATHER_CODES.get(cur.get("weathercode",0),("Unknown","🌡️"))
    forecast = []
    for i,ds in enumerate(daily.get("time",[])[:7]):
        d = datetime.date.fromisoformat(ds)
        wc = (daily.get("weathercode") or [0])[i] if i < len(daily.get("weathercode") or []) else 0
        fd,fi = WEATHER_CODES.get(wc,("Unknown","🌡️"))
        def safe(k,idx): lst=daily.get(k) or []; return round(lst[idx]) if idx<len(lst) and lst[idx] is not None else "--"
        forecast.append({"day":DAYS[(d.weekday()+1)%7],"icon":fi,"desc":fd,
            "high":safe("temperature_2m_max",i),"low":safe("temperature_2m_min",i),
            "precip":round(float((daily.get("precipitation_sum") or [0])[i] or 0),1) if i<len(daily.get("precipitation_sum") or []) else 0,
            "uv":safe("uv_index_max",i),"wind":safe("windspeed_10m_max",i),
            "sunrise":((daily.get("sunrise") or [""])[i] or "").split("T")[-1] if i<len(daily.get("sunrise") or []) else "",
            "sunset":((daily.get("sunset") or [""])[i] or "").split("T")[-1] if i<len(daily.get("sunset") or []) else "",
        })
    return {"city":display,"unit":"°C",
        "temp":round(cur.get("temperature_2m",0)),"feels_like":round(cur.get("apparent_temperature",0)),
        "desc":desc,"icon":icon,"humidity":cur.get("relativehumidity_2m","--"),
        "wind":round(cur.get("windspeed_10m",0)),"precip":round(cur.get("precipitation",0),1),
        "uv":cur.get("uv_index","--"),"visibility":round(cur.get("visibility",0)/1000,1),
        "forecast":forecast}


# ── Helpers ───────────────────────────────────────────────────────────────────

def http_get_json(url):
    req = request.Request(url, headers=DEFAULT_HEADERS, method="GET")
    try:
        with request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode())
    except: return {}


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"◎ Atlas running → http://127.0.0.1:{port}")
    app.run(host="0.0.0.0", port=port)
