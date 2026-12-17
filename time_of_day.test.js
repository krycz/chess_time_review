const fs = require("fs");
const vm = require("vm");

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
