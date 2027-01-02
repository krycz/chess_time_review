// Time of Day Timeline (time_of_day.html)

const MIN_ARCHIVES_TO_LOAD = 2;
const MAX_ARCHIVES_TO_LOAD = 2;
const DAY_SECONDS = 86400;
const MOVE_MARK_SECONDS = 300; // visual width of a daily-game move
const HOLIDAY_REGION_STORAGE_KEY = "chess_time_tod_holiday_region";
const TYPE_FILTERS_STORAGE_KEY = "chess_time_tod_type_filters";
const INCLUDE_BOTS_STORAGE_KEY = "chess_time_tod_include_bots"; // legacy read-only migration
const INCLUDE_ACTIVITIES_STORAGE_KEY = "chess_time_tod_include_activities"; // legacy read-only migration
const SHOW_OUTCOMES_STORAGE_KEY = "chess_time_tod_show_outcomes"; // legacy read-only migration
const COLOR_MODE_STORAGE_KEY = "chess_time_tod_color_mode";
const TYPE_FILTER_KEYS = ["bullet", "blitz", "rapid", "daily", "bot", "puzzle", "other"];
const TYPE_FILTER_BUTTONS = [
  ["filterTypeBulletBtn", "bullet", "Bullet"],
  ["filterTypeBlitzBtn", "blitz", "Blitz"],
  ["filterTypeRapidBtn", "rapid", "Rapid"],
  ["filterTypeDailyBtn", "daily", "Daily"],
  ["filterTypeBotBtn", "bot", "Bot / Coach"],
  ["filterTypePuzzleBtn", "puzzle", "Puzzle"],
  ["filterTypeOtherBtn", "other", "Other"],
];
const TYPE_FILTER_PRESETS = {
  all: { bullet: true, blitz: true, rapid: true, daily: true, bot: true, puzzle: true, other: true },
  live: { bullet: true, blitz: true, rapid: true, daily: false, bot: false, puzzle: false, other: false },
  daily: { bullet: false, blitz: false, rapid: false, daily: true, bot: false, puzzle: false, other: false },
  none: { bullet: false, blitz: false, rapid: false, daily: false, bot: false, puzzle: false, other: false },
};
const TYPE_FILTER_PRESET_BUTTONS = [
  ["filterPresetAllBtn", "all", "all game types"],
  ["filterPresetLiveBtn", "live", "live games only"],
  ["filterPresetDailyBtn", "daily", "daily games only"],
  ["filterPresetNoneBtn", "none", "no game types"],
];
const VALID_COLOR_MODES = new Set(["type", "outcome", "both"]);
const COLOR_MODE_BUTTONS = [
  ["colorModeTypeBtn", "type"],
  ["colorModeBothBtn", "both"],
  ["colorModeOutcomeBtn", "outcome"],
];
const COLOR_MODE_LABELS = {
  type: "Off (game type colors only)",
  both: "Top cap (game type with outcome top cap)",
  outcome: "Full color (colored by outcome)",
};
const HOLIDAY_CACHE_PREFIX = "chess_time_holidays:v1:";
const HOLIDAY_FETCH_TIMEOUT_MS = 10000;
const HOLIDAY_FALLBACK_RETRY_MS = 60000; // retry the live API this long after an offline fallback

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
  { id: "GB-ENG", label: "United Kingdom — England & Wales", shortLabel: "UK · Eng/Wales", countryCode: "GB", subdivision: "GB-ENG", extraSubdivisions: ["GB-WLS"] },
  { id: "GB-SCT", label: "United Kingdom — Scotland", shortLabel: "UK · Scotland", countryCode: "GB", subdivision: "GB-SCT" },
  { id: "GB-NIR", label: "United Kingdom — Northern Ireland", shortLabel: "UK · N. Ireland", countryCode: "GB", subdivision: "GB-NIR" },
  { id: "US", label: "United States", shortLabel: "US", countryCode: "US", subdivision: null },
];

let sessionArchives = null; // oldest -> newest
let sessionGames = [];
let sessionActivities = [];
let sessionArchivesLoaded = 0;
let sessionUsername = "";
let sessionGeneration = 0;
let sessionOngoingError = null;
let sessionActivitiesError = null;
let sessionActivitiesFetched = false;

let activeTypeFilters = { ...TYPE_FILTER_PRESETS.all };
let selectedColorMode = "both";
let selectedHolidayRegion = "";
let holidayGeneration = 0;
const holidayYearCache = new Map(); // "${countryCode}:${year}" -> validated live Nager.Date entries
const holidayFallbackCache = new Map(); // "${countryCode}:${year}" -> { entries, createdAt } (offline calendar)
const holidayInflight = new Map(); // "${countryCode}:${year}" -> Promise<{entries, usedFallback}>
let dayIntervalsMemo = null; // cached buildDayIntervals result for the last games/activities/options call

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

function cleanHolidayText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function formatHolidayDisplayName(entry) {
  const name = cleanHolidayText(entry && entry.name);
  const localName = cleanHolidayText(entry && entry.localName);
  if (name && localName && localName.toLowerCase() !== name.toLowerCase()) {
    return `${name} (${localName})`;
  }
  return name || localName || "Public holiday";
}

// Keep only well-formed Nager.Date entries, normalizing optional fields so later code never throws on
// unexpected payload shapes. Returns null when the payload itself is not an array.
function sanitizeHolidayEntries(data) {
  if (!Array.isArray(data)) return null;
  const out = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    if (typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) continue;
    out.push({
      date: entry.date,
      name: cleanHolidayText(entry.name),
      localName: cleanHolidayText(entry.localName),
      global: entry.global === true,
      counties: Array.isArray(entry.counties) ? entry.counties.filter((c) => typeof c === "string") : null,
      types: Array.isArray(entry.types) ? entry.types.filter((t) => typeof t === "string") : null,
    });
  }
  if (data.length > 0 && out.length === 0) return null;
  return out;
}

function getRegionSubdivisions(region) {
  if (!region || !region.subdivision) return [];
  return [region.subdivision].concat(Array.isArray(region.extraSubdivisions) ? region.extraSubdivisions : []);
}

// Filter Nager.Date PublicHolidays entries for a given region into Map<YYYY-MM-DD, label>.
function extractRegionHolidays(entries, region) {
  const map = new Map();
  if (!Array.isArray(entries) || !region) return map;
  const subdivisions = getRegionSubdivisions(region);
  const namesByDate = new Map(); // date -> Set of lower-cased base names already merged
  for (const entry of entries) {
    if (!entry || typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) continue;
    const types = Array.isArray(entry.types) && entry.types.length > 0 ? entry.types : ["Public"];
    if (!types.includes("Public") && !types.includes("Bank")) continue;

    const counties = Array.isArray(entry.counties) ? entry.counties : [];
    const matchesScope = entry.global === true ||
      (subdivisions.length > 0 && subdivisions.some((s) => counties.includes(s)));
    if (!matchesScope) continue;

    const display = formatHolidayDisplayName(entry);
    const baseName = (cleanHolidayText(entry.name) || cleanHolidayText(entry.localName) || display).toLowerCase();
    if (!map.has(entry.date)) {
      map.set(entry.date, display);
      namesByDate.set(entry.date, new Set([baseName]));
    } else if (!namesByDate.get(entry.date).has(baseName)) {
      namesByDate.get(entry.date).add(baseName);
      map.set(entry.date, `${map.get(entry.date)} / ${display}`);
    }
  }
  return map;
}

function holidayCacheKey(countryCode, year) {
  return `${countryCode}:${year}`;
}

// Returns validated live entries for a country/year, or null. Corrupt sessionStorage values are evicted.
function readCachedHolidayYear(countryCode, year) {
  const cacheKey = holidayCacheKey(countryCode, year);
  if (holidayYearCache.has(cacheKey)) {
    return holidayYearCache.get(cacheKey);
  }
  const storage = getSafeHolidaySessionStorage();
  if (!storage) return null;
  const storageKey = HOLIDAY_CACHE_PREFIX + cacheKey;
  let raw;
  try {
    raw = storage.getItem(storageKey);
  } catch (_e) {
    return null;
  }
  if (!raw) return null;
  let entries;
  try {
    entries = sanitizeHolidayEntries(JSON.parse(raw));
  } catch (_e) {
    entries = null;
  }
  if (!entries || entries.length === 0) {
    try {
      storage.removeItem(storageKey);
    } catch (_e) {
      // Ignore storage errors
    }
    return null;
  }
  holidayYearCache.set(cacheKey, entries);
  return entries;
}

function evictHolidayStorageEntries(storage) {
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(HOLIDAY_CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch (_e) {
    // Ignore storage errors
  }
}

function writeCachedHolidayYear(countryCode, year, entries) {
  const cacheKey = holidayCacheKey(countryCode, year);
  holidayYearCache.set(cacheKey, entries);
  // Empty payloads stay memory-only so a transient upstream glitch is not persisted for the session.
  if (entries.length === 0) return;
  const storage = getSafeHolidaySessionStorage();
  if (!storage) return;
  const storageKey = HOLIDAY_CACHE_PREFIX + cacheKey;
  const value = JSON.stringify(entries);
  try {
    storage.setItem(storageKey, value);
  } catch (_e) {
    // Likely QuotaExceededError (sessionStorage is shared with archive caches): drop older holiday
    // entries and retry once; the in-memory cache still serves this session either way.
    evictHolidayStorageEntries(storage);
    try {
      storage.setItem(storageKey, value);
    } catch (_e2) {
      // Ignore quota or disabled storage errors
    }
  }
}

// Returns { entries, usedFallback } from live or offline caches without touching the network, or null.
function getHolidayYearRecord(countryCode, year) {
  const live = readCachedHolidayYear(countryCode, year);
  if (live) return { entries: live, usedFallback: false };
  const fallback = holidayFallbackCache.get(holidayCacheKey(countryCode, year));
  if (fallback) return { entries: fallback.entries, usedFallback: true };
  return null;
}

async function fetchHolidayJson(url) {
  const controller = typeof AbortController === "function" && typeof setTimeout === "function"
    ? new AbortController()
    : null;
  const timer = controller ? setTimeout(() => controller.abort(), HOLIDAY_FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res || !res.ok) {
      throw new Error(`HTTP ${res ? res.status : 0}`);
    }
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchHolidayYearEntries(countryCode, year) {
  const cacheKey = holidayCacheKey(countryCode, year);
  const live = readCachedHolidayYear(countryCode, year);
  if (live) return { entries: live, usedFallback: false };

  // A recent offline fallback is served as-is; once it is older than the backoff, retry the live API.
  const fallback = holidayFallbackCache.get(cacheKey);
  if (fallback && Date.now() - fallback.createdAt < HOLIDAY_FALLBACK_RETRY_MS) {
    return { entries: fallback.entries, usedFallback: true };
  }

  if (holidayInflight.has(cacheKey)) {
    return holidayInflight.get(cacheKey);
  }

  const request = (async () => {
    try {
      const url = `https://date.nager.at/api/v3/PublicHolidays/${encodeURIComponent(String(year))}/${encodeURIComponent(countryCode)}`;
      const entries = sanitizeHolidayEntries(await fetchHolidayJson(url));
      if (!entries) {
        throw new Error("Invalid holiday payload");
      }
      writeCachedHolidayYear(countryCode, year, entries);
      holidayFallbackCache.delete(cacheKey);
      return { entries, usedFallback: false };
    } catch (err) {
      if (countryCode === "CH") {
        const entries = computeSwissHolidaysFallback(year);
        holidayFallbackCache.set(cacheKey, { entries, createdAt: Date.now() });
        return { entries, usedFallback: true };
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
    const record = getHolidayYearRecord(region.countryCode, year);
    if (!record) continue;
    for (const [dateKey, name] of extractRegionHolidays(record.entries, region)) {
      combined.set(dateKey, name);
    }
  }
  return combined;
}

// Format a sorted list of years, collapsing only consecutive runs: [2024, 2025, 2027] -> "2024–2025, 2027".
function formatYearList(years) {
  const parts = [];
  let i = 0;
  while (i < years.length) {
    let j = i;
    while (j + 1 < years.length && years[j + 1] === years[j] + 1) j++;
    parts.push(i === j ? String(years[i]) : `${years[i]}–${years[j]}`);
    i = j + 1;
  }
  return parts.join(", ");
}

// Timestamps (Unix seconds) of the user's moves in a daily game, reconstructed
// by accumulating per-move durations from the game start (see computeDurations).
// Chess.com freezes daily clocks during vacation, so cumulative (initial - clk)
// omits vacation pauses (shifting post-vacation timestamps earlier); if total
// durations overshoot end - start, scale proportionally instead of stacking on end.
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
  const ongoing = isOngoingGame(game);
  const moves = computeDurations(
    parseMovesWithClocks(pgn),
    initial,
    increment,
    ongoing ? { isOngoingDaily: true } : { isDaily: true }
  );
  const validMoves = [];
  let totalMoveDur = 0;
  for (const m of moves) {
    if (!Number.isFinite(m.duration)) break;
    validMoves.push(m);
    totalMoveDur += Math.max(0, m.duration);
  }
  const scale =
    end != null && end > start && totalMoveDur > end - start
      ? (end - start) / totalMoveDur
      : 1;
  const times = [];
  let t = start;
  for (const m of validMoves) {
    t += Math.max(0, m.duration) * scale;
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

function getArchiveMonthStartTs(archiveUrl) {
  if (typeof archiveUrl !== "string") return null;
  const m = archiveUrl.trim().match(/\/games\/(\d{4})\/(\d{2})\/?$/i);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  if (!Number.isFinite(year) || month < 1 || month > 12) return null;
  return Math.floor(Date.UTC(year, month - 1, 1) / 1000) - DAY_SECONDS;
}

function resolveTypeFilters(opts) {
  const options = opts || {};
  const source = options.typeFilters && typeof options.typeFilters === "object"
    ? options.typeFilters
    : activeTypeFilters;
  const resolved = {};
  for (const key of TYPE_FILTER_KEYS) {
    resolved[key] = source[key] !== undefined ? Boolean(source[key]) : Boolean(activeTypeFilters[key]);
  }
  if (options.includeBots !== undefined) {
    resolved.bot = Boolean(options.includeBots);
  }
  if (options.includeActivities !== undefined) {
    const enabled = Boolean(options.includeActivities);
    resolved.puzzle = enabled;
    resolved.other = enabled;
  }
  return resolved;
}

function getTypeFiltersKey(filters) {
  const f = filters || activeTypeFilters;
  return TYPE_FILTER_KEYS.map((k) => (f[k] ? "1" : "0")).join("");
}

function isGameVisible(game, filters) {
  if (!game || typeof game !== "object") return false;
  const f = filters || activeTypeFilters;
  if (isBotGame(game)) return Boolean(f.bot);
  const tc = String(game.time_class || "").toLowerCase();
  if (tc === "daily") return Boolean(f.daily);
  if (tc === "bullet") return Boolean(f.bullet);
  if (tc === "blitz") return Boolean(f.blitz);
  if (tc === "rapid") return Boolean(f.rapid);
  return Boolean(f.bullet || f.blitz || f.rapid);
}

function isActivityVisible(activity, filters) {
  if (!activity || typeof activity !== "object") return false;
  const f = filters || activeTypeFilters;
  return activity.category === "puzzle" ? Boolean(f.puzzle) : Boolean(f.other);
}

function areAnyActivitiesEnabled(filters) {
  const f = filters || activeTypeFilters;
  return Boolean(f.puzzle || f.other);
}

// Compute the earliest timestamp that should be shown for non-game activities.
// Returns null when all archives are loaded (or no archives exist) so all activities show.
function getLoadedWindowStartTs(archives, archivesLoaded, games, filters) {
  if (!Array.isArray(archives) || archivesLoaded <= 0 || archivesLoaded >= archives.length) {
    return null;
  }
  const f = filters || activeTypeFilters;
  let earliest = getArchiveMonthStartTs(archives[archives.length - archivesLoaded]);
  if (Array.isArray(games)) {
    for (const g of games) {
      if (!g || typeof g !== "object") continue;
      if (!isGameVisible(g, f)) continue;
      for (const ts of [getGameStartTime(g), getGameEndTime(g), g.last_activity]) {
        if (Number.isFinite(ts) && ts > 0 && (earliest == null || ts < earliest)) {
          earliest = ts;
        }
      }
    }
  }
  return earliest;
}

function filterActivitiesForWindow(activities, windowStartTs, filters) {
  const f = filters || activeTypeFilters;
  if (!areAnyActivitiesEnabled(f) || !Array.isArray(activities)) return [];
  return activities.filter(
    (a) =>
      isActivityVisible(a, f) &&
      Number.isFinite(a.timestamp) &&
      a.timestamp > 0 &&
      (windowStartTs == null || a.timestamp >= windowStartTs)
  );
}

function formatBotGameLabel(game) {
  const event = getPgnTag((game && game.pgn) || "", "Event") || "";
  const prefix = /^Play vs Coach\b/i.test(event) ? "Coach" : "Bot";
  const tc = game && game.time_class ? String(game.time_class).toLowerCase() : "";
  return tc ? `${prefix} (${tc})` : `${prefix} game`;
}

// Returns Map<dayKey, {date, intervals: [{from, to, kind, label, ts, moveTs, game, activity, isBot, isPoint}]}> where
// from/to are local wall-clock seconds. Multi-day intervals crossing midnight or an offset change are split.
function buildDayIntervals(games, username, activities, opts) {
  const options = opts || {};
  const filters = resolveTypeFilters(options);
  const windowStartTs = options.windowStartTs !== undefined ? options.windowStartTs : null;

  const days = new Map();
  function ensureDay(dayStart) {
    const key = formatIsoDateParts(dayStart.getFullYear(), dayStart.getMonth() + 1, dayStart.getDate());
    if (!days.has(key)) days.set(key, { date: dayStart, intervals: [] });
    return days.get(key);
  }
  function add(startTs, endTs, kind, label, moveTs, game, extra) {
    const isBot = Boolean(extra && extra.isBot);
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
      const from = localTimeSeconds(cur);
      ensureDay(dayStart).intervals.push({
        from,
        to: from + segEnd - cur,
        kind,
        label,
        ts: cur,
        moveTs,
        game,
        activity: null,
        isBot,
        isPoint: false,
      });
      cur = segEnd;
    }
  }
  // Point markers stay clamped to their own local calendar day so a 23:59 event never creates a phantom row.
  function addPoint(ts, kind, label, game, activity, extra) {
    if (!Number.isFinite(ts) || ts <= 0) return;
    const dayStart = startOfLocalDay(ts);
    const center = localTimeSeconds(ts);
    const from = Math.max(0, center - MOVE_MARK_SECONDS / 2);
    const to = Math.min(DAY_SECONDS, center + MOVE_MARK_SECONDS / 2);
    ensureDay(dayStart).intervals.push({
      from,
      to: to > from ? to : Math.min(DAY_SECONDS, from + 1),
      kind,
      label,
      ts,
      moveTs: ts,
      game: game || null,
      activity: activity || null,
      isBot: Boolean(extra && extra.isBot),
      isPoint: true,
    });
  }

  for (const g of games || []) {
    if (!g || typeof g !== "object") continue;
    if (!isGameVisible(g, filters)) continue;
    const bot = isBotGame(g);
    const ongoing = isOngoingGame(g);
    const end = ongoing
      ? (Number.isFinite(g.last_activity) ? g.last_activity : null)
      : getGameEndTime(g);
    if (g.time_class === "daily") {
      const start = getGameStartTime(g);
      const moveTimes = getMyDailyMoveTimes(g, username, start, end);
      for (const t of moveTimes) {
        add(
          t - MOVE_MARK_SECONDS / 2,
          t + MOVE_MARK_SECONDS / 2,
          "move",
          bot ? "Daily bot move" : "Daily move",
          t,
          g,
          { isBot: bot }
        );
      }
      if (moveTimes.length === 0 && bot && end != null) {
        addPoint(end, "bot", formatBotGameLabel(g), g, null, { isBot: true });
      }
    } else {
      const start = getGameStartTime(g);
      if (start != null && end != null && start < end) {
        add(
          start,
          end,
          bot ? "bot" : "game",
          bot ? formatBotGameLabel(g) : (g.time_class || "live"),
          null,
          g,
          { isBot: bot }
        );
      } else if (bot && end != null) {
        addPoint(end, "bot", formatBotGameLabel(g), g, null, { isBot: true });
      }
    }
  }

  if (areAnyActivitiesEnabled(filters) && Array.isArray(activities)) {
    for (const act of activities) {
      if (!isActivityVisible(act, filters)) continue;
      if (!Number.isFinite(act.timestamp) || act.timestamp <= 0) continue;
      if (windowStartTs != null && act.timestamp < windowStartTs) continue;
      addPoint(act.timestamp, "activity", act.label || "Activity", null, act, null);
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

// Format seconds since local midnight as HH:MM; preserves 24:00 for intervals ending at midnight
// and clamps non-end timestamps at 23:59 so 23:59:30–23:59:59 do not wrap to 00:00.
function fmtTod(secs, isEnd) {
  const m = isEnd ? Math.round(secs / 60) : Math.min(24 * 60 - 1, Math.round(secs / 60));
  if (isEnd && m >= 24 * 60) return "24:00";
  const clamped = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
  return String(Math.floor(clamped / 60)).padStart(2, "0") + ":" + String(clamped % 60).padStart(2, "0");
}

function appendVariantToLabel(label, game) {
  const variant = game && typeof getVariantLabel === "function" ? getVariantLabel(game.rules) : null;
  if (!variant) return label;
  const openParen = label.endsWith(")") ? label.lastIndexOf("(") : -1;
  if (openParen >= 0) {
    return `${label.slice(0, -1)}, ${variant})`;
  }
  return `${label} (${variant})`;
}

function buildMarkerDescription(iv, username, precomputed) {
  if (iv.kind === "activity") {
    const timeStr = fmtTod(localTimeSeconds(iv.moveTs), false);
    const detail = iv.activity && iv.activity.detail ? ` (${iv.activity.detail})` : "";
    return `${iv.label} ~${timeStr}${detail}`;
  }
  const ongoing = precomputed && precomputed.ongoing !== undefined
    ? Boolean(precomputed.ongoing)
    : Boolean(iv.game && isOngoingGame(iv.game));
  const labelWithVariant = appendVariantToLabel(iv.label, iv.game);
  let base;
  if (iv.kind === "move") {
    base = `${labelWithVariant} ~${fmtTod(localTimeSeconds(iv.moveTs), false)}`;
  } else {
    base = iv.isPoint
      ? `${labelWithVariant} ~${fmtTod(localTimeSeconds(iv.moveTs), false)}`
      : `${labelWithVariant}: ${fmtTod(iv.from, false)}–${fmtTod(iv.to, true)}`;
  }
  if (!iv.game) return base;
  const perspective = getGamePerspective(iv.game, username);
  if (!perspective.myColor) return ongoing ? `${base} (ongoing)` : base;
  const outcome = precomputed && precomputed.outcome !== undefined
    ? precomputed.outcome
    : (ongoing ? "ongoing" : getOutcomeClass(iv.game, username));
  const outcomeText = outcome !== "unknown" ? `, ${outcome}` : "";
  return `${base} (vs ${perspective.opponent}${outcomeText})`;
}

function getMarkerClassName(iv) {
  if (iv.kind === "activity") {
    return iv.activity && iv.activity.category === "puzzle"
      ? "tod-activity tod-activity-puzzle"
      : "tod-activity tod-activity-other";
  }
  if (iv.kind === "move") {
    const classes = ["tod-move"];
    if (iv.isBot) classes.push("tod-move-bot");
    if (iv.game && isOngoingGame(iv.game)) classes.push("tod-move-ongoing");
    return classes.join(" ");
  }
  if (iv.kind === "bot") {
    const classes = ["tod-block", "tod-block-bot"];
    if (iv.game && isOngoingGame(iv.game)) classes.push("tod-block-ongoing");
    return classes.join(" ");
  }
  const tc = String((iv.game && iv.game.time_class) || iv.label || "").toLowerCase();
  if (tc === "bullet" || tc === "blitz" || tc === "rapid") {
    return `tod-block tod-block-${tc}`;
  }
  return "tod-block";
}

function getEffectiveColorMode() {
  return selectedColorMode;
}

function getMarkerOutcome(iv, username, ongoing) {
  if (!iv || iv.kind === "activity" || !iv.game) return null;
  const isOngoing = ongoing !== undefined ? Boolean(ongoing) : isOngoingGame(iv.game);
  if (isOngoing) return "ongoing";
  return getOutcomeClass(iv.game, username) || "unknown";
}

function matchesPreset(presetKey) {
  const preset = TYPE_FILTER_PRESETS[presetKey];
  if (!preset) return false;
  return TYPE_FILTER_KEYS.every((k) => Boolean(activeTypeFilters[k]) === Boolean(preset[k]));
}

function syncFilterUI() {
  for (const [id, key] of TYPE_FILTER_BUTTONS) {
    const btn = el(id);
    if (!btn || typeof btn.setAttribute !== "function") continue;
    btn.setAttribute("aria-pressed", activeTypeFilters[key] ? "true" : "false");
  }
  for (const [id, presetKey] of TYPE_FILTER_PRESET_BUTTONS) {
    const btn = el(id);
    if (!btn || !btn.classList || typeof btn.classList.toggle !== "function") continue;
    btn.classList.toggle("is-active", matchesPreset(presetKey));
  }
}

function syncColorModeUI() {
  const mode = getEffectiveColorMode();
  const controls = el("todControls");
  if (controls && controls.classList && typeof controls.classList.toggle === "function") {
    controls.classList.toggle("tod-mode-outcome", mode === "outcome");
  }

  for (const [id, btnMode] of COLOR_MODE_BUTTONS) {
    const btn = el(id);
    if (!btn) continue;
    const isActive = mode === btnMode;
    if (typeof btn.setAttribute === "function") {
      btn.setAttribute("aria-checked", isActive ? "true" : "false");
    }
    btn.tabIndex = isActive ? 0 : -1;
  }

  const chart = el("todChart");
  if (chart && chart.classList && typeof chart.classList.toggle === "function") {
    chart.classList.toggle("tod-mode-type", mode === "type");
    chart.classList.toggle("tod-mode-outcome", mode === "outcome");
    chart.classList.toggle("tod-mode-both", mode === "both");
  }

  const showOngoingDaily = mode !== "outcome" && Boolean(activeTypeFilters.daily);
  const showOutcomesSolid = mode === "outcome";
  const showOutcomeCaps = mode === "both";

  const ongoingDailyLegend = el("legendOngoingDaily");
  if (ongoingDailyLegend && ongoingDailyLegend.style) {
    ongoingDailyLegend.style.display = showOngoingDaily ? "" : "none";
  }
  const ongoingDailySep = el("legendOngoingDailySep");
  if (ongoingDailySep && ongoingDailySep.style) {
    ongoingDailySep.style.display = showOngoingDaily && showOutcomeCaps ? "" : "none";
  }
  const solidLegend = el("legendOutcomesSolid");
  if (solidLegend && solidLegend.style) {
    solidLegend.style.display = showOutcomesSolid ? "" : "none";
  }
  const solidPuzzle = el("legendOutcomesPuzzle");
  if (solidPuzzle && solidPuzzle.style) {
    solidPuzzle.style.display = activeTypeFilters.puzzle ? "" : "none";
  }
  const solidOther = el("legendOutcomesOther");
  if (solidOther && solidOther.style) {
    solidOther.style.display = activeTypeFilters.other ? "" : "none";
  }
  const capsLegend = el("legendOutcomeCaps");
  if (capsLegend && capsLegend.style) {
    capsLegend.style.display = showOutcomeCaps ? "" : "none";
  }
  const dayTypesSep = el("legendDayTypesSep");
  if (dayTypesSep && dayTypesSep.style) {
    dayTypesSep.style.display = showOngoingDaily || showOutcomesSolid || showOutcomeCaps ? "" : "none";
  }
}

function readStorageItem(storage, key) {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch (_e) {
    return null;
  }
}

function saveStringPreference(key, val) {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(key, String(val));
  } catch (_e) {
    // Ignore storage write errors
  }
}

function removeStorageItem(key) {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch (_e) {
    // Ignore storage removal errors
  }
}

function saveTypeFilters() {
  saveStringPreference(TYPE_FILTERS_STORAGE_KEY, JSON.stringify(activeTypeFilters));
}

function setFilterAnnouncement(message) {
  const announce = el("filterAnnounce");
  if (announce) announce.textContent = message || "";
}

function setColorModeAnnouncement(message) {
  const announce = el("colorModeAnnounce");
  if (announce) announce.textContent = message || "";
}

function setColorMode(mode) {
  if (!VALID_COLOR_MODES.has(mode) || selectedColorMode === mode) return;
  selectedColorMode = mode;
  saveStringPreference(COLOR_MODE_STORAGE_KEY, mode);
  // Clear legacy Settings flag once the user chooses a mode on-page so reloads respect their choice.
  removeStorageItem(SHOW_OUTCOMES_STORAGE_KEY);
  syncColorModeUI();
  setColorModeAnnouncement(`Game outcome display set to ${COLOR_MODE_LABELS[mode]}.`);
}

function hideTooltip(tip) {
  if (tip) tip.style.display = "none";
}

function attachTooltipEvents(target, tip, tipText) {
  target.addEventListener("focus", () => {
    const rect = target.getBoundingClientRect();
    tip.textContent = tipText;
    positionTooltip(tip, rect.left, rect.bottom, 12, 12);
  });
  target.addEventListener("blur", () => {
    hideTooltip(tip);
  });
  target.addEventListener("mousemove", (e) => {
    tip.textContent = tipText;
    positionTooltip(tip, e.clientX, e.clientY, 12, 12);
  });
  target.addEventListener("mouseleave", () => {
    if (document.activeElement !== target) hideTooltip(tip);
  });
}

// Memoized wrapper: renderChart and the holiday loader share one buildDayIntervals pass per inputs tuple.
function getDayIntervals(games, username, activities, opts) {
  const options = opts || {};
  const actList = Array.isArray(activities) ? activities : null;
  const filters = resolveTypeFilters(options);
  const filterKey = getTypeFiltersKey(filters);
  const windowStartTs = options.windowStartTs !== undefined ? options.windowStartTs : null;

  if (
    dayIntervalsMemo &&
    dayIntervalsMemo.games === games &&
    dayIntervalsMemo.username === username &&
    dayIntervalsMemo.activities === actList &&
    dayIntervalsMemo.filterKey === filterKey &&
    dayIntervalsMemo.windowStartTs === windowStartTs
  ) {
    return dayIntervalsMemo;
  }
  const days = buildDayIntervals(games, username, actList || [], {
    typeFilters: filters,
    windowStartTs,
  });
  dayIntervalsMemo = {
    games,
    username,
    activities: actList,
    filterKey,
    windowStartTs,
    days,
    years: getYearsFromDayKeys(days.keys()),
  };
  return dayIntervalsMemo;
}

function renderChart(games, username, activities, opts) {
  const chart = el("todChart");
  const empty = el("tod-empty");
  const tip = el("todTooltip");
  hideTooltip(tip);
  syncFilterUI();
  syncColorModeUI();

  const { days, years } = getDayIntervals(games, username, activities, opts);
  if (days.size === 0) {
    chart.innerHTML = "";
    chart.style.display = "none";
    const hasLoadedItems =
      (Array.isArray(games) && games.length > 0) ||
      (Array.isArray(activities) && activities.length > 0);
    const filters = resolveTypeFilters(opts);
    const filtersActive = TYPE_FILTER_KEYS.some((k) => !filters[k]);
    empty.textContent = hasLoadedItems && filtersActive
      ? "All loaded games or activities are hidden by the active filters."
      : "No games or activities found in loaded archives or profile data.";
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
      // role="note" (not a bare generic <div>) with the holiday name as visually hidden text, so
      // screen readers announce it; the custom tooltip replaces a native title to avoid double tooltips.
      label.tabIndex = 0;
      label.setAttribute("role", "note");
      label.setAttribute("data-holiday", holidayName);
      const hidden = document.createElement("span");
      hidden.className = "tod-visually-hidden";
      hidden.textContent = ` — Public holiday: ${holidayName}`;
      label.appendChild(hidden);
      attachTooltipEvents(label, tip, `${formattedDate}\nPublic holiday: ${holidayName}`);
    }

    // Stagger overlapping activity markers into two vertical slots so co-located pills stay clickable.
    const activitySlots = new Map();
    const activityItems = intervals
      .filter((iv) => iv.kind === "activity")
      .sort((a, b) => a.from - b.from);
    const overlapping = new Set();
    for (let i = 0; i < activityItems.length; i++) {
      for (let j = i + 1; j < activityItems.length; j++) {
        if (Math.abs(activityItems[i].ts - activityItems[j].ts) < 900) {
          overlapping.add(activityItems[i]);
          overlapping.add(activityItems[j]);
        }
      }
    }
    let slotCursor = 0;
    for (const item of activityItems) {
      if (overlapping.has(item)) {
        activitySlots.set(item, slotCursor % 2);
        slotCursor++;
      }
    }

    const track = document.createElement("div");
    track.className = "tod-track";
    for (const iv of intervals) {
      const isActivity = iv.kind === "activity";
      const ongoing = Boolean(iv.game && isOngoingGame(iv.game));
      const reviewUrl = !isActivity && !ongoing && iv.game ? buildGameReviewUrl(iv.game, username) : null;
      const externalUrl = isActivity
        ? (iv.activity ? sanitizeChessComUrl(iv.activity.url) : null)
        : (ongoing && iv.game ? getGameUrl(iv.game) : null);
      const linkUrl = reviewUrl || externalUrl;
      const b = document.createElement(linkUrl ? "a" : "div");
      const markerClasses = [getMarkerClassName(iv)];
      if (isActivity) {
        if (iv.to >= DAY_SECONDS) markerClasses.push("tod-activity-right");
        if (activitySlots.has(iv)) markerClasses.push(`tod-activity-slot-${activitySlots.get(iv)}`);
      }
      b.className = markerClasses.join(" ");
      const outcome = getMarkerOutcome(iv, username, ongoing);
      if (outcome && typeof b.setAttribute === "function") {
        b.setAttribute("data-outcome", outcome);
      }
      b.style.left = (iv.from / DAY_SECONDS * 100) + "%";
      b.style.width = ((iv.to - iv.from) / DAY_SECONDS * 100) + "%";

      const text = buildMarkerDescription(iv, username, { ongoing, outcome });
      if (reviewUrl) {
        b.href = reviewUrl;
        b.setAttribute("aria-label", `${formattedDate}: ${text} — review move times`);
      } else if (externalUrl) {
        b.href = externalUrl;
        b.target = "_blank";
        b.rel = "noopener noreferrer";
        b.setAttribute("aria-label", `${formattedDate}: ${text} — open on Chess.com`);
      } else {
        b.tabIndex = 0;
        b.setAttribute("role", "img");
        b.setAttribute("aria-label", `${formattedDate}: ${text}`);
      }

      const tipText = reviewUrl
        ? `${text}\nClick to review move times`
        : externalUrl
          ? `${text}\nClick to open on Chess.com`
          : text;
      attachTooltipEvents(b, tip, tipText);
      track.appendChild(b);
    }
    row.appendChild(label);
    row.appendChild(track);
    chart.appendChild(row);
  }
}

// state: "loaded" shows the swatch, "loading" shows it with a loading note, anything else hides it.
function updateHolidayLegend(state) {
  const item = el("holidayLegendItem");
  const label = el("holidayLegendLabel");
  if (!item || !label) return;
  const region = getHolidayRegion(selectedHolidayRegion);
  if (!region || (state !== "loaded" && state !== "loading")) {
    item.style.display = "none";
    label.textContent = "Public holiday";
  } else {
    item.style.display = "";
    label.textContent = state === "loading"
      ? `Public holiday (${region.shortLabel}, loading…)`
      : `Public holiday (${region.shortLabel})`;
  }
}

function isSettingsDialogOpen() {
  const dialog = el("settingsDialog");
  return Boolean(dialog && dialog.open);
}

function setHolidayStatus(message, isError) {
  setStatusMessage(el("holidayStatus"), message, isError);
  // The dialog's own live region is not announced once the dialog closes, so mirror results to an
  // off-dialog live region while it is closed.
  const announce = el("holidayAnnounce");
  if (announce) announce.textContent = isSettingsDialogOpen() ? "" : (message || "");
}

function getActiveWindowOptions() {
  return {
    windowStartTs: getLoadedWindowStartTs(sessionArchives, sessionArchivesLoaded, sessionGames),
  };
}

async function ensureHolidaysForActiveGames(opts) {
  const options = opts || {};
  const region = getHolidayRegion(selectedHolidayRegion);
  const generation = ++holidayGeneration;
  const gamesGeneration = sessionGeneration;
  const hasData = sessionGames.length > 0 || sessionActivities.length > 0;
  const canRender = () =>
    gamesGeneration === sessionGeneration && (sessionGames.length > 0 || sessionActivities.length > 0);

  if (!region) {
    updateHolidayLegend(null);
    setHolidayStatus("", false);
    if (options.rerender && hasData) {
      renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
    }
    return;
  }

  const years = hasData
    ? getDayIntervals(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions()).years
    : [new Date().getFullYear()];
  const effectiveYears = years.length > 0 ? years : [new Date().getFullYear()];
  const missingYears = effectiveYears.filter((yr) => !getHolidayYearRecord(region.countryCode, yr));
  const hadExpiredFallback = effectiveYears.some((yr) => {
    if (readCachedHolidayYear(region.countryCode, yr)) return false;
    const fb = holidayFallbackCache.get(holidayCacheKey(region.countryCode, yr));
    return Boolean(fb && Date.now() - fb.createdAt >= HOLIDAY_FALLBACK_RETRY_MS);
  });

  if (missingYears.length > 0) {
    updateHolidayLegend("loading");
    setHolidayStatus(`Loading public holidays for ${region.label}...`, false);
    // Re-render right away so the previous region's highlights don't linger under the new legend
    // while the network request is in flight (only already-cached years of the new region show).
    if (options.rerender && canRender()) {
      renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
    }
  }

  const results = await Promise.allSettled(
    effectiveYears.map((yr) => fetchHolidayYearEntries(region.countryCode, yr))
  );
  if (generation !== holidayGeneration) return;

  const loadedYears = [];
  const failedYears = [];
  let anyFallback = false;
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      loadedYears.push(effectiveYears[i]);
      if (r.value && r.value.usedFallback) anyFallback = true;
    } else {
      failedYears.push(effectiveYears[i]);
    }
  });

  if (loadedYears.length === 0) {
    updateHolidayLegend(null);
    setHolidayStatus(`Could not load public holidays for ${region.label}.`, true);
  } else {
    updateHolidayLegend("loaded");
    const count = getLoadedHolidaysForYears(loadedYears, region.id).size;
    const holidayWord = count === 1 ? "public holiday" : "public holidays";
    const fallbackNote = anyFallback ? " (offline calendar)" : "";
    const failedNote = failedYears.length > 0 ? ` Could not load ${formatYearList(failedYears)}.` : "";
    setHolidayStatus(
      `Loaded ${count} ${holidayWord} for ${region.label} (${formatYearList(loadedYears)})${fallbackNote}.${failedNote}`,
      failedYears.length > 0
    );
  }

  if (canRender() && (options.rerender || missingYears.length > 0 || hadExpiredFallback)) {
    renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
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

let settingsReturnFocus = null;

function handleFallbackDialogKeydown(e) {
  if (e && e.key === "Escape") closeSettingsDialog();
}

function openSettingsDialog() {
  const dialog = el("settingsDialog");
  if (!dialog) return;
  if (!dialog.open) {
    settingsReturnFocus = document.activeElement || null;
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      // Fallback for browsers without <dialog>: emulate modal semantics, focus, and Escape handling.
      dialog.open = true;
      dialog.style.display = "block";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      if (typeof document.addEventListener === "function") {
        document.addEventListener("keydown", handleFallbackDialogKeydown);
      }
      const select = el("holidayCountrySelect");
      if (select && typeof select.focus === "function") select.focus();
    }
  }
  const announce = el("holidayAnnounce");
  if (announce) announce.textContent = "";
  // Load lazily: the holiday API is only contacted once the user has games or opens the settings.
  // Skip while a load is already in flight so we don't supersede a games-driven multi-year load.
  if (selectedHolidayRegion && holidayInflight.size === 0) {
    ensureHolidaysForActiveGames({ rerender: false });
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
    if (typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", handleFallbackDialogKeydown);
    }
    if (settingsReturnFocus && typeof settingsReturnFocus.focus === "function") {
      settingsReturnFocus.focus();
    }
  }
  settingsReturnFocus = null;
}

// Only treat clicks whose coordinates fall outside the dialog box as backdrop clicks, so text
// selections released outside or clicks on the dialog's own padding/scrollbar don't close it.
function isBackdropClick(dialog, e) {
  if (!e || e.target !== dialog) return false;
  if (typeof e.clientX !== "number" || typeof e.clientY !== "number") return true;
  const rect = dialog.getBoundingClientRect();
  const right = rect.right !== undefined ? rect.right : rect.left + rect.width;
  const top = rect.top !== undefined ? rect.top : rect.bottom - rect.height;
  return e.clientX < rect.left || e.clientX > right || e.clientY < top || e.clientY > rect.bottom;
}

async function lazyLoadSessionActivities() {
  if (!sessionUsername || sessionActivitiesFetched) return;
  const generation = sessionGeneration;
  sessionActivitiesFetched = true;
  setStatusMessage(el("status"), "Loading puzzles & profile activities...", false);
  const res = await loadPlayerActivities(fetch, sessionUsername);
  if (generation !== sessionGeneration) return;
  sessionActivities = res.activities || [];
  sessionActivitiesError = !res.ok
    ? (res.rateLimited ? "rate_limited" : "unavailable")
    : res.partialFailure
      ? "unavailable"
      : null;
  updateStatusText();
  renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
  if (selectedHolidayRegion) {
    ensureHolidaysForActiveGames({ rerender: false });
  }
}

function handleFilterChange(announcement) {
  syncFilterUI();
  syncColorModeUI();
  setFilterAnnouncement(announcement);
  const hasData = sessionGames.length > 0 || sessionActivities.length > 0;
  if (hasData) {
    updateStatusText();
    renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
  }
  if (areAnyActivitiesEnabled() && sessionUsername && !sessionActivitiesFetched && sessionActivities.length === 0) {
    lazyLoadSessionActivities();
  } else if (hasData && selectedHolidayRegion) {
    ensureHolidaysForActiveGames({ rerender: false });
  }
}

function toggleTypeFilter(key) {
  if (!TYPE_FILTER_KEYS.includes(key)) return;
  activeTypeFilters[key] = !activeTypeFilters[key];
  saveTypeFilters();
  const entry = TYPE_FILTER_BUTTONS.find((item) => item[1] === key);
  const label = entry ? entry[2] : key;
  handleFilterChange(`${label} ${activeTypeFilters[key] ? "shown" : "hidden"}.`);
}

function applyTypeFilterPreset(presetKey) {
  const preset = TYPE_FILTER_PRESETS[presetKey];
  if (!preset) return;
  activeTypeFilters = { ...preset };
  saveTypeFilters();
  const entry = TYPE_FILTER_PRESET_BUTTONS.find((item) => item[1] === presetKey);
  const label = entry ? entry[2] : presetKey;
  handleFilterChange(`Showing ${label}.`);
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
    const saved = readStorageItem(storage, HOLIDAY_REGION_STORAGE_KEY) || "";
    if (getHolidayRegion(saved)) {
      selectedHolidayRegion = saved;
    }

    const savedFiltersRaw = readStorageItem(storage, TYPE_FILTERS_STORAGE_KEY);
    let restoredFilters = false;
    if (savedFiltersRaw) {
      try {
        const parsed = JSON.parse(savedFiltersRaw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const nextFilters = { ...TYPE_FILTER_PRESETS.all };
          for (const key of TYPE_FILTER_KEYS) {
            if (typeof parsed[key] === "boolean") {
              nextFilters[key] = parsed[key];
            }
          }
          activeTypeFilters = nextFilters;
          restoredFilters = true;
        }
      } catch (_e) {
        // Fall through to legacy keys / defaults on corrupt JSON
      }
    }
    if (!restoredFilters) {
      if (readStorageItem(storage, INCLUDE_BOTS_STORAGE_KEY) === "false") {
        activeTypeFilters.bot = false;
      }
      if (readStorageItem(storage, INCLUDE_ACTIVITIES_STORAGE_KEY) === "false") {
        activeTypeFilters.puzzle = false;
        activeTypeFilters.other = false;
      }
    }

    const savedColorMode = readStorageItem(storage, COLOR_MODE_STORAGE_KEY);
    if (savedColorMode && VALID_COLOR_MODES.has(savedColorMode)) {
      selectedColorMode = savedColorMode;
    }
    if (readStorageItem(storage, SHOW_OUTCOMES_STORAGE_KEY) === "false") {
      selectedColorMode = "type";
    }
  }

  if (select) {
    select.value = selectedHolidayRegion;
    select.addEventListener("change", () => {
      setHolidayRegion(select.value);
    });
  }

  for (const [id, key] of TYPE_FILTER_BUTTONS) {
    const btn = el(id);
    if (!btn || typeof btn.addEventListener !== "function") continue;
    btn.addEventListener("click", () => {
      toggleTypeFilter(key);
    });
  }

  for (const [id, presetKey] of TYPE_FILTER_PRESET_BUTTONS) {
    const btn = el(id);
    if (!btn || typeof btn.addEventListener !== "function") continue;
    btn.addEventListener("click", () => {
      applyTypeFilterPreset(presetKey);
    });
  }

  COLOR_MODE_BUTTONS.forEach(([id, mode], index) => {
    const btn = el(id);
    if (!btn || typeof btn.addEventListener !== "function") return;
    btn.addEventListener("click", () => {
      setColorMode(mode);
    });
    btn.addEventListener("keydown", (e) => {
      if (!e || !e.key) return;
      let nextIndex = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        nextIndex = (index + 1) % COLOR_MODE_BUTTONS.length;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        nextIndex = (index - 1 + COLOR_MODE_BUTTONS.length) % COLOR_MODE_BUTTONS.length;
      } else if (e.key === "Home") {
        nextIndex = 0;
      } else if (e.key === "End") {
        nextIndex = COLOR_MODE_BUTTONS.length - 1;
      }
      if (nextIndex < 0) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      const [nextId, nextMode] = COLOR_MODE_BUTTONS[nextIndex];
      setColorMode(nextMode);
      const nextBtn = el(nextId);
      if (nextBtn && typeof nextBtn.focus === "function") nextBtn.focus();
    });
  });

  syncFilterUI();
  syncColorModeUI();
  updateHolidayLegend(null);

  el("settingsBtn").addEventListener("click", openSettingsDialog);
  el("closeSettingsBtn").addEventListener("click", closeSettingsDialog);
  el("doneSettingsBtn").addEventListener("click", closeSettingsDialog);

  const dialog = el("settingsDialog");
  if (dialog) {
    dialog.addEventListener("click", (e) => {
      if (isBackdropClick(dialog, e)) {
        closeSettingsDialog();
      }
    });
  }

  // WCAG 1.4.13: dismiss hover- or focus-triggered tooltips on Escape without moving pointer/focus.
  if (typeof document.addEventListener === "function") {
    document.addEventListener("keydown", (e) => {
      if (e && e.key === "Escape") hideTooltip(el("todTooltip"));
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
  const visibleGamesCount = sessionGames.filter((g) => isGameVisible(g)).length;
  const hiddenGamesCount = sessionGames.length - visibleGamesCount;
  const ongoingCount = sessionGames.filter(
    (g) => isOngoingGame(g) && isGameVisible(g)
  ).length;
  const windowStartTs = getLoadedWindowStartTs(sessionArchives, sessionArchivesLoaded, sessionGames);
  const allWindowActivitiesCount = filterActivitiesForWindow(
    sessionActivities,
    windowStartTs,
    TYPE_FILTER_PRESETS.all
  ).length;
  const visibleActivitiesCount = filterActivitiesForWindow(sessionActivities, windowStartTs).length;
  const hiddenActivitiesCount = allWindowActivitiesCount - visibleActivitiesCount;
  const totalHiddenCount = hiddenGamesCount + hiddenActivitiesCount;

  const noteParts = [];
  if (sessionOngoingError === "rate_limited") {
    noteParts.push("ongoing daily games skipped: rate limited");
  } else if (sessionOngoingError) {
    noteParts.push("ongoing daily games unavailable");
  }

  if (areAnyActivitiesEnabled() && sessionActivitiesError && sessionOngoingError !== "rate_limited") {
    const partialPrefix = sessionActivities.length > 0 ? "some " : "";
    if (sessionActivitiesError === "rate_limited") {
      noteParts.push(`${partialPrefix}profile activities skipped: rate limited`);
    } else {
      noteParts.push(`${partialPrefix}profile activities unavailable`);
    }
  }
  const note = noteParts.length > 0 ? ` (${noteParts.join("; ")})` : "";
  const hiddenNote = totalHiddenCount > 0 ? ` (${totalHiddenCount} hidden by filters)` : "";
  const actWord = visibleActivitiesCount === 1 ? "activity" : "activities";

  if (visibleGamesCount === 0 && visibleActivitiesCount > 0) {
    setStatusMessage(
      el("status"),
      `Loaded ${visibleActivitiesCount} Chess.com ${actWord}${hiddenNote}${note}.`,
      false
    );
    return;
  }

  if (ongoingCount > 0) {
    if (sessionArchivesLoaded > 0) {
      const actPart = visibleActivitiesCount > 0 ? ` and ${visibleActivitiesCount} ${actWord}` : "";
      setStatusMessage(
        el("status"),
        `Loaded ${visibleGamesCount} games (${ongoingCount} ongoing daily)${actPart} from ${sessionArchivesLoaded} ${archiveWord}${hiddenNote}${note}.`,
        false
      );
    } else {
      const gameWord = ongoingCount === 1 ? "game" : "games";
      const actPart = visibleActivitiesCount > 0 ? ` and ${visibleActivitiesCount} ${actWord}` : "";
      setStatusMessage(
        el("status"),
        `Loaded ${ongoingCount} ongoing daily ${gameWord}${actPart}${hiddenNote}${note}.`,
        false
      );
    }
    return;
  }
  const actPart = visibleActivitiesCount > 0 ? ` and ${visibleActivitiesCount} ${actWord}` : "";
  setStatusMessage(
    el("status"),
    `Loaded ${visibleGamesCount} games${actPart} from ${sessionArchivesLoaded} ${archiveWord}${hiddenNote}${note}.`,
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
  sessionActivities = [];
  sessionArchivesLoaded = 0;
  sessionOngoingError = null;
  sessionActivitiesError = null;
  sessionActivitiesFetched = false;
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

    let archiveGames = [];
    let archivesLoaded = 0;
    let droppedLatestArchive = false;
    let failedArchives = [];
    let rateLimited = false;

    if (archives && archives.length > 0) {
      const loaded = await loadRecentGamesFromArchives(archiveFetch, archives, {
        minGames: 0,
        minArchives: MIN_ARCHIVES_TO_LOAD,
        maxArchives: MAX_ARCHIVES_TO_LOAD,
        hasSyntheticCurrentMonth,
      });
      if (generation !== sessionGeneration) return;
      archiveGames = loaded.games;
      archivesLoaded = loaded.archivesLoaded;
      droppedLatestArchive = loaded.droppedLatestArchive;
      failedArchives = loaded.failedArchives;
      rateLimited = loaded.rateLimited;

      if (droppedLatestArchive) {
        archives.pop();
      }
    }

    let ongoingGames = [];
    let ongoingRes = null;
    if (!rateLimited) {
      setStatusMessage(el("status"), "Loading ongoing daily games...", false);
      ongoingRes = await loadOngoingDailyGames(fetch, cleanUser);
      if (generation !== sessionGeneration) return;
      ongoingGames = ongoingRes.games;
    }

    let activities = [];
    let activitiesRes = null;
    const anyRateLimited = rateLimited || Boolean(ongoingRes && ongoingRes.rateLimited);
    if (!anyRateLimited && areAnyActivitiesEnabled()) {
      setStatusMessage(el("status"), "Loading puzzles & profile activities...", false);
      activitiesRes = await loadPlayerActivities(fetch, cleanUser);
      if (generation !== sessionGeneration) return;
      activities = activitiesRes.activities || [];
      sessionActivitiesFetched = true;
    }

    const mergedGames = mergeGamesWithOngoing(archiveGames, ongoingGames);

    if (rateLimited && mergedGames.length === 0) {
      throw new Error(formatChessApiError(429, cleanUser, "archives"));
    }
    if (ongoingRes && !ongoingRes.ok && mergedGames.length === 0 && archivesLoaded === 0 && activities.length === 0) {
      throw new Error(
        ongoingRes.status
          ? formatChessApiError(ongoingRes.status, cleanUser, "current games")
          : "Network error while loading ongoing daily games."
      );
    }
    if (activitiesRes && !activitiesRes.ok && mergedGames.length === 0 && archivesLoaded === 0 && activities.length === 0) {
      throw new Error(
        activitiesRes.status
          ? formatChessApiError(activitiesRes.status, cleanUser, "profile activities")
          : "Network error while loading profile activities."
      );
    }
    if ((!archives || archives.length === 0) && mergedGames.length === 0 && activities.length === 0) {
      throw new Error("No archives found for user.");
    }
    if (
      failedArchives &&
      failedArchives.length > 0 &&
      mergedGames.length === 0 &&
      activities.length === 0 &&
      archivesLoaded === failedArchives.length
    ) {
      const firstStatus = failedArchives[0].status;
      throw new Error(
        firstStatus
          ? formatChessApiError(firstStatus, null, "archives")
          : "Network error while loading archives."
      );
    }

    sessionArchives = archives || [];
    sessionGames = mergedGames;
    sessionActivities = activities;
    sessionArchivesLoaded = archivesLoaded;
    sessionOngoingError = rateLimited
      ? "rate_limited"
      : ongoingRes && !ongoingRes.ok
        ? (ongoingRes.rateLimited ? "rate_limited" : "unavailable")
        : null;
    sessionActivitiesError = !areAnyActivitiesEnabled()
      ? null
      : anyRateLimited
        ? "rate_limited"
        : activitiesRes && !activitiesRes.ok
          ? (activitiesRes.rateLimited ? "rate_limited" : "unavailable")
          : activitiesRes && activitiesRes.partialFailure
            ? "unavailable"
            : null;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, cleanUser, sessionActivities, getActiveWindowOptions());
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
    const monthGames = data && Array.isArray(data.games) ? data.games : [];
    const existingArchived = sessionGames.filter((g) => !isOngoingGame(g));
    const existingOngoing = sessionGames.filter((g) => isOngoingGame(g));
    sessionGames = mergeGamesWithOngoing(existingArchived.concat(monthGames), existingOngoing);
    sessionArchivesLoaded++;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, sessionUsername, sessionActivities, getActiveWindowOptions());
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
  }
})();
