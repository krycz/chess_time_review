const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const utils = require("./utils.js");
const source = fs.readFileSync(path.join(__dirname, "time_of_day.js"), "utf8");

function setupChart() {
  class Element {
    constructor(tagName) {
      this.tagName = (tagName || "div").toLowerCase();
      this.children = [];
      this.style = {};
      this.attributes = {};
      this.listeners = {};
      this.classList = {
        add: () => {},
        toggle: () => {},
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
  const context = {
    ...utils,
    document,
    el,
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) }),
    URLSearchParams,
    window: { location: { search: "" }, innerWidth: 1000, innerHeight: 800 },
    isBotGame: () => false,
    getPgnTag: () => null,
    parseTimeControl: () => ({}),
    parseMovesWithClocks: () => [],
    computeDurations: () => [{ color: "w", duration: 1800 }],
  };
  vm.runInNewContext(source, context);
  return { context, document, el };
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

test("timeline uses local wall time across daylight-saving transitions and midnight", () => {
  const script = `
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const utils = require(${JSON.stringify(path.join(__dirname, "utils.js"))});
    const source = fs.readFileSync(${JSON.stringify(path.join(__dirname, "time_of_day.js"))}, "utf8");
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

test("ongoing daily games decode remaining clocks, render with ongoing style, and link directly to Chess.com", () => {
  const elements = {};
  class Element {
    constructor(tagName) {
      this.tagName = (tagName || "div").toLowerCase();
      this.children = [];
      this.style = {};
      this.attributes = {};
      this.listeners = {};
      this.classList = { add: () => {}, toggle: () => {} };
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
    focus() {}
  }
  const el = (id) => elements[id] || (elements[id] = new Element("div"));
  const context = {
    ...utils,
    document: { createElement: (tag) => new Element(tag), querySelectorAll: () => [], activeElement: null },
    el,
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) }),
    URLSearchParams,
    window: { location: { search: "" }, innerWidth: 1000, innerHeight: 800 },
  };
  vm.runInNewContext(source, context);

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
  const context = {
    ...utils,
    el: () => ({ addEventListener: () => {}, focus: () => {} }),
    document: { querySelectorAll: () => [], getElementById: () => null },
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) }),
    window: { location: { search: "" } },
    URLSearchParams,
  };
  vm.runInNewContext(source, context);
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


