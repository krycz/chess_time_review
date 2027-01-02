const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const utils = require("./utils.js");
const source = fs.readFileSync(path.join(__dirname, "time_of_day.js"), "utf8");

function makeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] || null,
  };
}

function setupChart(overrides) {
  const opts = overrides || {};
  class Element {
    constructor(tagName) {
      this.tagName = (tagName || "div").toLowerCase();
      this.children = [];
      this.style = {};
      this.attributes = {};
      this.listeners = {};
      this.value = "";
      this.textContent = "";
      this.open = false;
      this.classList = {
        classes: new Set(),
        add: (cls) => { this.classList.classes.add(cls); },
        toggle: (cls, force) => {
          const shouldHave = force !== undefined ? Boolean(force) : !this.classList.classes.has(cls);
          if (shouldHave) this.classList.classes.add(cls);
          else this.classList.classes.delete(cls);
        },
        contains: (cls) => this.classList.classes.has(cls),
      };
    }
    set innerHTML(value) {
      this.children = value ? [new Element("div"), new Element("div")] : [];
    }
    get lastChild() {
      return this.children[this.children.length - 1];
    }
    appendChild(child) {
      this.children.push(child);
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    }
    getBoundingClientRect() {
      return { left: 100, bottom: 200, width: 80, height: 24 };
    }
    focus() {
      document.activeElement = this;
    }
  }
  const elements = {};
  const document = {
    createElement: (tag) => new Element(tag),
    querySelectorAll: () => [],
    activeElement: null,
    listeners: {},
    addEventListener(name, cb) {
      if (!this.listeners[name]) this.listeners[name] = [];
      this.listeners[name].push(cb);
    },
    removeEventListener(name, cb) {
      if (!this.listeners[name]) return;
      this.listeners[name] = this.listeners[name].filter((fn) => fn !== cb);
    },
  };
  const el = (id) => elements[id] || (elements[id] = new Element("div"));
  const localStorage = opts.localStorage || makeStorage();
  const sessionStorage = opts.sessionStorage || makeStorage();
  const context = {
    ...utils,
    document,
    el,
    localStorage,
    sessionStorage,
    fetch: opts.fetch || (() => Promise.resolve({ ok: true, status: 200, json: async () => ({}) })),
    URLSearchParams,
    window: { location: { search: "" }, innerWidth: 1000, innerHeight: 800 },
    isBotGame: () => false,
    getPgnTag: () => null,
    parseTimeControl: () => ({}),
    parseMovesWithClocks: () => [],
    computeDurations: () => [{ color: "w", duration: 1800 }],
    ...(opts.extraContext || {}),
  };
  vm.runInNewContext(source, context);
  return { context, document, el, localStorage, sessionStorage };
}

test("timeline markers render as accessible <a> links when linkable and role=img when non-linkable", () => {
  const { context, document, el } = setupChart();
  const start = new Date(2026, 0, 15, 10).getTime() / 1000;
  const date = new Date(start * 1000).toLocaleDateString(undefined, {
    weekday: "short", year: "numeric", month: "short", day: "numeric",
  });
  context.renderChart([
    {
      start_time: start,
      end_time: start + 3600,
      time_class: "blitz",
      url: "https://www.chess.com/game/live/12345",
      white: { username: "Alice", result: "win" },
      black: { username: "Bob", result: "resigned" },
    },
    {
      start_time: start + 7200,
      end_time: start + 9000,
      time_class: "daily",
      pgn: "moves",
      white: "Alice",
      black: "Carol",
    },
  ], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers).toHaveLength(2);

  // Live game has an ID -> rendered as native <a href="..."> link
  expect(markers[0].tagName).toBe("a");
  expect(markers[0].href).toBe("index.html?user=Alice&game=live%2F12345");
  expect(markers[0].attributes["aria-label"]).toBe(
    `${date}: blitz: 10:00–11:00 (vs Bob, win) — review move times`
  );

  // Daily game with end_time also receives an ID -> native <a> link
  expect(markers[1].tagName).toBe("a");
  expect(markers[1].attributes["aria-label"]).toContain(`${date}: Daily move ~12:30 (vs Carol)`);

  for (const marker of markers) {
    marker.focus();
    marker.listeners.focus();
    expect(el("todTooltip").style).toMatchObject({ display: "block", left: "112px", top: "212px" });
    marker.listeners.mouseleave();
    expect(el("todTooltip").style.display).toBe("block");
    marker.listeners.blur();
    expect(el("todTooltip").style.display).toBe("none");
  }

  document.activeElement = null;
  markers[0].listeners.mousemove({ clientX: 10, clientY: 20 });
  expect(el("todTooltip").style).toMatchObject({ display: "block", left: "22px", top: "32px" });
  markers[0].listeners.mouseleave();
  expect(el("todTooltip").style.display).toBe("none");
});

test("non-linkable markers fall back to focusable role=img and fmtTod formats 24:00 at day end", () => {
  const { context, el } = setupChart();
  const start = new Date(2026, 0, 15, 23, 30).getTime() / 1000;
  // Daily game without end_time / url / id -> buildGameReviewUrl returns null
  context.renderChart([
    { start_time: start, time_class: "daily", pgn: "moves", white: "Alice", black: "Bob" },
  ], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers[0].tagName).toBe("div");
  expect(markers[0].tabIndex).toBe(0);
  expect(markers[0].attributes.role).toBe("img");
  expect(context.fmtTod(86400, true)).toBe("24:00");
  expect(context.fmtTod(0, false)).toBe("00:00");
});

test("distinguishes weekdays vs. weekends on rows and bullet, blitz, and rapid classes on markers", () => {
  const { context, el } = setupChart();
  // 2026-01-15 is Thursday (weekday), 2026-01-17 is Saturday (weekend), 2026-01-18 is Sunday (weekend)
  const thu = new Date(2026, 0, 15, 9, 0).getTime() / 1000;
  const sat = new Date(2026, 0, 17, 14, 0).getTime() / 1000;
  const sun = new Date(2026, 0, 18, 18, 0).getTime() / 1000;

  context.renderChart([
    { start_time: thu, end_time: thu + 180, time_class: "bullet", id: "1" },
    { start_time: thu + 600, end_time: thu + 1200, time_class: "blitz", id: "2" },
    { start_time: sat, end_time: sat + 1800, time_class: "rapid", id: "3" },
    { start_time: sun, end_time: sun + 900, time_class: "standard", id: "4" },
  ], "Alice");

  // children[0] is axis; rows are sorted newest-first: Sun (1), Sat (2), Thu (3)
  const rows = el("todChart").children.slice(1);
  expect(rows).toHaveLength(3);
  expect(rows[0].className).toBe("tod-row tod-row-weekend");
  expect(rows[1].className).toBe("tod-row tod-row-weekend");
  expect(rows[2].className).toBe("tod-row tod-row-weekday");

  expect(rows[0].children[1].children[0].className).toBe("tod-block");
  expect(rows[1].children[1].children[0].className).toBe("tod-block tod-block-rapid");
  expect(rows[2].children[1].children[0].className).toBe("tod-block tod-block-bullet");
  expect(rows[2].children[1].children[1].className).toBe("tod-block tod-block-blitz");
});

test("settings dialog loads Swiss canton Zurich (CH-ZH) public holidays and highlights matching days", async () => {
  const swissPayload2026 = [
    { date: "2026-01-01", localName: "Neujahr", name: "New Year's Day", global: true, counties: null, types: ["Public"] },
    { date: "2026-01-02", localName: "Berchtoldstag", name: "St. Berchtold's Day", global: false, counties: ["CH-BE", "CH-VD"], types: ["Public"] },
    { date: "2026-05-01", localName: "Tag der Arbeit", name: "Labour Day", global: false, counties: ["CH-ZH", "CH-BS"], types: ["Public"] },
    { date: "2026-05-14", localName: "Auffahrt", name: "Ascension Day", global: true, counties: null, types: ["Public"] },
    { date: "2026-06-04", localName: "Fronleichnam", name: "Corpus Christi", global: false, counties: ["CH-LU", "CH-ZG"], types: ["Public"] },
    { date: "2026-09-20", localName: "Eidgenössischer Dank-, Buss- und Bettag", name: "Federal Day of Thanksgiving", global: false, counties: ["CH-ZH"], types: ["Observance"] },
    { date: "2026-12-26", localName: "Stephanstag", name: "St. Stephen's Day", global: false, counties: ["CH-ZH"], types: ["Public"] },
  ];
  const fetchMock = jest.fn(async (url) => {
    if (url === "https://date.nager.at/api/v3/PublicHolidays/2026/CH") {
      return { ok: true, status: 200, json: async () => swissPayload2026 };
    }
    throw new Error("Unexpected URL: " + url);
  });

  const { context, el, localStorage } = setupChart({ fetch: fetchMock });

  // Verify dropdown includes Swiss canton Zurich and major countries
  const optionValues = el("holidayCountrySelect").children.map((o) => o.value);
  expect(optionValues).toEqual(expect.arrayContaining(["", "CH-ZH", "CH", "US", "DE", "FR", "GB-ENG", "JP"]));

  // Open & close settings dialog
  el("settingsBtn").listeners.click();
  expect(el("settingsDialog").open).toBe(true);
  el("closeSettingsBtn").listeners.click();
  expect(el("settingsDialog").open).toBe(false);
  el("settingsBtn").listeners.click();
  el("settingsDialog").listeners.click({ target: el("settingsDialog") });
  expect(el("settingsDialog").open).toBe(false);

  // Populate active session games across Zurich holidays, a non-Zurich cantonal holiday, and an observance
  const tsLocal = (y, m, d) => new Date(y, m - 1, d, 11, 0).getTime() / 1000;
  const games = [
    { start_time: tsLocal(2026, 5, 1), end_time: tsLocal(2026, 5, 1) + 600, time_class: "blitz", id: "may1" }, // Fri Labour Day (CH-ZH)
    { start_time: tsLocal(2026, 5, 14), end_time: tsLocal(2026, 5, 14) + 600, time_class: "rapid", id: "may14" }, // Thu Ascension (global)
    { start_time: tsLocal(2026, 6, 4), end_time: tsLocal(2026, 6, 4) + 600, time_class: "blitz", id: "jun4" }, // Thu Corpus Christi (NOT CH-ZH)
    { start_time: tsLocal(2026, 9, 20), end_time: tsLocal(2026, 9, 20) + 600, time_class: "bullet", id: "sep20" }, // Sun Bettag (Observance only)
    { start_time: tsLocal(2026, 12, 26), end_time: tsLocal(2026, 12, 26) + 600, time_class: "blitz", id: "dec26" }, // Sat Stephanstag (CH-ZH)
  ];
  context.renderChart(games, "Alice");
  context.__games = games;
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games;");

  // Initially holidays are off
  expect(el("holidayLegendItem").style.display).toBe("none");

  // Select CH-ZH in settings
  await context.setHolidayRegion("CH-ZH");
  expect(localStorage.getItem("chess_time_tod_holiday_region")).toBe("CH-ZH");
  expect(el("holidayLegendItem").style.display).toBe("");
  expect(el("holidayLegendLabel").textContent).toBe("Public holiday (Zurich)");
  expect(el("holidayStatus").textContent).toBe(
    "Loaded 4 public holidays for Switzerland — Canton Zurich (2026)."
  );

  // Re-render games and inspect row classes (newest-first: Dec 26, Sep 20, Jun 4, May 14, May 1)
  context.renderChart(games, "Alice");
  const rows = el("todChart").children.slice(1);
  expect(rows).toHaveLength(5);

  expect(rows[0].className).toBe("tod-row tod-row-weekend tod-row-holiday"); // Sat Dec 26 Stephanstag
  expect(rows[0].children[0].attributes.title).toBeUndefined(); // custom tooltip only, no duplicate native title
  expect(rows[0].children[0].attributes.role).toBe("note");
  expect(rows[0].children[0].children[0].className).toBe("tod-visually-hidden");
  expect(rows[0].children[0].children[0].textContent).toBe(" — Public holiday: St. Stephen's Day (Stephanstag)");

  expect(rows[1].className).toBe("tod-row tod-row-weekend"); // Sun Sep 20 (Observance only, not Public)
  expect(rows[2].className).toBe("tod-row tod-row-weekday"); // Thu Jun 4 Corpus Christi (not in CH-ZH)
  expect(rows[3].className).toBe("tod-row tod-row-weekday tod-row-holiday"); // Thu May 14 Auffahrt
  expect(rows[4].className).toBe("tod-row tod-row-weekday tod-row-holiday"); // Fri May 1 Tag der Arbeit

  // Hovering holiday date label opens tooltip with holiday name
  rows[3].children[0].listeners.mousemove({ clientX: 40, clientY: 50 });
  expect(el("todTooltip").textContent).toContain("Public holiday: Ascension Day (Auffahrt)");

  // Turning holidays back off removes holiday highlighting and clears storage
  await context.setHolidayRegion("");
  expect(localStorage.getItem("chess_time_tod_holiday_region")).toBeNull();
  expect(el("holidayLegendItem").style.display).toBe("none");
  context.renderChart(games, "Alice");
  expect(el("todChart").children[1].className).toBe("tod-row tod-row-weekend");
});

test("falls back to built-in Swiss/Zurich calendar when offline and surfaces error for unavailable other countries", async () => {
  const failingFetch = jest.fn(async () => ({ ok: false, status: 503 }));
  const { context, el } = setupChart({ fetch: failingFetch });

  const goodFriday2026 = new Date(2026, 3, 3, 15, 0).getTime() / 1000;
  const games = [
    { start_time: goodFriday2026, end_time: goodFriday2026 + 600, time_class: "rapid", id: "gf" },
  ];
  context.__games = games;
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games;");

  await context.setHolidayRegion("CH-ZH");
  expect(el("holidayStatus").textContent).toContain("Loaded 9 public holidays for Switzerland — Canton Zurich");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");

  context.renderChart(games, "Alice");
  const row = el("todChart").children[1];
  expect(row.className).toBe("tod-row tod-row-weekday tod-row-holiday");
  expect(row.children[0].attributes["data-holiday"]).toBe("Good Friday (Karfreitag)");

  // Non-Swiss country surfaces error cleanly without throwing
  await context.setHolidayRegion("US");
  expect(el("holidayStatus").textContent).toBe("Could not load public holidays for United States.");
  expect(el("holidayStatus").classList.contains("error")).toBe(true);
  // Legend is hidden when nothing could be loaded for the selected region
  expect(el("holidayLegendItem").style.display).toBe("none");
});

test("timeline uses local wall time across daylight-saving transitions and midnight", () => {
  const script = `
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const utils = require(${JSON.stringify(path.join(__dirname, "utils.js"))});
    const source = fs.readFileSync(${JSON.stringify(path.join(__dirname, "time_of_day.js"))}, "utf8");
    const makeStorage = ${makeStorage.toString()};
    const setupChart = ${setupChart.toString()};
    const { context, el } = setupChart();
    const ts = (s) => Date.parse(s) / 1000;
    const intervals = (start, end) => Array.from(context.buildDayIntervals([{
      start_time: ts(start), end_time: ts(end), time_class: "blitz"
    }], "Alice"), ([day, value]) => [day, value.intervals.map(({from, to}) => [from, to])]);
    context.renderChart([{
      start_time: ts("2026-03-08T06:30:00Z"),
      end_time: ts("2026-03-08T07:00:00Z"),
      time_class: "daily", pgn: "moves", white: "Alice", black: "Bob"
    }], "Alice");
    const markers = el("todChart").children[1].children[1].children;
    console.log(JSON.stringify({
      spring: intervals("2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z"),
      autumn: intervals("2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"),
      springNoon: intervals("2026-03-08T16:00:00Z", "2026-03-08T17:00:00Z"),
      autumnNoon: intervals("2026-11-01T17:00:00Z", "2026-11-01T18:00:00Z"),
      endsAtTransition: intervals("2026-03-08T06:30:00Z", "2026-03-08T07:00:00Z"),
      autumnLate: intervals("2026-11-02T04:30:00Z", "2026-11-02T05:30:00Z"),
      markers: markers.map((m) => ({ left: m.style.left, width: m.style.width, label: m.attributes["aria-label"] }))
    }));
  `;
  const result = JSON.parse(execFileSync(process.execPath, ["-e", script], {
    env: { ...process.env, TZ: "America/New_York" }, encoding: "utf8",
  }));
  expect(result.spring).toEqual([["2026-03-08", [[5400, 7200], [10800, 12600]]]]);
  expect(result.autumn).toEqual([["2026-11-01", [[5400, 7200], [3600, 5400]]]]);
  expect(result.springNoon).toEqual([["2026-03-08", [[43200, 46800]]]]);
  expect(result.autumnNoon).toEqual([["2026-11-01", [[43200, 46800]]]]);
  expect(result.endsAtTransition).toEqual([["2026-03-08", [[5400, 7200]]]]);
  expect(result.autumnLate).toEqual([
    ["2026-11-01", [[84600, 86400]]],
    ["2026-11-02", [[0, 1800]]],
  ]);
  expect(result.markers).toHaveLength(2);
  expect(result.markers[0].left).toBe((7050 / 86400 * 100) + "%");
  expect(result.markers[1].left).toBe((10800 / 86400 * 100) + "%");
  for (const marker of result.markers) {
    expect(marker.width).toBe((150 / 86400 * 100) + "%");
    expect(marker.label).toContain("Daily move ~03:00");
  }
});

function runIn(context, code) {
  return vm.runInContext(code, context);
}

function okJson(payload) {
  return { ok: true, status: 200, json: async () => payload };
}

const tsLocal = (y, m, d, h = 11) => new Date(y, m - 1, d, h, 0).getTime() / 1000;

test("offline Swiss fallback is cached separately, keeps its offline note, and retries the live API after backoff", async () => {
  const currentYear = new Date().getFullYear();
  let online = false;
  const livePayload = [
    { date: `${currentYear}-01-01`, name: "New Year's Day", localName: "Neujahr", global: true, counties: null, types: ["Public"] },
  ];
  const fetchMock = jest.fn(async () => (online ? okJson(livePayload) : { ok: false, status: 503 }));
  const { context, el, sessionStorage } = setupChart({ fetch: fetchMock });

  await context.setHolidayRegion("CH-ZH");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Switching within Switzerland reuses the fallback without hitting the network and still flags it as offline
  await context.setHolidayRegion("CH");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  // Fallback data is never persisted as if it were live API data
  expect(sessionStorage.length).toBe(0);

  // After the retry backoff, the live API is tried again and replaces the fallback
  online = true;
  runIn(context, "holidayFallbackCache.forEach((v) => { v.createdAt -= HOLIDAY_FALLBACK_RETRY_MS + 1; });");
  await context.setHolidayRegion("CH-ZH");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(el("holidayStatus").textContent).toBe(`Loaded 1 public holiday for Switzerland — Canton Zurich (${currentYear}).`);
  expect(sessionStorage.getItem(`chess_time_holidays:v1:CH:${currentYear}`)).not.toBeNull();
});

test("holiday requests time out via AbortController so a hung request cannot wedge the loader", async () => {
  jest.useFakeTimers();
  try {
    const fetchMock = jest.fn((url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const { context, el } = setupChart({
      fetch: fetchMock,
      extraContext: { AbortController, setTimeout, clearTimeout },
    });
    const pending = context.setHolidayRegion("US");
    expect(el("holidayLegendLabel").textContent).toBe("Public holiday (US, loading…)");
    jest.advanceTimersByTime(10000);
    await pending;
    expect(el("holidayStatus").textContent).toBe("Could not load public holidays for United States.");
    expect(runIn(context, "holidayInflight.size")).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test("multi-year loads are concurrent, tolerate partial failure, and label non-contiguous years accurately", async () => {
  const fetchMock = jest.fn(async (url) => {
    if (url.endsWith("/2024/US")) return { ok: false, status: 500 };
    if (url.endsWith("/2026/US")) {
      return okJson([{ date: "2026-07-03", name: "Independence Day", localName: "Independence Day", global: true, counties: null, types: ["Public"] }]);
    }
    if (url.endsWith("/2022/US")) {
      return okJson([{ date: "2022-12-26", name: "Christmas Day", localName: "Christmas Day", global: true, counties: null, types: ["Public"] }]);
    }
    throw new Error("Unexpected URL: " + url);
  });
  const { context, el } = setupChart({ fetch: fetchMock });
  const games = [
    { start_time: tsLocal(2022, 12, 26), end_time: tsLocal(2022, 12, 26) + 600, time_class: "blitz", id: "a" },
    { start_time: tsLocal(2024, 7, 4), end_time: tsLocal(2024, 7, 4) + 600, time_class: "blitz", id: "b" },
    { start_time: tsLocal(2026, 7, 3), end_time: tsLocal(2026, 7, 3) + 600, time_class: "blitz", id: "c" },
  ];
  runIn(context, "sessionUsername = 'Alice';");
  context.__games = games;
  runIn(context, "sessionGames = __games;");

  await context.setHolidayRegion("US");
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(el("holidayStatus").textContent).toBe(
    "Loaded 2 public holidays for United States (2022, 2026). Could not load 2024."
  );
  // setHolidayRegion re-renders the active session automatically
  const rows = el("todChart").children.slice(1);
  expect(rows.map((r) => r.className.includes("tod-row-holiday"))).toEqual([true, false, true]);
  expect(context.formatYearList([2023, 2024, 2025, 2027])).toBe("2023–2025, 2027");
});

test("switching to an uncached region clears the previous region's highlights immediately", async () => {
  let releaseUs;
  const fetchMock = jest.fn((url) => {
    if (url.endsWith("/CH")) {
      return Promise.resolve(okJson([{ date: "2026-08-01", name: "Swiss National Day", localName: "Bundesfeier", global: true, counties: null, types: ["Public"] }]));
    }
    return new Promise((resolve) => { releaseUs = () => resolve(okJson([])); });
  });
  const { context, el } = setupChart({ fetch: fetchMock });
  context.__games = [{ start_time: tsLocal(2026, 8, 1), end_time: tsLocal(2026, 8, 1) + 600, time_class: "rapid", id: "x" }];
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games;");

  await context.setHolidayRegion("CH-ZH");
  expect(el("todChart").children[1].className).toContain("tod-row-holiday");

  const pending = context.setHolidayRegion("US");
  expect(el("todChart").children[1].className).toBe("tod-row tod-row-weekend");
  expect(el("holidayLegendLabel").textContent).toBe("Public holiday (US, loading…)");
  releaseUs();
  await pending;
  expect(el("holidayLegendLabel").textContent).toBe("Public holiday (US)");
  expect(el("holidayStatus").textContent).toBe("Loaded 0 public holidays for United States (2026).");
});

test("holiday cache: sessionStorage hits skip fetch, corrupt entries are evicted, malformed fields never throw, inflight is deduplicated", async () => {
  const currentYear = new Date().getFullYear();
  const sessionStorage = makeStorage();
  sessionStorage.setItem(`chess_time_holidays:v1:DE:${currentYear}`, JSON.stringify([
    { date: `${currentYear}-10-03`, name: 42, localName: "Tag der Deutschen Einheit", global: true, counties: null, types: ["Public"] },
    { date: "bad-date", name: "Broken" },
    null,
  ]));
  sessionStorage.setItem("chess_time_holidays:v1:FR:2026", "{not json");
  const fetchMock = jest.fn(async () => okJson([
    { date: "2026-07-14", name: "Bastille Day", localName: "Fête nationale", global: true, counties: null, types: ["Public"] },
    { date: "2026-07-14", name: "Bastille", localName: "Bastille", global: true, counties: null, types: ["Public"] },
  ]));
  const { context, el } = setupChart({ fetch: fetchMock, sessionStorage });

  await context.setHolidayRegion("DE");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(el("holidayStatus").textContent).toBe(`Loaded 1 public holiday for Germany (${currentYear}).`);

  const [a, b] = await Promise.all([
    context.fetchHolidayYearEntries("FR", 2026),
    context.fetchHolidayYearEntries("FR", 2026),
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(a).toBe(b);
  expect(JSON.parse(sessionStorage.getItem("chess_time_holidays:v1:FR:2026"))).toHaveLength(2);
  // Distinct holiday names that are substrings of one another are both kept
  const map = context.extractRegionHolidays(a.entries, context.getHolidayRegion("FR"));
  expect(map.get("2026-07-14")).toBe("Bastille Day (Fête nationale) / Bastille");

  // England & Wales also matches GB-WLS-only entries; Bank holidays count, missing types default to Public
  const gb = context.extractRegionHolidays([
    { date: "2026-03-01", name: "Wales-only", global: false, counties: ["GB-WLS"], types: ["Bank"] },
    { date: "2026-03-17", name: "NI-only", global: false, counties: ["GB-NIR"] },
  ], context.getHolidayRegion("GB-ENG"));
  expect(Array.from(gb.keys())).toEqual(["2026-03-01"]);
});

test("tooltips dismiss on Escape and backdrop clicks inside the dialog box do not close settings", () => {
  const { context, document, el } = setupChart();
  context.renderChart([
    { start_time: tsLocal(2026, 1, 15), end_time: tsLocal(2026, 1, 15) + 600, time_class: "blitz", id: "1" },
  ], "Alice");
  const marker = el("todChart").children[1].children[1].children[0];
  marker.listeners.mousemove({ clientX: 10, clientY: 20 });
  expect(el("todTooltip").style.display).toBe("block");
  // Dismisses on Escape even when the marker is only hovered (not focused)
  expect(document.activeElement).not.toBe(marker);
  for (const fn of document.listeners.keydown || []) fn({ key: "Escape" });
  expect(el("todTooltip").style.display).toBe("none");

  const dialog = el("settingsDialog");
  dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300 });
  el("settingsBtn").listeners.click();
  dialog.listeners.click({ target: dialog, clientX: 200, clientY: 200 });
  expect(dialog.open).toBe(true);
  dialog.listeners.click({ target: dialog, clientX: 20, clientY: 20 });
  expect(dialog.open).toBe(false);
});

test("a saved region does not contact the holiday API on the empty landing page until settings are opened", async () => {
  const localStorage = makeStorage();
  localStorage.setItem("chess_time_tod_holiday_region", "CH-ZH");
  const fetchMock = jest.fn(async () => okJson([]));
  const { el } = setupChart({ fetch: fetchMock, localStorage });
  await Promise.resolve();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(el("holidayCountrySelect").value).toBe("CH-ZH");
  el("settingsBtn").listeners.click();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("non-empty malformed holiday payload triggers Swiss fallback for CH-ZH and error for US without caching empty array", async () => {
  const fetchMock = jest.fn(async () => okJson([{ bad: true }, { date: "not-a-date" }]));
  const { context, el, sessionStorage } = setupChart({ fetch: fetchMock });

  await context.setHolidayRegion("CH-ZH");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");
  expect(el("holidayStatus").textContent).toContain("Loaded 9 public holidays");
  expect(sessionStorage.length).toBe(0);

  await context.setHolidayRegion("US");
  expect(el("holidayStatus").textContent).toBe("Could not load public holidays for United States.");
  expect(el("holidayStatus").classList.contains("error")).toBe(true);
  expect(el("holidayLegendItem").style.display).toBe("none");
  expect(runIn(context, `holidayYearCache.has('US:${new Date().getFullYear()}')`)).toBe(false);
});

test("recovering from an expired Swiss offline fallback on openSettingsDialog re-renders chart with live data", async () => {
  let online = false;
  const livePayload = [
    { date: "2026-08-01", name: "Live National Day", localName: "Bundesfeier", global: true, counties: null, types: ["Public"] },
  ];
  const fetchMock = jest.fn(async () => (online ? okJson(livePayload) : { ok: false, status: 503 }));
  const { context, el } = setupChart({ fetch: fetchMock });

  const games = [
    { start_time: tsLocal(2026, 8, 1), end_time: tsLocal(2026, 8, 1) + 600, time_class: "rapid", id: "aug1" },
  ];
  context.__games = games;
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games;");

  await context.setHolidayRegion("CH-ZH");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");
  expect(el("todChart").children[1].children[0].attributes["data-holiday"]).toBe("Swiss National Day (Bundesfeier)");

  // Expire fallback and go back online
  online = true;
  runIn(context, "holidayFallbackCache.forEach((v) => { v.createdAt -= HOLIDAY_FALLBACK_RETRY_MS + 1; });");
  el("settingsBtn").listeners.click();
  // Wait for the async ensureHolidaysForActiveGames triggered by openSettingsDialog
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(el("holidayStatus").textContent).toBe("Loaded 1 public holiday for Switzerland — Canton Zurich (2026).");
  expect(el("todChart").children[1].children[0].attributes["data-holiday"]).toBe("Live National Day (Bundesfeier)");
});

test("slower earlier region fetch cannot overwrite newly selected region status, legend, or chart", async () => {
  let releaseDe;
  const fetchMock = jest.fn((url) => {
    if (url.endsWith("/DE")) {
      return new Promise((resolve) => {
        releaseDe = () => resolve(okJson([
          { date: "2026-10-03", name: "German Unity Day", localName: "Tag der Deutschen Einheit", global: true, counties: null, types: ["Public"] },
        ]));
      });
    }
    if (url.endsWith("/CH")) {
      return Promise.resolve(okJson([
        { date: "2026-08-01", name: "Swiss National Day", localName: "Bundesfeier", global: true, counties: null, types: ["Public"] },
      ]));
    }
    throw new Error("Unexpected URL: " + url);
  });
  const { context, el } = setupChart({ fetch: fetchMock });
  context.__games = [
    { start_time: tsLocal(2026, 8, 1), end_time: tsLocal(2026, 8, 1) + 600, time_class: "blitz", id: "ch1" },
    { start_time: tsLocal(2026, 10, 3), end_time: tsLocal(2026, 10, 3) + 600, time_class: "blitz", id: "de1" },
  ];
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games;");

  const pendingDe = context.setHolidayRegion("DE");
  await context.setHolidayRegion("CH-ZH");
  releaseDe();
  await pendingDe;

  expect(el("holidayLegendLabel").textContent).toBe("Public holiday (Zurich)");
  expect(el("holidayStatus").textContent).toBe("Loaded 1 public holiday for Switzerland — Canton Zurich (2026).");
  const rows = el("todChart").children.slice(1);
  // Newest first: Oct 3 (not a Swiss holiday), Aug 1 (Swiss National Day)
  expect(rows[0].className.includes("tod-row-holiday")).toBe(false);
  expect(rows[1].className.includes("tod-row-holiday")).toBe(true);
});

test("QuotaExceededError in writeCachedHolidayYear evicts old holiday entries and retries setItem", () => {
  const store = new Map();
  store.set("chess_time_holidays:v1:DE:2024", "[]");
  store.set("chess_time_holidays:v1:FR:2024", "[]");
  store.set("unrelated_key", "keep");
  let firstWriteFailed = false;
  const sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      if (!firstWriteFailed) {
        firstWriteFailed = true;
        throw new Error("QuotaExceededError");
      }
      store.set(k, String(v));
    },
    removeItem: (k) => { store.delete(k); },
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] || null,
  };
  const { context } = setupChart({ sessionStorage });
  const entries = [{ date: "2026-08-01", name: "Swiss National Day", localName: "Bundesfeier", global: true, counties: null, types: ["Public"] }];
  runIn(context, `writeCachedHolidayYear("CH", 2026, ${JSON.stringify(entries)});`);

  expect(store.has("chess_time_holidays:v1:DE:2024")).toBe(false);
  expect(store.has("chess_time_holidays:v1:FR:2024")).toBe(false);
  expect(store.get("unrelated_key")).toBe("keep");
  expect(JSON.parse(store.get("chess_time_holidays:v1:CH:2026"))).toEqual(entries);
});

test("ongoing daily games decode remaining clocks, render with ongoing style, and link directly to Chess.com", () => {
  const { context, el } = setupChart({
    extraContext: {
      isBotGame: utils.isBotGame,
      getPgnTag: utils.getPgnTag,
      parseTimeControl: utils.parseTimeControl,
      parseMovesWithClocks: utils.parseMovesWithClocks,
      computeDurations: utils.computeDurations,
    },
  });
  const start = new Date(2026, 0, 15, 10, 0, 0).getTime() / 1000;
  // White (Alice) moves at 10:00 (0s spent), Black (Bob) at 11:00 (3600s spent),
  // White (Alice) at 11:30 (1800s spent) -> last_activity = 11:30
  const ongoingGame = utils.normalizeOngoingDailyGame({
    url: "https://www.chess.com/game/daily/999",
    white: "https://api.chess.com/pub/player/alice",
    black: "https://api.chess.com/pub/player/bob",
    start_time: start,
    last_activity: start + 5400,
    turn: "black",
    time_control: "1/259200",
    time_class: "daily",
    pgn: `[White "Alice"]
[Black "Bob"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 72:00:00]} 1... e5 {[%clk 71:00:00]} 2. Nf3 {[%clk 71:30:00]} *`,
  });

  context.renderChart([ongoingGame], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers).toHaveLength(2);
  expect(markers[0].tagName).toBe("a");
  expect(markers[0].className).toBe("tod-move tod-move-ongoing");
  expect(markers[0].href).toBe("https://www.chess.com/game/daily/999");
  expect(markers[0].target).toBe("_blank");
  expect(markers[0].rel).toBe("noopener noreferrer");
  expect(markers[0].attributes["aria-label"]).toContain("Daily move ~10:00 (vs Bob, ongoing) — open on Chess.com");
  expect(markers[1].attributes["aria-label"]).toContain("Daily move ~11:30 (vs Bob, ongoing) — open on Chess.com");
});

test("getMyDailyMoveTimes scales durations into [start, end] instead of stacking on end", () => {
  const { context } = setupChart({
    extraContext: {
      isBotGame: utils.isBotGame,
      getPgnTag: utils.getPgnTag,
      parseTimeControl: utils.parseTimeControl,
      parseMovesWithClocks: utils.parseMovesWithClocks,
      computeDurations: utils.computeDurations,
    },
  });
  const start = 10000;
  const end = 13600; // 3600s elapsed
  const game = utils.normalizeOngoingDailyGame({
    url: "https://www.chess.com/game/daily/1001",
    white: "https://api.chess.com/pub/player/alice",
    black: "https://api.chess.com/pub/player/bob",
    start_time: start,
    last_activity: end,
    time_control: "1/259200",
    time_class: "daily",
    // Total duration = 1800 + 1800 + 3600 = 7200s (2x elapsed) -> scaled by 0.5
    pgn: `[White "Alice"]
[Black "Bob"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 71:30:00]} 1... e5 {[%clk 71:30:00]} 2. Nf3 {[%clk 71:00:00]} *`,
  });
  const times = context.getMyDailyMoveTimes(game, "Alice", start, end);
  expect(times).toEqual([10900, 13600]);
  expect(times[0]).toBeLessThan(times[1]);
});

test("bot and coach games render with distinct classes, point fallback when untimed, and daily bot move styling", () => {
  const { context, el } = setupChart({
    extraContext: {
      isBotGame: utils.isBotGame,
      getPgnTag: utils.getPgnTag,
      parseTimeControl: utils.parseTimeControl,
      parseMovesWithClocks: utils.parseMovesWithClocks,
      computeDurations: utils.computeDurations,
    },
  });
  const base = new Date(2026, 0, 15, 10, 0, 0).getTime() / 1000;
  const coachLive = {
    start_time: base,
    end_time: base + 900,
    time_class: "rapid",
    url: "https://www.chess.com/game/live/2001",
    pgn: '[Event "Play vs Coach"]',
    white: { username: "Alice", result: "win" },
    black: { username: "Coach-Magnus", result: "checkmated" },
  };
  const botPointFallback = {
    end_time: base + 3600,
    time_class: "blitz",
    url: "https://www.chess.com/game/live/2002",
    white: { username: "Alice", result: "win" },
    black: { username: "Martin", title: "BOT", result: "resigned" },
  };
  const dailyBotOngoing = utils.normalizeOngoingDailyGame({
    url: "https://www.chess.com/game/daily/2003",
    white: "https://api.chess.com/pub/player/alice",
    black: { username: "BotDaily", title: "BOT", result: "" },
    start_time: base + 7200,
    last_activity: base + 9000,
    time_control: "1/259200",
    time_class: "daily",
    pgn: `[White "Alice"]
[Black "BotDaily"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 72:00:00]} 1... e5 {[%clk 71:30:00]} *`,
  });

  context.renderChart([coachLive, botPointFallback, dailyBotOngoing], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers).toHaveLength(3);
  expect(markers[0].className).toBe("tod-block tod-block-bot");
  expect(markers[0].attributes["aria-label"]).toContain("Coach (rapid): 10:00–10:15 (vs Coach-Magnus, win)");
  expect(markers[1].className).toBe("tod-block tod-block-bot");
  expect(markers[1].attributes["aria-label"]).toContain("Bot (blitz) ~11:00 (vs Martin, win)");
  expect(markers[2].className).toBe("tod-move tod-move-bot tod-move-ongoing");
  expect(markers[2].attributes["aria-label"]).toContain("Daily bot move ~12:00 (vs BotDaily, ongoing)");
});

test("variant labels appear in game and bot tooltips and aria-labels", () => {
  const { context, el } = setupChart({
    extraContext: {
      isBotGame: utils.isBotGame,
      getPgnTag: utils.getPgnTag,
      parseTimeControl: utils.parseTimeControl,
      parseMovesWithClocks: utils.parseMovesWithClocks,
      computeDurations: utils.computeDurations,
    },
  });
  const start = new Date(2026, 0, 15, 14, 0, 0).getTime() / 1000;
  context.renderChart([
    {
      start_time: start,
      end_time: start + 600,
      time_class: "blitz",
      rules: "chess960",
      id: "v1",
      white: { username: "Alice", result: "win" },
      black: { username: "Bob", result: "resigned" },
    },
    {
      start_time: start + 1200,
      end_time: start + 1800,
      time_class: "rapid",
      rules: "chess960",
      id: "v2",
      white: { username: "Alice", result: "win" },
      black: { username: "Bot960", title: "BOT", result: "resigned" },
    },
  ], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers[0].attributes["aria-label"]).toContain("blitz (Chess960): 14:00–14:10");
  expect(markers[1].attributes["aria-label"]).toContain("Bot (rapid, Chess960): 14:20–14:30");
});

test("renders puzzle and other Chess.com activities with links, clamps at midnight, and respects windowStartTs", () => {
  const { context, el } = setupChart();
  const lateTs = new Date(2026, 0, 15, 23, 59, 30).getTime() / 1000;
  const olderTs = new Date(2026, 0, 10, 9, 0, 0).getTime() / 1000;
  const activities = [
    {
      type: "puzzle",
      category: "puzzle",
      timestamp: lateTs,
      label: "Puzzle peak",
      detail: "rating 1850",
      url: "https://www.chess.com/member/Alice/stats/puzzles",
    },
    {
      type: "club",
      category: "other",
      timestamp: olderTs,
      label: "Joined club",
      detail: "Zurich Chess",
      url: "https://www.chess.com/club/zurich-chess",
    },
  ];

  // With windowStartTs excluding olderTs, only the puzzle activity appears, and lateTs stays on Jan 15
  context.renderChart([], "Alice", activities, { windowStartTs: lateTs - 3600 });
  let rows = el("todChart").children.slice(1);
  expect(rows).toHaveLength(1);
  const puzzleMarker = rows[0].children[1].children[0];
  expect(puzzleMarker.tagName).toBe("a");
  expect(puzzleMarker.className).toBe("tod-activity tod-activity-puzzle tod-activity-right");
  expect(puzzleMarker.href).toBe("https://www.chess.com/member/Alice/stats/puzzles");
  expect(puzzleMarker.target).toBe("_blank");
  expect(puzzleMarker.rel).toBe("noopener noreferrer");
  expect(puzzleMarker.attributes["aria-label"]).toContain("Puzzle peak ~23:59 (rating 1850) — open on Chess.com");
  const leftPct = parseFloat(puzzleMarker.style.left);
  const widthPct = parseFloat(puzzleMarker.style.width);
  expect(leftPct + widthPct).toBeLessThanOrEqual(100.0001);

  // Without windowStartTs, both days render
  context.renderChart([], "Alice", activities, { windowStartTs: null });
  rows = el("todChart").children.slice(1);
  expect(rows).toHaveLength(2);
  expect(rows[1].children[1].children[0].className).toBe("tod-activity tod-activity-other");
  expect(rows[1].children[1].children[0].attributes["aria-label"]).toContain("Joined club ~09:00 (Zurich Chess)");
});

test("on-page type filter chips default to enabled, toggle individual types, update status/empty text, and persist", () => {
  const localStorage = makeStorage();
  const { context, el } = setupChart({
    localStorage,
    extraContext: { isBotGame: utils.isBotGame },
  });
  const ts = new Date(2026, 0, 15, 12, 0, 0).getTime() / 1000;
  const games = [
    { start_time: ts, end_time: ts + 180, time_class: "bullet", id: "bu1", white: { username: "Alice" }, black: { username: "Bob" } },
    { start_time: ts + 300, end_time: ts + 600, time_class: "blitz", id: "bl1", white: { username: "Alice" }, black: { username: "Bob" } },
    { start_time: ts + 700, end_time: ts + 1000, time_class: "rapid", id: "r1", white: { username: "Alice" }, black: { username: "Bob" } },
    { start_time: ts + 1100, end_time: ts + 1400, time_class: "daily", id: "d1", pgn: "moves", white: "Alice", black: "Carol" },
    { start_time: ts + 1500, end_time: ts + 1800, time_class: "rapid", id: "b1", white: { username: "Alice" }, black: { username: "Bot", title: "BOT" } },
  ];
  const activities = [
    { type: "puzzle", category: "puzzle", timestamp: ts + 2000, label: "Puzzle peak", detail: "rating 1700", url: "https://www.chess.com/member/Alice/stats/puzzles" },
    { type: "club", category: "other", timestamp: ts + 2400, label: "Joined club", detail: "Zurich Chess", url: "https://www.chess.com/club/zurich-chess" },
  ];

  const chipIds = [
    "filterTypeBulletBtn",
    "filterTypeBlitzBtn",
    "filterTypeRapidBtn",
    "filterTypeDailyBtn",
    "filterTypeBotBtn",
    "filterTypePuzzleBtn",
    "filterTypeOtherBtn",
  ];
  for (const id of chipIds) {
    expect(el(id).attributes["aria-pressed"]).toBe("true");
  }
  expect(el("filterPresetAllBtn").classList.contains("is-active")).toBe(true);

  context.__games = games;
  context.__activities = activities;
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games; sessionActivities = __activities; sessionArchives = ['https://api.chess.com/pub/player/alice/games/2026/01']; sessionArchivesLoaded = 1;");
  context.renderChart(games, "Alice", activities);
  expect(el("todChart").children[1].children[1].children).toHaveLength(7);

  // Toggle bots off
  el("filterTypeBotBtn").listeners.click();
  expect(el("filterTypeBotBtn").attributes["aria-pressed"]).toBe("false");
  expect(el("filterPresetAllBtn").classList.contains("is-active")).toBe(false);
  expect(JSON.parse(localStorage.getItem("chess_time_tod_type_filters")).bot).toBe(false);
  expect(el("todChart").children[1].children[1].children).toHaveLength(6);
  expect(el("status").textContent).toContain("(1 hidden by filters)");
  expect(el("filterAnnounce").textContent).toBe("Bot / Coach hidden.");

  // Toggle bullet and blitz off
  el("filterTypeBulletBtn").listeners.click();
  el("filterTypeBlitzBtn").listeners.click();
  expect(el("todChart").children[1].children[1].children).toHaveLength(4);
  expect(el("status").textContent).toContain("(3 hidden by filters)");

  // Toggle daily off -> Ongoing daily legend item hides too
  el("filterTypeDailyBtn").listeners.click();
  expect(el("todChart").children[1].children[1].children).toHaveLength(3);
  expect(el("legendOngoingDaily").style.display).toBe("none");
  expect(el("legendOngoingDailySep").style.display).toBe("none");

  // Toggle puzzle and other off
  el("filterTypePuzzleBtn").listeners.click();
  el("filterTypeOtherBtn").listeners.click();
  expect(el("todChart").children[1].children[1].children).toHaveLength(1);
  expect(el("status").textContent).toContain("(6 hidden by filters)");

  // Toggle rapid off -> all loaded items hidden
  el("filterTypeRapidBtn").listeners.click();
  expect(el("tod-empty").textContent).toBe("All loaded games or activities are hidden by the active filters.");

  // Reloading restores persisted filter object
  const reloaded = setupChart({ localStorage });
  for (const id of chipIds) {
    expect(reloaded.el(id).attributes["aria-pressed"]).toBe("false");
  }
  expect(reloaded.el("filterPresetNoneBtn").classList.contains("is-active")).toBe(true);
});

test("quick presets switch filter combinations cleanly and keep untyped/standard live games with Live only", () => {
  const localStorage = makeStorage();
  const { context, el } = setupChart({
    localStorage,
    extraContext: { isBotGame: utils.isBotGame },
  });
  const ts = new Date(2026, 0, 15, 12, 0, 0).getTime() / 1000;
  const games = [
    { start_time: ts, end_time: ts + 180, time_class: "bullet", id: "bu1" },
    { start_time: ts + 300, end_time: ts + 600, time_class: "standard", id: "st1" },
    { start_time: ts + 700, end_time: ts + 1000, id: "untyped1" },
    { start_time: ts + 1100, end_time: ts + 1400, time_class: "daily", id: "d1", pgn: "moves", white: "Alice", black: "Carol" },
    { start_time: ts + 1500, end_time: ts + 1800, time_class: "rapid", id: "b1", white: { username: "Alice" }, black: { username: "Bot", title: "BOT" } },
  ];
  const activities = [
    { type: "puzzle", category: "puzzle", timestamp: ts + 2000, label: "Puzzle peak", detail: "rating 1700", url: "https://www.chess.com/member/Alice/stats/puzzles" },
  ];
  context.__games = games;
  context.__activities = activities;
  runIn(context, "sessionUsername = 'Alice'; sessionGames = __games; sessionActivities = __activities; sessionArchives = ['https://api.chess.com/pub/player/alice/games/2026/01']; sessionArchivesLoaded = 1;");

  // Live only shows bullet, standard, untyped (3 items)
  el("filterPresetLiveBtn").listeners.click();
  expect(el("filterPresetLiveBtn").classList.contains("is-active")).toBe(true);
  expect(el("filterPresetAllBtn").classList.contains("is-active")).toBe(false);
  expect(el("todChart").children[1].children[1].children).toHaveLength(3);
  expect(el("filterAnnounce").textContent).toBe("Showing live games only.");

  // Daily only shows daily game (1 item) and hides standard/untyped live games
  el("filterPresetDailyBtn").listeners.click();
  expect(el("filterPresetDailyBtn").classList.contains("is-active")).toBe(true);
  expect(el("filterTypeDailyBtn").attributes["aria-pressed"]).toBe("true");
  expect(el("filterTypeBulletBtn").attributes["aria-pressed"]).toBe("false");
  expect(el("todChart").children[1].children[1].children).toHaveLength(1);

  // None hides everything
  el("filterPresetNoneBtn").listeners.click();
  expect(el("filterPresetNoneBtn").classList.contains("is-active")).toBe(true);
  expect(el("tod-empty").textContent).toBe("All loaded games or activities are hidden by the active filters.");

  // All restores everything
  el("filterPresetAllBtn").listeners.click();
  expect(el("filterPresetAllBtn").classList.contains("is-active")).toBe(true);
  expect(el("todChart").children[1].children[1].children).toHaveLength(6);
});

test("legacy localStorage preferences migrate cleanly and clearing legacy show_outcomes persists future mode choices", () => {
  const legacyStorage = makeStorage();
  legacyStorage.setItem("chess_time_tod_include_bots", "false");
  legacyStorage.setItem("chess_time_tod_include_activities", "false");
  legacyStorage.setItem("chess_time_tod_show_outcomes", "false");
  legacyStorage.setItem("chess_time_tod_color_mode", "outcome");

  const { el } = setupChart({ localStorage: legacyStorage });
  expect(el("filterTypeBotBtn").attributes["aria-pressed"]).toBe("false");
  expect(el("filterTypePuzzleBtn").attributes["aria-pressed"]).toBe("false");
  expect(el("filterTypeOtherBtn").attributes["aria-pressed"]).toBe("false");
  expect(el("filterTypeBulletBtn").attributes["aria-pressed"]).toBe("true");
  expect(el("filterTypeDailyBtn").attributes["aria-pressed"]).toBe("true");
  // Legacy show_outcomes=false forces Off ("type") mode on migration
  expect(el("colorModeTypeBtn").attributes["aria-checked"]).toBe("true");
  expect(el("todChart").classList.contains("tod-mode-type")).toBe(true);

  // Choosing Top cap removes legacy show_outcomes so reload honors Top cap
  el("colorModeBothBtn").listeners.click();
  expect(legacyStorage.getItem("chess_time_tod_color_mode")).toBe("both");
  expect(legacyStorage.getItem("chess_time_tod_show_outcomes")).toBeNull();

  const reloaded = setupChart({ localStorage: legacyStorage });
  expect(reloaded.el("colorModeBothBtn").attributes["aria-checked"]).toBe("true");
  expect(reloaded.el("todChart").classList.contains("tod-mode-both")).toBe(true);
});

test("staggers overlapping activity pills, falls back to role=img when URL is absent, and annotates daily variants & ongoing bot fallbacks", () => {
  const { context, el } = setupChart({
    extraContext: { isBotGame: utils.isBotGame },
  });
  const ts = new Date(2026, 0, 15, 10, 0, 0).getTime() / 1000;
  const activities = [
    { type: "joined", category: "other", timestamp: ts, label: "Joined Chess.com", detail: null, url: null },
    { type: "last_online", category: "other", timestamp: ts + 60, label: "Last online", detail: null, url: "javascript:alert(1)" },
  ];
  const games = [
    {
      start_time: ts + 3600,
      end_time: ts + 7200,
      time_class: "daily",
      rules: "chess960",
      pgn: "moves",
      white: "Alice",
      black: "Bob",
    },
    {
      is_ongoing: true,
      last_activity: ts + 10800,
      time_class: "daily",
      white: { username: "Alice" },
      black: { username: "BotDaily", title: "BOT" },
    },
  ];
  context.renderChart(games, "Alice", activities);
  const markers = el("todChart").children[1].children[1].children;
  const actMarkers = markers.filter((m) => m.className.startsWith("tod-activity"));
  expect(actMarkers).toHaveLength(2);
  expect(actMarkers[0].tagName).toBe("div");
  expect(actMarkers[0].attributes.role).toBe("img");
  expect(actMarkers[0].className).toContain("tod-activity-slot-0");
  expect(actMarkers[1].tagName).toBe("div");
  expect(actMarkers[1].className).toContain("tod-activity-slot-1");

  const dailyMove = markers.find((m) => m.className.startsWith("tod-move"));
  expect(dailyMove.attributes["aria-label"]).toContain("Daily move (Chess960) ~");

  const ongoingBotFallback = markers.find((m) => m.className.includes("tod-block-bot"));
  expect(ongoingBotFallback.className).toBe("tod-block tod-block-bot tod-block-ongoing");
  expect(ongoingBotFallback.attributes["aria-label"]).toContain("Bot (daily) ~13:00");
});

test("getLoadedWindowStartTs skips hidden games when determining activity window", () => {
  const { context } = setupChart({
    extraContext: { isBotGame: utils.isBotGame },
  });
  const decArchive = "https://api.chess.com/pub/player/alice/games/2026/12";
  const novArchive = "https://api.chess.com/pub/player/alice/games/2026/11";
  const oldBotStart = Math.floor(Date.UTC(2025, 0, 1, 12, 0, 0) / 1000);
  const oldDailyStart = Math.floor(Date.UTC(2025, 5, 1, 12, 0, 0) / 1000);
  const games = [
    { start_time: oldBotStart, end_time: oldBotStart + 600, time_class: "rapid", black: { username: "Bot", title: "BOT" } },
    { start_time: oldDailyStart, end_time: oldDailyStart + 600, time_class: "daily", white: { username: "Alice" }, black: { username: "Bob" } },
  ];
  context.__archives = [novArchive, decArchive];
  context.__games = games;
  const windowWithAll = runIn(context, "activeTypeFilters.bot = true; activeTypeFilters.daily = true; getLoadedWindowStartTs(__archives, 1, __games);");
  const windowWithoutBots = runIn(context, "activeTypeFilters.bot = false; activeTypeFilters.daily = true; getLoadedWindowStartTs(__archives, 1, __games);");
  const windowWithoutBotsOrDaily = runIn(context, "activeTypeFilters.bot = false; activeTypeFilters.daily = false; getLoadedWindowStartTs(__archives, 1, __games);");
  expect(windowWithAll).toBe(oldBotStart);
  expect(windowWithoutBots).toBe(oldDailyStart);
  expect(windowWithoutBotsOrDaily).toBeGreaterThan(oldDailyStart);
});

test("annotates game, bot, and daily move markers with data-outcome while preserving className and omitting on activities", () => {
  const { context, el } = setupChart({
    extraContext: {
      isBotGame: utils.isBotGame,
      getPgnTag: utils.getPgnTag,
      parseTimeControl: utils.parseTimeControl,
      parseMovesWithClocks: utils.parseMovesWithClocks,
      computeDurations: utils.computeDurations,
    },
  });
  const base = new Date(2026, 0, 15, 10, 0, 0).getTime() / 1000;
  const late = new Date(2026, 0, 15, 23, 50, 0).getTime() / 1000;
  const games = [
    {
      start_time: base,
      end_time: base + 600,
      time_class: "rapid",
      id: "w1",
      white: { username: "Alice", result: "win" },
      black: { username: "Bob", result: "resigned" },
    },
    {
      start_time: base + 900,
      end_time: base + 1200,
      time_class: "blitz",
      id: "l1",
      white: { username: "Alice", result: "checkmated" },
      black: { username: "Carol", result: "win" },
    },
    {
      start_time: base + 1500,
      end_time: base + 1800,
      time_class: "bullet",
      id: "d1",
      white: { username: "Alice", result: "agreed" },
      black: { username: "Dave", result: "agreed" },
    },
    {
      start_time: base + 2100,
      end_time: base + 2400,
      time_class: "rapid",
      id: "u1",
      white: { username: "Eve", result: "win" },
      black: { username: "Frank", result: "resigned" },
    },
    {
      start_time: base + 2700,
      end_time: base + 3300,
      time_class: "rapid",
      id: "b1",
      white: { username: "Alice", result: "win" },
      black: { username: "Bot", title: "BOT", result: "resigned" },
    },
    {
      is_ongoing: true,
      last_activity: base + 3400,
      time_class: "daily",
      white: { username: "Alice" },
      black: { username: "BotDaily", title: "BOT" },
    },
    {
      start_time: base + 3500,
      end_time: base + 4200,
      time_class: "daily",
      id: "df1",
      white: { username: "Alice", result: "timeout" },
      black: { username: "Heidi", result: "win" },
      pgn: `[White "Alice"]
[Black "Heidi"]
[TimeControl "1/259200"]
[Result "0-1"]

1. e4 {[%clk 0:00:10]} 0-1`,
    },
    utils.normalizeOngoingDailyGame({
      url: "https://www.chess.com/game/daily/555",
      white: "https://api.chess.com/pub/player/alice",
      black: "https://api.chess.com/pub/player/grace",
      start_time: base + 4500,
      last_activity: base + 5100,
      time_control: "1/259200",
      time_class: "daily",
      pgn: `[White "Alice"]
[Black "Grace"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 72:00:00]} *`,
    }),
    utils.normalizeOngoingDailyGame({
      url: "https://www.chess.com/game/daily/556",
      white: "https://api.chess.com/pub/player/ivy",
      black: "https://api.chess.com/pub/player/jack",
      start_time: base + 5200,
      last_activity: base + 5600,
      time_control: "1/259200",
      time_class: "daily",
      pgn: `[White "Ivy"]
[Black "Jack"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 72:00:00]} *`,
    }),
    {
      start_time: late,
      end_time: late + 1200,
      time_class: "rapid",
      id: "m1",
      white: { username: "Alice", result: "win" },
      black: { username: "MidKnight", result: "resigned" },
    },
  ];
  const activities = [
    { type: "puzzle", category: "puzzle", timestamp: base + 5400, label: "Puzzle peak", detail: "rating 1900", url: "https://www.chess.com/member/Alice/stats/puzzles" },
    { type: "club", category: "other", timestamp: base + 7200, label: "Joined club", detail: "Zurich Chess", url: "https://www.chess.com/club/zurich-chess" },
  ];

  context.renderChart(games, "Alice", activities);
  const rows = el("todChart").children.slice(1); // newest-first: Jan 16, Jan 15
  expect(rows).toHaveLength(2);

  // Midnight-split interval preserves data-outcome on both days
  const jan16Markers = rows[0].children[1].children;
  expect(jan16Markers).toHaveLength(1);
  expect(jan16Markers[0].className).toBe("tod-block tod-block-rapid");
  expect(jan16Markers[0].attributes["data-outcome"]).toBe("win");

  const markers = rows[1].children[1].children;
  expect(markers[0].className).toBe("tod-block tod-block-rapid");
  expect(markers[0].attributes["data-outcome"]).toBe("win");
  expect(markers[1].className).toBe("tod-block tod-block-blitz");
  expect(markers[1].attributes["data-outcome"]).toBe("loss");
  expect(markers[2].className).toBe("tod-block tod-block-bullet");
  expect(markers[2].attributes["data-outcome"]).toBe("draw");
  expect(markers[3].className).toBe("tod-block tod-block-rapid");
  expect(markers[3].attributes["data-outcome"]).toBe("unknown");
  expect(markers[4].className).toBe("tod-block tod-block-bot");
  expect(markers[4].attributes["data-outcome"]).toBe("win");
  expect(markers[5].className).toBe("tod-block tod-block-bot tod-block-ongoing");
  expect(markers[5].attributes["data-outcome"]).toBe("ongoing");
  expect(markers[6].className).toBe("tod-move");
  expect(markers[6].attributes["data-outcome"]).toBe("loss");
  expect(markers[7].className).toBe("tod-move tod-move-ongoing");
  expect(markers[7].attributes["data-outcome"]).toBe("ongoing");
  // Midnight-split start segment on Jan 15
  expect(markers[8].attributes["data-outcome"]).toBe("win");
  // Activities omit data-outcome
  expect(markers[9].className).toBe("tod-activity tod-activity-puzzle");
  expect(markers[9].attributes["data-outcome"]).toBeUndefined();
  expect(markers[10].className).toBe("tod-activity tod-activity-other");
  expect(markers[10].attributes["data-outcome"]).toBeUndefined();

  // Ongoing game with no matching username still includes (ongoing) in description
  const ongoingUnknownUser = {
    is_ongoing: true,
    start_time: base,
    last_activity: base + 600,
    time_class: "rapid",
    white: { username: "Ivy" },
    black: { username: "Jack" },
  };
  const desc = context.buildMarkerDescription(
    { kind: "game", isPoint: false, from: 0, to: 600, label: "rapid", game: ongoingUnknownUser },
    "Alice",
    { ongoing: true, outcome: "ongoing" }
  );
  expect(desc).toBe("rapid: 00:00–00:10 (ongoing)");
});

test("on-page Game outcome radiogroup defaults to Top cap, navigates Off/Top cap/Full color, updates legend separators, and persists resiliently", () => {
  const localStorage = makeStorage();
  const { context, document, el } = setupChart({ localStorage });

  function expectRadioState(activeMode) {
    const map = {
      type: el("colorModeTypeBtn"),
      both: el("colorModeBothBtn"),
      outcome: el("colorModeOutcomeBtn"),
    };
    for (const [mode, btn] of Object.entries(map)) {
      const active = mode === activeMode;
      expect(btn.attributes["aria-checked"]).toBe(active ? "true" : "false");
      expect(btn.tabIndex).toBe(active ? 0 : -1);
    }
  }

  // Defaults: Top cap ("both") mode active, all types enabled
  expectRadioState("both");
  expect(el("todChart").classList.contains("tod-mode-both")).toBe(true);
  expect(el("todControls").classList.contains("tod-mode-outcome")).toBe(false);
  expect(el("legendOngoingDaily").style.display).toBe("");
  expect(el("legendOngoingDailySep").style.display).toBe("");
  expect(el("legendOutcomeCaps").style.display).toBe("");
  expect(el("legendOutcomesSolid").style.display).toBe("none");
  expect(el("legendDayTypesSep").style.display).toBe("");

  // Keyboard navigation in left-to-right order: Top cap + ArrowRight -> Full color
  const preventDefault = jest.fn();
  el("colorModeBothBtn").listeners.keydown({ key: "ArrowRight", preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(el("colorModeOutcomeBtn"));
  expectRadioState("outcome");
  expect(localStorage.getItem("chess_time_tod_color_mode")).toBe("outcome");
  expect(el("todChart").classList.contains("tod-mode-outcome")).toBe(true);
  expect(el("todControls").classList.contains("tod-mode-outcome")).toBe(true);
  expect(el("colorModeAnnounce").textContent).toContain("Full color");
  expect(el("legendOngoingDaily").style.display).toBe("none");
  expect(el("legendOngoingDailySep").style.display).toBe("none");
  expect(el("legendOutcomeCaps").style.display).toBe("none");
  expect(el("legendOutcomesSolid").style.display).toBe("");
  expect(el("legendOutcomesPuzzle").style.display).toBe("");
  expect(el("legendOutcomesOther").style.display).toBe("");
  expect(el("legendDayTypesSep").style.display).toBe("");

  // Toggling Puzzle / Other off hides their legend items in Full color mode
  el("filterTypePuzzleBtn").listeners.click();
  expect(el("legendOutcomesPuzzle").style.display).toBe("none");
  expect(el("legendOutcomesOther").style.display).toBe("");
  el("filterTypeOtherBtn").listeners.click();
  expect(el("legendOutcomesOther").style.display).toBe("none");
  el("filterTypePuzzleBtn").listeners.click();
  el("filterTypeOtherBtn").listeners.click();

  // Full color + ArrowRight wraps to Off ("type")
  el("colorModeOutcomeBtn").listeners.keydown({ key: "ArrowRight", preventDefault });
  expect(document.activeElement).toBe(el("colorModeTypeBtn"));
  expectRadioState("type");
  expect(el("todChart").classList.contains("tod-mode-type")).toBe(true);
  expect(el("todControls").classList.contains("tod-mode-outcome")).toBe(false);
  expect(el("legendOngoingDaily").style.display).toBe("");
  expect(el("legendOngoingDailySep").style.display).toBe("none");
  expect(el("legendOutcomeCaps").style.display).toBe("none");
  expect(el("legendOutcomesSolid").style.display).toBe("none");
  expect(el("legendDayTypesSep").style.display).toBe("");

  // In Off mode with Daily disabled, dayTypesSep hides so there is no leading separator
  el("filterTypeDailyBtn").listeners.click();
  expect(el("legendOngoingDaily").style.display).toBe("none");
  expect(el("legendDayTypesSep").style.display).toBe("none");

  // In Top cap mode with Daily disabled, ongoingDailySep hides and dayTypesSep stays visible
  el("colorModeTypeBtn").listeners.keydown({ key: "ArrowRight", preventDefault });
  expectRadioState("both");
  expect(el("legendOngoingDaily").style.display).toBe("none");
  expect(el("legendOngoingDailySep").style.display).toBe("none");
  expect(el("legendOutcomeCaps").style.display).toBe("");
  expect(el("legendDayTypesSep").style.display).toBe("");

  // Home jumps to Off, End jumps to Full color, ArrowLeft moves to Top cap
  el("colorModeBothBtn").listeners.keydown({ key: "Home", preventDefault });
  expectRadioState("type");
  el("colorModeTypeBtn").listeners.keydown({ key: "End", preventDefault });
  expectRadioState("outcome");
  el("colorModeOutcomeBtn").listeners.keydown({ key: "ArrowLeft", preventDefault });
  expectRadioState("both");

  // renderChart preserves active Outcome mode across re-renders
  el("colorModeOutcomeBtn").listeners.click();
  context.renderChart([], "Alice");
  expect(el("todChart").classList.contains("tod-mode-outcome")).toBe(true);

  // Reloading restores persisted Full color mode
  const reloaded = setupChart({ localStorage });
  expect(reloaded.el("colorModeOutcomeBtn").attributes["aria-checked"]).toBe("true");
  expect(reloaded.el("todChart").classList.contains("tod-mode-outcome")).toBe(true);

  // Invalid setColorMode is ignored and invalid stored color_mode falls back to default "both"
  reloaded.context.setColorMode("neon-rainbow");
  expect(localStorage.getItem("chess_time_tod_color_mode")).toBe("outcome");
  const badStorage = makeStorage();
  badStorage.setItem("chess_time_tod_color_mode", "neon-rainbow");
  const withBadMode = setupChart({ localStorage: badStorage });
  expect(withBadMode.el("colorModeBothBtn").attributes["aria-checked"]).toBe("true");
  expect(withBadMode.el("todChart").classList.contains("tod-mode-both")).toBe(true);

  // A throwing getItem on an earlier key does not prevent reading later outcome preferences
  const flakyStorage = {
    getItem(key) {
      if (key === "chess_time_tod_holiday_region") throw new Error("blocked");
      if (key === "chess_time_tod_color_mode") return "outcome";
      return null;
    },
    setItem() {},
    removeItem() {},
  };
  const withFlakyStorage = setupChart({ localStorage: flakyStorage });
  expect(withFlakyStorage.el("colorModeOutcomeBtn").attributes["aria-checked"]).toBe("true");
  expect(withFlakyStorage.el("todChart").classList.contains("tod-mode-outcome")).toBe(true);
});



