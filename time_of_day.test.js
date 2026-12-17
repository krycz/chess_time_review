const fs = require("fs");
const vm = require("vm");
const { execFileSync } = require("child_process");

const source = fs.readFileSync(`${__dirname}/time_of_day.js`, "utf8");

function setupChart() {
  class Element {
    constructor() {
      this.children = [];
      this.style = {};
      this.attributes = {};
      this.listeners = {};
    }
    set innerHTML(value) {
      this.children = value ? [new Element(), new Element()] : [];
    }
    get lastChild() { return this.children[this.children.length - 1]; }
    appendChild(child) { this.children.push(child); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    getBoundingClientRect() { return { left: 100, bottom: 200 }; }
    focus() { document.activeElement = this; }
  }
  const elements = {};
  const document = {
    createElement: () => new Element(),
    activeElement: null,
  };
  const el = (id) => elements[id] || (elements[id] = new Element());
  const context = {
    document, el, URLSearchParams,
    window: { location: { search: "" } },
    isBotGame: () => false,
    getPgnTag: () => null,
    parseTimeControl: () => ({}),
    parseMovesWithClocks: () => [],
    computeDurations: () => [{ color: "w", duration: 1800 }],
  };
  vm.runInNewContext(source, context);
  return { context, document, el };
}

test("timeline markers expose their date and times to keyboard and screen-reader users", () => {
  const { context, document, el } = setupChart();
  const start = new Date(2026, 0, 15, 10).getTime() / 1000;
  const date = new Date(start * 1000).toLocaleDateString(undefined, {
    weekday: "short", year: "numeric", month: "short", day: "numeric",
  });
  context.renderChart([
    { start_time: start, end_time: start + 3600, time_class: "blitz" },
    { start_time: start + 7200, end_time: start + 9000, time_class: "daily", pgn: "moves", white: "Alice" },
  ], "Alice");

  const markers = el("todChart").children[1].children[1].children;
  expect(markers.map((marker) => marker.attributes["aria-label"])).toEqual([
    `${date}: blitz: 10:00–11:00`,
    `${date}: Daily move ~12:30`,
  ]);
  for (const marker of markers) {
    expect(marker.tabIndex).toBe(0);
    expect(marker.attributes.role).toBe("img");
    marker.focus();
    marker.listeners.focus();
    expect(el("todTooltip").textContent).toBe(marker.attributes["aria-label"].slice(date.length + 2));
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

test("timeline uses local wall time across daylight-saving transitions and midnight", () => {
  const script = `
    const fs = require("fs");
    const vm = require("vm");
    const source = fs.readFileSync(${JSON.stringify(`${__dirname}/time_of_day.js`)}, "utf8");
    const setupChart = ${setupChart.toString()};
    const { context, el } = setupChart();
    const ts = (s) => Date.parse(s) / 1000;
    const intervals = (start, end) => Array.from(context.buildDayIntervals([{
      start_time: ts(start), end_time: ts(end), time_class: "blitz"
    }], "Alice"), ([day, value]) => [day, value.intervals.map(({from, to}) => [from, to])]);
    context.renderChart([{
      start_time: ts("2026-03-08T06:30:00Z"),
      end_time: ts("2026-03-08T07:00:00Z"),
      time_class: "daily", pgn: "moves", white: "Alice"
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
