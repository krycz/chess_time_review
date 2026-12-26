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
  expect(rows[0].children[0].attributes.title).toBe("Public holiday: St. Stephen's Day (Stephanstag)");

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

  await context.setHolidayRegion("CH-ZH");
  expect(el("holidayStatus").textContent).toContain("Loaded 9 public holidays for Switzerland — Canton Zurich");
  expect(el("holidayStatus").textContent).toContain("(offline calendar)");

  const goodFriday2026 = new Date(2026, 3, 3, 15, 0).getTime() / 1000;
  context.renderChart([
    { start_time: goodFriday2026, end_time: goodFriday2026 + 600, time_class: "rapid", id: "gf" },
  ], "Alice");
  const row = el("todChart").children[1];
  expect(row.className).toBe("tod-row tod-row-weekday tod-row-holiday");
  expect(row.children[0].attributes.title).toBe("Public holiday: Good Friday (Karfreitag)");

  // Non-Swiss country surfaces error cleanly without throwing
  await context.setHolidayRegion("US");
  expect(el("holidayStatus").textContent).toBe("Could not load public holidays for United States.");
  expect(el("holidayStatus").classList.contains("error")).toBe(true);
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
