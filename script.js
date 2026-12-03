// ---------- Constants ----------
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const CACHE_MAX_AGE_MIN = 30;
const MAX_RECENT = 5;

// ---------- DOM references ----------
const form = document.getElementById("search-form");
const input = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const unitBtn = document.getElementById("unit-btn");
const recentBox = document.getElementById("recent");
const messageBox = document.getElementById("message");
const choicesBox = document.getElementById("choices");
const choicesList = document.getElementById("choices-list");
const currentBox = document.getElementById("current");
const forecastBox = document.getElementById("forecast");

// ---------- State ----------
let unit = safeGet("unit") === "F" ? "F" : "C"; // saved unit choice
let shown = null; // { place, data, source, fetchedAt } currently displayed

// ---------- Weather code table (single source of truth) ----------
// Groups of WMO codes mapped to a Persian label and an emoji.
const WEATHER_GROUPS = [
  { codes: [0], text: "صاف", icon: "☀️", nightIcon: "🌙" },
  { codes: [1, 2], text: "کمی ابری", icon: "🌤️" },
  { codes: [3], text: "ابری", icon: "☁️" },
  { codes: [45, 48], text: "مه", icon: "🌫️" },
  { codes: [51, 53, 55, 56, 57], text: "نم نم باران", icon: "🌦️" },
  { codes: [61, 63, 65, 66, 67], text: "باران", icon: "🌧️" },
  { codes: [71, 73, 75, 77], text: "برف", icon: "❄️" },
  { codes: [80, 81, 82], text: "رگبار باران", icon: "🌦️" },
  { codes: [85, 86], text: "رگبار برف", icon: "🌨️" },
  { codes: [95, 96, 99], text: "رعد و برق", icon: "⛈️" },
];

// Return label and icon for a weather code (used by both card types)
function describeWeather(code, isDay = 1) {
  const g = WEATHER_GROUPS.find((x) => x.codes.includes(code));
  if (!g) return { text: "نامشخص", icon: "❓" };
  return { text: g.text, icon: !isDay && g.nightIcon ? g.nightIcon : g.icon };
}

// ---------- Storage helpers ----------
// Read from localStorage without throwing (private mode etc.)
function safeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

// Write to localStorage without throwing
function safeSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* ignore quota or privacy errors */ }
}

// Build the cache key from coordinates, never from typed text
function cacheKey(place) {
  return `weather:${Number(place.latitude).toFixed(2)},${Number(place.longitude).toFixed(2)}`;
}

// Read a cache entry { fetchedAt, data } or null
function readCache(place) {
  try { return JSON.parse(safeGet(cacheKey(place))); } catch { return null; }
}

// Save forecast data with the time it was received
function writeCache(place, data) {
  safeSet(cacheKey(place), JSON.stringify({ fetchedAt: Date.now(), data }));
}

// ---------- Formatting helpers ----------
// Format a number with Persian digits
function fa(n, digits = 0) {
  return Number(n).toLocaleString("fa-IR", { maximumFractionDigits: digits });
}

// Convert a Celsius value to the selected unit and format it
function temp(c) {
  const v = unit === "F" ? c * 9 / 5 + 32 : c;
  return `${fa(v)}°${unit === "F" ? "F" : "C"}`;
}

// Persian weekday name for an ISO date, or "امروز" for the first card
function dayName(iso, index) {
  if (index === 0) return "امروز";
  return new Date(iso).toLocaleDateString("fa-IR", { weekday: "long", timeZone: "UTC" });
}

// Join place name parts that exist, e.g. "تبریز، آذربایجان شرقی، ایران"
function placeLabel(p) {
  return [p.name, p.admin1, p.country].filter(Boolean).join("، ");
}

// ---------- UI helpers ----------
// Show a message in the dedicated area; kind is "error" or "info"
function showMessage(text, kind = "info") {
  messageBox.textContent = text;
  messageBox.className = "message" + (kind === "error" ? " error" : "");
  messageBox.hidden = false;
}

// Hide the message area
function clearMessage() {
  messageBox.hidden = true;
  messageBox.textContent = "";
}

// Disable or enable controls while a request is in flight
function setLoading(on) {
  searchBtn.disabled = on;
  searchBtn.textContent = on ? "در حال دریافت…" : "جستجو";
  document.querySelectorAll(".choices button, .recent button").forEach((b) => (b.disabled = on));
}

// Hide result sections before a new search
function resetResults() {
  choicesBox.hidden = true;
  currentBox.hidden = true;
  forecastBox.hidden = true;
}

// ---------- Network ----------
// GET a URL and return parsed JSON, throwing on HTTP errors
async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Ask the geocoding API for places matching a name
async function searchCities(name) {
  const url = `${GEO_URL}?name=${encodeURIComponent(name)}&count=5&language=fa`;
  const json = await getJson(url);
  return json.results || []; // missing "results" means nothing found
}

// Ask the forecast API for current weather and 7 daily entries
async function fetchForecast(place) {
  const url = `${FORECAST_URL}?latitude=${place.latitude}&longitude=${place.longitude}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    "&timezone=auto&forecast_days=7";
  return getJson(url);
}

// ---------- Rendering ----------
// Draw the main card and the seven forecast cards
function render() {
  if (!shown) return;
  const { place, data, source, fetchedAt } = shown;
  const c = data.current;
  const w = describeWeather(c.weather_code, c.is_day);
  const minutes = Math.max(0, Math.round((Date.now() - fetchedAt) / 60000));

  // Note about data origin
  let note = "";
  if (source === "cache") note = `داده از حافظه ی موقت آمده و ${fa(minutes)} دقیقه پیش گرفته شده است.`;
  if (source === "stale") note = `داده ی قدیمی (${fa(minutes)} دقیقه پیش)`;

  // Only the CSS class switches between day and night
  currentBox.className = "current " + (c.is_day ? "day" : "night");
  currentBox.innerHTML = `
    <div class="icon" aria-hidden="true">${w.icon}</div>
    <div>
      <h2>${escapeHtml(placeLabel(place))}</h2>
      <div class="temp">${temp(c.temperature_2m)}</div>
      <div>${w.text}</div>
    </div>
    <div class="details">
      <span>دمای احساسی: ${temp(c.apparent_temperature)}</span>
      <span>رطوبت: ${fa(c.relative_humidity_2m)}٪</span>
      <span>سرعت باد: ${fa(c.wind_speed_10m, 1)} کیلومتر بر ساعت</span>
    </div>
    ${note ? `<div class="note">${note}</div>` : ""}`;
  currentBox.hidden = false;

  // Daily is an object of arrays: index i of each array is day i
  const d = data.daily;
  forecastBox.innerHTML = d.time.map((iso, i) => {
    const dw = describeWeather(d.weather_code[i]);
    return `<div class="day-card">
      <div class="name">${dayName(iso, i)}</div>
      <div class="icon" aria-hidden="true" title="${dw.text}">${dw.icon}</div>
      <div><span class="max">${temp(d.temperature_2m_max[i])}</span> / <span class="min">${temp(d.temperature_2m_min[i])}</span></div>
      <div class="rain">بارش: ${fa(d.precipitation_probability_max[i])}٪</div>
    </div>`;
  }).join("");
  forecastBox.hidden = false;
}

// Escape text before putting it in innerHTML
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// Show the list of matching cities so the user can pick one
function renderChoices(results) {
  choicesList.innerHTML = "";
  results.forEach((place) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = placeLabel(place);
    btn.addEventListener("click", () => showWeather(place));
    li.appendChild(btn);
    choicesList.appendChild(li);
  });
  choicesBox.hidden = false;
}

// ---------- Recent cities ----------
// Load the list of recent places from storage
function loadRecent() {
  try { return JSON.parse(safeGet("recent")) || []; } catch { return []; }
}

// Add a place to the front of the recent list (no duplicates, max five)
function addRecent(place) {
  const slim = { name: place.name, admin1: place.admin1, country: place.country, latitude: place.latitude, longitude: place.longitude };
  const list = loadRecent().filter((p) => cacheKey(p) !== cacheKey(slim));
  list.unshift(slim);
  safeSet("recent", JSON.stringify(list.slice(0, MAX_RECENT)));
  renderRecent();
}

// Draw the recent city buttons; clicking skips the geocoding API
function renderRecent() {
  const list = loadRecent();
  recentBox.innerHTML = "";
  list.forEach((place) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = place.name;
    btn.addEventListener("click", () => { resetResults(); clearMessage(); showWeather(place); });
    recentBox.appendChild(btn);
  });
  recentBox.hidden = list.length === 0;
}

// ---------- Main flows ----------
// Get weather for a place using cache when fresh, then render it
async function showWeather(place) {
  setLoading(true);
  clearMessage();
  choicesBox.hidden = true;
  const cached = readCache(place);
  const ageMin = cached ? (Date.now() - cached.fetchedAt) / 60000 : Infinity;
  try {
    if (cached && ageMin < CACHE_MAX_AGE_MIN) {
      shown = { place, data: cached.data, source: "cache", fetchedAt: cached.fetchedAt };
    } else {
      const data = await fetchForecast(place);
      writeCache(place, data);
      shown = { place, data, source: "network", fetchedAt: Date.now() };
    }
    render();
    addRecent(place);
  } catch {
    if (cached) {
      // Network failed: fall back to old data, labelled as stale
      shown = { place, data: cached.data, source: "stale", fetchedAt: cached.fetchedAt };
      render();
      showMessage("دریافت اطلاعات جدید ممکن نشد؛ داده ی قدیمی نشان داده می شود.", "error");
    } else {
      showMessage("خطا در ارتباط با سرویس هواشناسی. اینترنت خود را بررسی کنید و دوباره تلاش کنید.", "error");
    }
  } finally {
    setLoading(false);
  }
}

// Handle the search form: validate, look up cities, then pick or list
async function handleSearch(event) {
  event.preventDefault(); // stop page reload
  const name = input.value.trim();
  resetResults();
  if (!name) {
    showMessage("لطفاً نام یک شهر را وارد کنید.", "error");
    return;
  }
  setLoading(true);
  clearMessage();
  let results;
  try {
    results = await searchCities(name);
  } catch {
    showMessage("خطا در جستجوی شهر. اینترنت خود را بررسی کنید و دوباره تلاش کنید.", "error");
    setLoading(false);
    return;
  }
  setLoading(false);
  if (results.length === 0) {
    showMessage("شهری با این نام پیدا نشد.", "error");
  } else if (results.length === 1) {
    showWeather(results[0]);
  } else {
    renderChoices(results);
  }
}

// Switch between Celsius and Fahrenheit without any request
function toggleUnit() {
  unit = unit === "C" ? "F" : "C";
  safeSet("unit", unit);
  unitBtn.textContent = "°" + unit;
  render();
}

// ---------- Init ----------
form.addEventListener("submit", handleSearch);
unitBtn.addEventListener("click", toggleUnit);
unitBtn.textContent = "°" + unit;
renderRecent();
