// Time of Day Timeline (time_of_day.html)

const MIN_ARCHIVES_TO_LOAD = 2;
const MAX_ARCHIVES_TO_LOAD = 2;
const DAY_SECONDS = 86400;
const MOVE_MARK_SECONDS = 300; // visual width of a daily-game move
const HOLIDAY_REGION_STORAGE_KEY = "chess_time_tod_holiday_region";
const HOLIDAY_CACHE_PREFIX = "chess_time_holidays:v1:";

const HOLIDAY_REGIONS = [
  { id: "AR", label: "Argentina", shortLabel: "Argentina", countryCode: "AR", subdivision: null },
  { id: "AU", label: "Australia", shortLabel: "Australia", countryCode: "AU", subdivision: null },
  { id: "AT", label: "Austria", shortLabel: "Austria", countryCode: "AT", subdivision: null },
  { id: "BE", label: "Belgium", shortLabel: "Belgium", countryCode: "BE", subdivision: null },
  { id: "BR", label: "Brazil", shortLabel: "Brazil", countryCode: "BR", subdivision: null },
  { id: "CA", label: "Canada", shortLabel: "Canada", countryCode: "CA", subdivision: null },
  { id: "CN", label: "China", shortLabel: "China", countryCode: "CN", subdivision: null },
  { id: "CZ", label: "Czechia", shortLabel: "Czechia", countryCode: "CZ", subdivision: null },
  { id: "DK", label: "Denmark", shortLabel: "Denmark", countryCode: "DK", subdivision: null },
  { id: "FI", label: "Finland", shortLabel: "Finland", countryCode: "FI", subdivision: null },
  { id: "FR", label: "France", shortLabel: "France", countryCode: "FR", subdivision: null },
  { id: "DE", label: "Germany", shortLabel: "Germany", countryCode: "DE", subdivision: null },
  { id: "HU", label: "Hungary", shortLabel: "Hungary", countryCode: "HU", subdivision: null },
  { id: "IE", label: "Ireland", shortLabel: "Ireland", countryCode: "IE", subdivision: null },
  { id: "IT", label: "Italy", shortLabel: "Italy", countryCode: "IT", subdivision: null },
  { id: "JP", label: "Japan", shortLabel: "Japan", countryCode: "JP", subdivision: null },
  { id: "MX", label: "Mexico", shortLabel: "Mexico", countryCode: "MX", subdivision: null },
  { id: "NL", label: "Netherlands", shortLabel: "Netherlands", countryCode: "NL", subdivision: null },
  { id: "NZ", label: "New Zealand", shortLabel: "New Zealand", countryCode: "NZ", subdivision: null },
  { id: "NO", label: "Norway", shortLabel: "Norway", countryCode: "NO", subdivision: null },
  { id: "PL", label: "Poland", shortLabel: "Poland", countryCode: "PL", subdivision: null },
  { id: "PT", label: "Portugal", shortLabel: "Portugal", countryCode: "PT", subdivision: null },
  { id: "RO", label: "Romania", shortLabel: "Romania", countryCode: "RO", subdivision: null },
  { id: "SG", label: "Singapore", shortLabel: "Singapore", countryCode: "SG", subdivision: null },
  { id: "ZA", label: "South Africa", shortLabel: "South Africa", countryCode: "ZA", subdivision: null },
  { id: "KR", label: "South Korea", shortLabel: "South Korea", countryCode: "KR", subdivision: null },
  { id: "ES", label: "Spain", shortLabel: "Spain", countryCode: "ES", subdivision: null },
  { id: "SE", label: "Sweden", shortLabel: "Sweden", countryCode: "SE", subdivision: null },
  { id: "CH-ZH", label: "Switzerland — Canton Zurich", shortLabel: "Zurich", countryCode: "CH", subdivision: "CH-ZH" },
  { id: "CH", label: "Switzerland (National)", shortLabel: "Switzerland", countryCode: "CH", subdivision: null },
  { id: "TR", label: "Türkiye", shortLabel: "Türkiye", countryCode: "TR", subdivision: null },
  { id: "UA", label: "Ukraine", shortLabel: "Ukraine", countryCode: "UA", subdivision: null },
  { id: "GB-ENG", label: "United Kingdom — England & Wales", shortLabel: "UK · Eng/Wales", countryCode: "GB", subdivision: "GB-ENG" },
  { id: "GB-SCT", label: "United Kingdom — Scotland", shortLabel: "UK · Scotland", countryCode: "GB", subdivision: "GB-SCT" },
  { id: "GB-NIR", label: "United Kingdom — Northern Ireland", shortLabel: "UK · N. Ireland", countryCode: "GB", subdivision: "GB-NIR" },
  { id: "US", label: "United States", shortLabel: "US", countryCode: "US", subdivision: null },
];

let sessionArchives = null; // oldest -> newest
let sessionGames = [];
let sessionArchivesLoaded = 0;
let sessionUsername = "";
let sessionGeneration = 0;

let selectedHolidayRegion = "";
let holidayGeneration = 0;
const holidayYearCache = new Map(); // "${countryCode}:${year}" -> raw Nager.Date array
const holidayInflight = new Map(); // "${countryCode}:${year}" -> Promise<Array>

const archiveFetch = createCachedArchiveFetch((u) => fetch(u));

function getSafeLocalStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch (_e) {
    return null;
  }
}

function getSafeHolidaySessionStorage() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch (_e) {
    return null;
  }
}

function getHolidayRegion(regionId) {
  if (!regionId) return null;
  return HOLIDAY_REGIONS.find((r) => r.id === regionId) || null;
}

function formatIsoDateParts(year, month, day) {
  return (
    String(year) +
    "-" +
    String(month).padStart(2, "0") +
    "-" +
    String(day).padStart(2, "0")
  );
}

// Compute Gregorian Easter Sunday (UTC Date) using the anonymous Meeus/Jones/Butcher algorithm,
// used as an offline fallback for Swiss national & Canton Zurich statutory public holidays.
function computeEasterSundayUtc(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addUtcDaysToIso(baseUtcDate, offsetDays) {
  const d = new Date(baseUtcDate.getTime() + offsetDays * 86400 * 1000);
  return formatIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// Offline fallback entries for Switzerland (CH nationwide + CH-ZH Canton Zurich statutory public holidays).
function computeSwissHolidaysFallback(year) {
  const easter = computeEasterSundayUtc(year);
  return [
    { date: formatIsoDateParts(year, 1, 1), name: "New Year's Day", localName: "Neujahr", global: true, counties: null, types: ["Public"] },
    { date: addUtcDaysToIso(easter, -2), name: "Good Friday", localName: "Karfreitag", global: false, counties: ["CH-ZH"], types: ["Public"] },
    { date: addUtcDaysToIso(easter, 1), name: "Easter Monday", localName: "Ostermontag", global: false, counties: ["CH-ZH"], types: ["Public"] },
    { date: formatIsoDateParts(year, 5, 1), name: "Labour Day", localName: "Tag der Arbeit", global: false, counties: ["CH-ZH"], types: ["Public"] },
    { date: addUtcDaysToIso(easter, 39), name: "Ascension Day", localName: "Auffahrt", global: true, counties: null, types: ["Public"] },
    { date: addUtcDaysToIso(easter, 50), name: "Whit Monday", localName: "Pfingstmontag", global: false, counties: ["CH-ZH"], types: ["Public"] },
    { date: formatIsoDateParts(year, 8, 1), name: "Swiss National Day", localName: "Bundesfeier", global: true, counties: null, types: ["Public"] },
    { date: formatIsoDateParts(year, 12, 25), name: "Christmas Day", localName: "Weihnachten", global: true, counties: null, types: ["Public"] },
    { date: formatIsoDateParts(year, 12, 26), name: "St. Stephen's Day", localName: "Stephanstag", global: false, counties: ["CH-ZH"], types: ["Public"] },
  ];
}

function formatHolidayDisplayName(entry) {
  const name = ((entry && entry.name) || "").trim();
  const localName = ((entry && entry.localName) || "").trim();
  if (name && localName && localName.toLowerCase() !== name.toLowerCase()) {
    return `${name} (${localName})`;
  }
  return name || localName || "Public holiday";
}

// Filter raw Nager.Date PublicHolidays entries for a given { countryCode, subdivision } into Map<YYYY-MM-DD, label>.
function extractRegionHolidays(entries, region) {
  const map = new Map();
  if (!Array.isArray(entries) || !region) return map;
  for (const entry of entries) {
    if (!entry || typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) continue;
    const types = Array.isArray(entry.types) ? entry.types : ["Public"];
    if (!types.includes("Public") && !types.includes("Bank")) continue;

    const matchesScope = region.subdivision
      ? Boolean(entry.global || (Array.isArray(entry.counties) && entry.counties.includes(region.subdivision)))
      : Boolean(entry.global);
    if (!matchesScope) continue;

    const display = formatHolidayDisplayName(entry);
    if (!map.has(entry.date)) {
      map.set(entry.date, display);
    } else {
      const existing = map.get(entry.date);
      const baseName = ((entry.name || entry.localName || "").trim()).toLowerCase();
      if (baseName && !existing.toLowerCase().includes(baseName)) {
        map.set(entry.date, `${existing} / ${display}`);
      }
    }
  }
  return map;
}

function readCachedHolidayYear(countryCode, year) {
  const cacheKey = `${countryCode}:${year}`;
  if (holidayYearCache.has(cacheKey)) {
    return holidayYearCache.get(cacheKey);
  }
  const storage = getSafeHolidaySessionStorage();
  if (storage) {
    try {
      const raw = storage.getItem(HOLIDAY_CACHE_PREFIX + cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          holidayYearCache.set(cacheKey, parsed);
          return parsed;
        }
      }
    } catch (_e) {
      // Ignore storage errors
    }
  }
  return null;
}

function writeCachedHolidayYear(countryCode, year, entries) {
  const cacheKey = `${countryCode}:${year}`;
  holidayYearCache.set(cacheKey, entries);
  const storage = getSafeHolidaySessionStorage();
  if (storage) {
    try {
      storage.setItem(HOLIDAY_CACHE_PREFIX + cacheKey, JSON.stringify(entries));
    } catch (_e) {
      // Ignore quota or disabled storage errors
    }
  }
}

async function fetchHolidayYearEntries(countryCode, year) {
  const cached = readCachedHolidayYear(countryCode, year);
  if (cached) return { entries: cached, usedFallback: false };

  const cacheKey = `${countryCode}:${year}`;
  if (holidayInflight.has(cacheKey)) {
    return holidayInflight.get(cacheKey);
  }

  const request = (async () => {
    try {
      const url = `https://date.nager.at/api/v3/PublicHolidays/${encodeURIComponent(String(year))}/${encodeURIComponent(countryCode)}`;
      const res = await fetch(url);
      if (!res || !res.ok) {
        throw new Error(`HTTP ${res ? res.status : 0}`);
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        throw new Error("Invalid holiday payload");
      }
      writeCachedHolidayYear(countryCode, year, data);
      return { entries: data, usedFallback: false };
    } catch (err) {
      if (countryCode === "CH") {
        const fallback = computeSwissHolidaysFallback(year);
        holidayYearCache.set(cacheKey, fallback);
        return { entries: fallback, usedFallback: true };
      }
      throw err;
    } finally {
      holidayInflight.delete(cacheKey);
    }
  })();

  holidayInflight.set(cacheKey, request);
  return request;
}

function getLoadedHolidaysForYears(years, regionId) {
  const region = getHolidayRegion(regionId);
  const combined = new Map();
  if (!region) return combined;
  for (const year of years) {
    const entries = readCachedHolidayYear(region.countryCode, year);
    if (!entries) continue;
    for (const [dateKey, name] of extractRegionHolidays(entries, region)) {
      combined.set(dateKey, name);
    }
  }
  return combined;
}

// Timestamps (Unix seconds) of the user's moves in a daily game, reconstructed
// by accumulating per-move durations from the game start (see computeDurations).
function getMyDailyMoveTimes(game, username, start, end) {
  const pgn = (game && game.pgn) || "";
  if (!pgn || start == null) return [];
  const cleanUser = (username || "").trim().toLowerCase();
  const whiteName = getGamePlayerName(game.white, "").toLowerCase();
  const blackName = getGamePlayerName(game.black, "").toLowerCase();
  let myColor = null;
  if (cleanUser && whiteName === cleanUser) myColor = "w";
  else if (cleanUser && blackName === cleanUser) myColor = "b";
  if (!myColor) return [];

  const { initial, increment } = parseTimeControl(getPgnTag(pgn, "TimeControl") || game.time_control || null);
  const moves = computeDurations(parseMovesWithClocks(pgn), initial, increment, { isDaily: true });
  const times = [];
  let t = start;
  for (const m of moves) {
    if (!Number.isFinite(m.duration)) return times;
    t += Math.max(0, m.duration);
    if (m.color === myColor) times.push(Math.min(t, end || t));
  }
  return times;
}

function startOfLocalDay(ts) {
  const d = new Date(ts * 1000);
  d.setHours(0, 0, 0, 0);
  return d;
}

function localTimeSeconds(ts) {
  const d = new Date(ts * 1000);
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

// Returns Map<dayKey, {date, intervals: [{from, to, kind, label, ts, moveTs, game}]}> where from/to
// are local wall-clock seconds. Intervals crossing midnight or an offset change are split.
function buildDayIntervals(games, username) {
  const days = new Map();
  function add(startTs, endTs, kind, label, moveTs, game) {
    let cur = startTs;
    while (cur < endTs) {
      const dayStart = startOfLocalDay(cur);
      const next = new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1);
      const dayEnd = Math.floor(next.getTime() / 1000);
      let segEnd = Math.min(endTs, dayEnd);
      const offset = new Date(cur * 1000).getTimezoneOffset();
      let probe = cur;
      while (probe < segEnd - 1) {
        const nextProbe = Math.min(probe + 3600, segEnd - 1);
        if (new Date(nextProbe * 1000).getTimezoneOffset() !== offset) {
          let low = probe;
          let high = nextProbe;
          while (high - low > 1) {
            const mid = Math.floor((low + high) / 2);
            if (new Date(mid * 1000).getTimezoneOffset() === offset) low = mid;
            else high = mid;
          }
          segEnd = high;
          break;
        }
        probe = nextProbe;
      }
      const key = formatIsoDateParts(dayStart.getFullYear(), dayStart.getMonth() + 1, dayStart.getDate());
      if (!days.has(key)) days.set(key, { date: dayStart, intervals: [] });
      const from = localTimeSeconds(cur);
      days.get(key).intervals.push({ from, to: from + segEnd - cur, kind, label, ts: cur, moveTs, game });
      cur = segEnd;
    }
  }
  for (const g of games) {
    if (isBotGame(g)) continue;
    const end = getGameEndTime(g);
    if (g.time_class === "daily") {
      const start = getGameStartTime(g);
      for (const t of getMyDailyMoveTimes(g, username, start, end)) {
        add(t - MOVE_MARK_SECONDS / 2, t + MOVE_MARK_SECONDS / 2, "move", "Daily move", t, g);
      }
    } else {
      const start = getGameStartTime(g);
      if (start == null || end == null || start >= end) continue;
      add(start, end, "game", g.time_class || "live", null, g);
    }
  }
  return days;
}

function getYearsFromDayKeys(dayKeys) {
  const years = new Set();
  for (const key of dayKeys) {
    const yr = Number(String(key).slice(0, 4));
    if (Number.isFinite(yr) && yr >= 1970 && yr <= 2200) {
      years.add(yr);
    }
  }
  return Array.from(years).sort((a, b) => a - b);
}

// Format seconds since local midnight as HH:MM; preserves 24:00 for intervals ending at midnight.
function fmtTod(secs, isEnd) {
  const m = Math.round(secs / 60);
  if (isEnd && m >= 24 * 60) return "24:00";
  const clamped = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
  return String(Math.floor(clamped / 60)).padStart(2, "0") + ":" + String(clamped % 60).padStart(2, "0");
}

function buildMarkerDescription(iv, username) {
  const base = iv.kind === "move"
    ? `Daily move ~${fmtTod(localTimeSeconds(iv.moveTs), false)}`
    : `${iv.label}: ${fmtTod(iv.from, false)}–${fmtTod(iv.to, true)}`;
  if (!iv.game) return base;
  const perspective = getGamePerspective(iv.game, username);
  if (!perspective.myColor) return base;
  const outcome = getOutcomeClass(iv.game, username);
  const outcomeText = outcome !== "unknown" ? `, ${outcome}` : "";
  return `${base} (vs ${perspective.opponent}${outcomeText})`;
}

function getMarkerClassName(iv) {
  if (iv.kind === "move") return "tod-move";
  const tc = String((iv.game && iv.game.time_class) || iv.label || "").toLowerCase();
  if (tc === "bullet" || tc === "blitz" || tc === "rapid") {
    return `tod-block tod-block-${tc}`;
  }
  return "tod-block";
}

function attachTooltipEvents(target, tip, tipText) {
  target.addEventListener("focus", () => {
    const rect = target.getBoundingClientRect();
    tip.textContent = tipText;
    positionTooltip(tip, rect.left, rect.bottom, 12, 12);
  });
  target.addEventListener("blur", () => {
    tip.style.display = "none";
  });
  target.addEventListener("mousemove", (e) => {
    tip.textContent = tipText;
    positionTooltip(tip, e.clientX, e.clientY, 12, 12);
  });
  target.addEventListener("mouseleave", () => {
    if (document.activeElement !== target) tip.style.display = "none";
  });
}

function renderChart(games, username) {
  const chart = el("todChart");
  const empty = el("tod-empty");
  const tip = el("todTooltip");
  if (tip) tip.style.display = "none";

  const days = buildDayIntervals(games, username);
  if (days.size === 0) {
    chart.innerHTML = "";
    chart.style.display = "none";
    empty.style.display = "";
    return;
  }
  empty.style.display = "none";
  chart.style.display = "";
  chart.innerHTML = "";

  const axis = document.createElement("div");
  axis.className = "tod-row tod-axis";
  axis.innerHTML = '<div class="tod-label"></div><div class="tod-track"></div>';
  for (let h = 0; h <= 24; h += 3) {
    const tick = document.createElement("span");
    tick.className = "tod-tick";
    if (h === 0) tick.classList.add("tod-tick-start");
    if (h === 24) tick.classList.add("tod-tick-end");
    tick.style.left = (h / 24 * 100) + "%";
    tick.textContent = String(h).padStart(2, "0") + ":00";
    axis.lastChild.appendChild(tick);
  }
  chart.appendChild(axis);

  const keys = Array.from(days.keys()).sort().reverse();
  const years = getYearsFromDayKeys(keys);
  const holidayMap = getLoadedHolidaysForYears(years, selectedHolidayRegion);

  for (const key of keys) {
    const { date, intervals } = days.get(key);
    const dayOfWeek = date.getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const holidayName = holidayMap.get(key) || null;

    const row = document.createElement("div");
    const rowClasses = ["tod-row", isWeekend ? "tod-row-weekend" : "tod-row-weekday"];
    if (holidayName) rowClasses.push("tod-row-holiday");
    row.className = rowClasses.join(" ");

    const label = document.createElement("div");
    label.className = "tod-label";
    const formattedDate = date.toLocaleDateString(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    label.textContent = formattedDate;
    if (holidayName) {
      label.tabIndex = 0;
      label.setAttribute("title", `Public holiday: ${holidayName}`);
      label.setAttribute("aria-label", `${formattedDate} — Public holiday: ${holidayName}`);
      attachTooltipEvents(label, tip, `${formattedDate}\nPublic holiday: ${holidayName}`);
    }

    const track = document.createElement("div");
    track.className = "tod-track";
    for (const iv of intervals) {
      const reviewUrl = iv.game ? buildGameReviewUrl(iv.game, username) : null;
      const b = document.createElement(reviewUrl ? "a" : "div");
      b.className = getMarkerClassName(iv);
      b.style.left = (iv.from / DAY_SECONDS * 100) + "%";
      b.style.width = ((iv.to - iv.from) / DAY_SECONDS * 100) + "%";

      const text = buildMarkerDescription(iv, username);
      if (reviewUrl) {
        b.href = reviewUrl;
        b.setAttribute("aria-label", `${label.textContent}: ${text} — review move times`);
      } else {
        b.tabIndex = 0;
        b.setAttribute("role", "img");
        b.setAttribute("aria-label", `${label.textContent}: ${text}`);
      }

      const tipText = reviewUrl ? `${text}\nClick to review move times` : text;
      attachTooltipEvents(b, tip, tipText);
      track.appendChild(b);
    }
    row.appendChild(label);
    row.appendChild(track);
    chart.appendChild(row);
  }
}

function updateHolidayLegend() {
  const item = el("holidayLegendItem");
  const label = el("holidayLegendLabel");
  if (!item || !label) return;
  const region = getHolidayRegion(selectedHolidayRegion);
  if (!region) {
    item.style.display = "none";
    label.textContent = "Public holiday";
  } else {
    item.style.display = "";
    label.textContent = `Public holiday (${region.shortLabel})`;
  }
}

function setHolidayStatus(message, isError) {
  setStatusMessage(el("holidayStatus"), message, isError);
}

async function ensureHolidaysForActiveGames(opts) {
  const options = opts || {};
  const region = getHolidayRegion(selectedHolidayRegion);
  const generation = ++holidayGeneration;
  const gamesGeneration = sessionGeneration;
  updateHolidayLegend();

  if (!region) {
    setHolidayStatus("", false);
    if (options.rerender && sessionGames.length > 0) {
      renderChart(sessionGames, sessionUsername);
    }
    return;
  }

  const days = sessionGames.length > 0 ? buildDayIntervals(sessionGames, sessionUsername) : new Map();
  const years = days.size > 0
    ? getYearsFromDayKeys(days.keys())
    : [new Date().getFullYear()];

  const missingYears = years.filter((yr) => !readCachedHolidayYear(region.countryCode, yr));
  if (missingYears.length > 0) {
    setHolidayStatus(`Loading public holidays for ${region.label}...`, false);
  }

  try {
    let anyFallback = false;
    for (const yr of years) {
      const result = await fetchHolidayYearEntries(region.countryCode, yr);
      if (generation !== holidayGeneration) return;
      if (result.usedFallback) anyFallback = true;
    }
    const loadedMap = getLoadedHolidaysForYears(years, region.id);
    const yearLabel = years.length === 1 ? String(years[0]) : `${years[0]}–${years[years.length - 1]}`;
    const count = loadedMap.size;
    const holidayWord = count === 1 ? "public holiday" : "public holidays";
    const fallbackNote = anyFallback ? " (offline calendar)" : "";
    setHolidayStatus(`Loaded ${count} ${holidayWord} for ${region.label} (${yearLabel})${fallbackNote}.`, false);

    if (gamesGeneration === sessionGeneration && sessionGames.length > 0 && (options.rerender || missingYears.length > 0)) {
      renderChart(sessionGames, sessionUsername);
    }
  } catch (_err) {
    if (generation !== holidayGeneration) return;
    setHolidayStatus(`Could not load public holidays for ${region.label}.`, true);
    if (gamesGeneration === sessionGeneration && options.rerender && sessionGames.length > 0) {
      renderChart(sessionGames, sessionUsername);
    }
  }
}

async function setHolidayRegion(regionId) {
  const cleanId = getHolidayRegion(regionId) ? regionId : "";
  selectedHolidayRegion = cleanId;
  const select = el("holidayCountrySelect");
  if (select) select.value = cleanId;

  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      if (cleanId) storage.setItem(HOLIDAY_REGION_STORAGE_KEY, cleanId);
      else storage.removeItem(HOLIDAY_REGION_STORAGE_KEY);
    } catch (_e) {
      // Ignore storage write errors
    }
  }

  await ensureHolidaysForActiveGames({ rerender: true });
}

function openSettingsDialog() {
  const dialog = el("settingsDialog");
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.open = true;
    dialog.style.display = "block";
  }
}

function closeSettingsDialog() {
  const dialog = el("settingsDialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") {
    if (dialog.open) dialog.close();
  } else {
    dialog.open = false;
    dialog.style.display = "none";
  }
}

function initSettingsUI() {
  const select = el("holidayCountrySelect");
  if (select && typeof document.createElement === "function" && typeof select.appendChild === "function") {
    select.innerHTML = "";
    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "None (weekdays & weekends only)";
    select.appendChild(noneOpt);
    for (const region of HOLIDAY_REGIONS) {
      const opt = document.createElement("option");
      opt.value = region.id;
      opt.textContent = region.label;
      select.appendChild(opt);
    }
  }

  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const saved = storage.getItem(HOLIDAY_REGION_STORAGE_KEY) || "";
      if (getHolidayRegion(saved)) {
        selectedHolidayRegion = saved;
      }
    } catch (_e) {
      // Ignore storage read errors
    }
  }

  if (select) {
    select.value = selectedHolidayRegion;
    select.addEventListener("change", () => {
      setHolidayRegion(select.value);
    });
  }

  updateHolidayLegend();

  el("settingsBtn").addEventListener("click", openSettingsDialog);
  el("closeSettingsBtn").addEventListener("click", closeSettingsDialog);
  el("doneSettingsBtn").addEventListener("click", closeSettingsDialog);

  const dialog = el("settingsDialog");
  if (dialog) {
    dialog.addEventListener("click", (e) => {
      if (e && e.target === dialog) {
        closeSettingsDialog();
      }
    });
  }
}

function updateLoadMoreButton() {
  const btn = el("loadMoreBtn");
  btn.style.display = sessionArchives && sessionArchivesLoaded < sessionArchives.length ? "" : "none";
  btn.disabled = false;
  btn.textContent = "Load additional days";
}

function updateStatusText() {
  const archiveWord = sessionArchivesLoaded === 1 ? "monthly archive" : "monthly archives";
  setStatusMessage(
    el("status"),
    `Loaded ${sessionGames.length} games from ${sessionArchivesLoaded} ${archiveWord}.`,
    false
  );
}

async function loadArchivesForUser(username) {
  const cleanUser = (username || "").trim();
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;

  setStatusMessage(el("status"), "Loading archives...", false);
  el("todChart").innerHTML = "";
  el("todChart").style.display = "none";
  el("tod-empty").style.display = "none";
  el("loadMoreBtn").style.display = "none";
  const tip = el("todTooltip");
  if (tip) tip.style.display = "none";

  sessionArchives = null;
  sessionGames = [];
  sessionArchivesLoaded = 0;
  sessionUsername = cleanUser;

  try {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(cleanUser.toLowerCase())}/games/archives`);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, cleanUser, "archives"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;

    const rawArchives = data.archives || [];
    const archives = ensureCurrentMonthArchive(rawArchives, cleanUser);
    const hasSyntheticCurrentMonth = archives.length > rawArchives.length;
    if (!archives || archives.length === 0) throw new Error("No archives found for user.");

    const { games, archivesLoaded, droppedLatestArchive, failedArchives, rateLimited } =
      await loadRecentGamesFromArchives(archiveFetch, archives, {
        minGames: 0,
        minArchives: MIN_ARCHIVES_TO_LOAD,
        maxArchives: MAX_ARCHIVES_TO_LOAD,
        hasSyntheticCurrentMonth,
      });
    if (generation !== sessionGeneration) return;

    if (droppedLatestArchive) {
      archives.pop();
    }
    if (rateLimited && games.length === 0) {
      throw new Error(formatChessApiError(429, cleanUser, "archives"));
    }
    if (archives.length === 0) {
      throw new Error("No archives found for user.");
    }
    if (failedArchives && failedArchives.length > 0 && games.length === 0 && archivesLoaded === failedArchives.length) {
      const firstStatus = failedArchives[0].status;
      throw new Error(
        firstStatus
          ? formatChessApiError(firstStatus, null, "archives")
          : "Network error while loading archives."
      );
    }

    sessionArchives = archives;
    sessionGames = games;
    sessionArchivesLoaded = archivesLoaded;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, cleanUser);
    if (loadBtn) loadBtn.disabled = false;
    if (selectedHolidayRegion) {
      await ensureHolidaysForActiveGames({ rerender: false });
    }
  } catch (err) {
    if (generation !== sessionGeneration) return;
    setStatusMessage(el("status"), "Error: " + (err instanceof Error ? err.message : String(err)), true);
  } finally {
    if (generation === sessionGeneration && loadBtn) {
      loadBtn.disabled = false;
    }
  }
}

async function loadAdditionalDays() {
  if (!sessionArchives || sessionArchivesLoaded >= sessionArchives.length) return;
  const generation = sessionGeneration;
  const btn = el("loadMoreBtn");
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const url = sessionArchives[sessionArchives.length - 1 - sessionArchivesLoaded];
    const res = await archiveFetch(url);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, null, "archive"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;
    sessionGames = sessionGames.concat(data && Array.isArray(data.games) ? data.games : []);
    sessionArchivesLoaded++;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, sessionUsername);
    if (selectedHolidayRegion) {
      await ensureHolidaysForActiveGames({ rerender: false });
    }
  } catch (err) {
    if (generation !== sessionGeneration) return;
    setStatusMessage(el("status"), "Error: " + (err instanceof Error ? err.message : String(err)), true);
    updateLoadMoreButton();
  }
}

el("loadGamesBtn").addEventListener("click", () => {
  const username = el("username").value.trim();
  if (!username) {
    setStatusMessage(el("status"), "Please enter a Chess.com username.", true);
    el("username").focus();
    return;
  }
  updateUsernameInUrl(username);
  loadArchivesForUser(username);
});
el("loadMoreBtn").addEventListener("click", loadAdditionalDays);
el("username").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("loadGamesBtn").click();
});

initSettingsUI();

(function () {
  const u = getUsernameFromUrl();
  syncNavLinks(u);
  if (u) {
    el("username").value = u;
    loadArchivesForUser(u);
  } else {
    el("username").focus();
    if (selectedHolidayRegion) {
      ensureHolidaysForActiveGames({ rerender: false });
    }
  }
})();
