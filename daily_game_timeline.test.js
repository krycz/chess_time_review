const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const utils = require("./utils.js");
Object.assign(global, utils);

const {
  getDailyMoveProgressPoints,
  generateTimelineTicks,
  packTimelineRows,
} = require("./daily_game_timeline.js");

describe("getDailyMoveProgressPoints", () => {
  test("computes normalized [timeFraction, moveFraction] points for a daily game", () => {
    const game = {
      time_class: "daily",
      time_control: "1/259200",
      pgn: `[Event "Let's Play!"]
[TimeControl "1/259200"]

1. e4 {[%clk 0:01:00]} e5 {[%clk 0:03:00]} 1-0`,
    };
    const pts = getDailyMoveProgressPoints(game);
    expect(pts).toEqual([
      [0, 0],
      [0.25, 0.5],
      [1, 1],
    ]);
  });

  test("returns null when more than 20% of plies lack clock durations", () => {
    const game = {
      time_class: "daily",
      pgn: `[Event "Daily"]

1. e4 e5 2. Nf3 Nc6 *`,
    };
    expect(getDailyMoveProgressPoints(game)).toBeNull();
  });
});

describe("generateTimelineTicks across DST transitions", () => {
  test("does not duplicate calendar dates across fall-back DST in America/New_York", () => {
    const script = `
      const utils = require(${JSON.stringify(path.join(__dirname, "utils.js"))});
      Object.assign(global, utils);
      const { generateTimelineTicks } = require(${JSON.stringify(path.join(__dirname, "daily_game_timeline.js"))});
      // Oct 27 -> Nov 6, 2026 (10-day span crossing Nov 1 DST fall-back -> 1-day ticks)
      const start = Date.UTC(2026, 9, 27, 0, 0, 0) / 1000;
      const end = Date.UTC(2026, 10, 6, 0, 0, 0) / 1000;
      const ticks = generateTimelineTicks(start, end);
      console.log(JSON.stringify(ticks.map(t => ({
        label: t.label,
        hour: new Date(t.ts * 1000).getHours()
      }))));
    `;
    const ticks = JSON.parse(
      execFileSync(process.execPath, ["-e", script], {
        env: { ...process.env, TZ: "America/New_York" },
        encoding: "utf8",
      })
    );
    const labels = ticks.map((t) => t.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const tick of ticks) {
      expect(tick.hour).toBe(0);
    }
  });

  test("caps tick density on multi-year spans", () => {
    const start = Date.UTC(2020, 0, 1) / 1000;
    const end = Date.UTC(2026, 0, 1) / 1000;
    const ticks = generateTimelineTicks(start, end);
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks.length).toBeLessThan(20);
  });
});

describe("packTimelineRows", () => {
  test("packs non-overlapping games onto the same row and separates overlapping games", () => {
    const games = [
      {
        time_class: "daily",
        start_time: 1000,
        end_time: 2000,
        white: { username: "kr_cz", result: "win" },
        black: { username: "opp1", result: "resigned" },
        url: "https://www.chess.com/game/daily/1",
      },
      {
        time_class: "daily",
        start_time: 1500,
        end_time: 2500,
        white: { username: "opp2", result: "win" },
        black: { username: "kr_cz", result: "timeout" },
        url: "https://www.chess.com/game/daily/2",
      },
      {
        time_class: "daily",
        start_time: 2000,
        end_time: 3000,
        white: { username: "kr_cz", result: "agreed" },
        black: { username: "opp3", result: "agreed" },
        url: "https://www.chess.com/game/daily/3",
      },
      {
        time_class: "daily",
        start_time: 1000,
        end_time: 2000,
        white: { username: "kr_cz" },
        black: { username: "Coach-Bot", title: "BOT" },
      },
    ];

    const { withTimes, packedRows } = packTimelineRows(games, "kr_cz");
    expect(withTimes).toHaveLength(3);
    expect(packedRows).toHaveLength(2);
    expect(packedRows[0].map((r) => r.opponent)).toEqual(["opp1", "opp3"]);
    expect(packedRows[0].map((r) => r.outcome)).toEqual(["win", "draw"]);
    expect(packedRows[0][0].reviewUrl).toBe("index.html?user=kr_cz&game=daily%2F1");
    expect(packedRows[1].map((r) => r.opponent)).toEqual(["opp2"]);
    expect(packedRows[1][0].outcome).toBe("loss");
  });

  test("parses PGN [Date] + [StartTime] as UTC even when viewer is in America/Los_Angeles", () => {
    const script = `
      const utils = require(${JSON.stringify(path.join(__dirname, "utils.js"))});
      Object.assign(global, utils);
      const { packTimelineRows } = require(${JSON.stringify(path.join(__dirname, "daily_game_timeline.js"))});
      const endUtc = Date.UTC(2026, 5, 10, 15, 0, 0) / 1000;
      const pgn = '[Date "2026.06.10"]\\n[StartTime "12:00:00"]\\n\\n1. e4 {[%clk 0:01:00]} 1-0';
      const { withTimes } = packTimelineRows([{
        time_class: "daily",
        end_time: endUtc,
        pgn,
        white: { username: "kr_cz", result: "win" },
        black: { username: "opp", result: "resigned" }
      }], "kr_cz");
      console.log(JSON.stringify(withTimes.map(x => ({ start: x.start, end: x.end, dur: x.end - x.start }))));
    `;
    const out = JSON.parse(
      execFileSync(process.execPath, ["-e", script], {
        env: { ...process.env, TZ: "America/Los_Angeles" },
        encoding: "utf8",
      })
    );
    expect(out).toEqual([
      {
        start: Date.UTC(2026, 5, 10, 12, 0, 0) / 1000,
        end: Date.UTC(2026, 5, 10, 15, 0, 0) / 1000,
        dur: 3 * 3600,
      },
    ]);
  });
});

describe("daily_game_timeline interaction, jitter click preservation, and teardown", () => {
  function createMockDom() {
    class MockEl {
      constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.attributes = {};
        this.listeners = {};
        this.captureListeners = {};
        this.className = "";
        this.textContent = "";
      }
      set innerHTML(v) {
        if (!v) this.children = [];
      }
      appendChild(c) {
        if (c && c.isFragment) this.children.push(...c.children);
        else this.children.push(c);
      }
      setAttribute(k, v) {
        this.attributes[k] = v;
      }
      addEventListener(name, fn, capture) {
        if (capture === true) this.captureListeners[name] = fn;
        else this.listeners[name] = fn;
      }
      getBoundingClientRect() {
        return { left: 0, top: 10, right: 200, width: 1000, height: 30 };
      }
      focus() {}
    }

    const elements = {};
    const el = (id) => (elements[id] ||= new MockEl("div"));
    const winListeners = {};
    const windowObj = {
      location: { search: "" },
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener: jest.fn((name, fn) => {
        winListeners[name] = fn;
      }),
      removeEventListener: jest.fn((name, fn) => {
        if (winListeners[name] === fn) delete winListeners[name];
      }),
    };
    const documentObj = {
      createElement: (tag) => new MockEl(tag),
      createElementNS: (_ns, tag) => new MockEl(tag),
      createDocumentFragment: () => ({
        isFragment: true,
        children: [],
        appendChild(c) {
          this.children.push(c);
        },
      }),
      querySelectorAll: () => [],
      getElementById: el,
      activeElement: null,
    };
    return { elements, el, winListeners, windowObj, documentObj };
  }

  test("preserves bar DOM node and allows click on <=4px jitter, suppresses click after real drag, and cleans up on empty rebuild", () => {
    const source = fs.readFileSync(path.join(__dirname, "daily_game_timeline.js"), "utf8");
    const { elements, el, winListeners, windowObj, documentObj } = createMockDom();
    const context = vm.createContext({
      ...utils,
      el,
      document: documentObj,
      window: windowObj,
      fetch: jest.fn(),
      createCachedArchiveFetch: (fn) => fn,
      URLSearchParams,
    });
    vm.runInContext(source, context);

    const games = [
      {
        time_class: "daily",
        start_time: 100000,
        end_time: 200000,
        white: { username: "kr_cz", result: "win" },
        black: { username: "opp1", result: "resigned" },
        url: "https://www.chess.com/game/daily/77",
      },
    ];
    context.buildTimeline(games, "kr_cz");

    const viewport = elements.timelineChart.children[1];
    const rowsEl = viewport.children[1].children[1];
    const barBefore = rowsEl.children[0].children[0];
    const leftBefore = barBefore.style.left;

    // 2px pointer jitter should NOT move the timeline, destroy the bar, or suppress click
    viewport.listeners.mousedown({ button: 0, clientX: 100 });
    winListeners.mousemove({ clientX: 102, buttons: 1 });
    winListeners.mouseup();

    expect(rowsEl.children[0].children[0]).toBe(barBefore);
    expect(barBefore.style.left).toBe(leftBefore);
    const jitterClick = { preventDefault: jest.fn(), stopPropagation: jest.fn() };
    viewport.captureListeners.click(jitterClick);
    expect(jitterClick.preventDefault).not.toHaveBeenCalled();

    // 50px real drag updates bar geometry in-place (preserving DOM identity & focus) and suppresses click
    viewport.listeners.mousedown({ button: 0, clientX: 100 });
    winListeners.mousemove({ clientX: 150, buttons: 1 });
    winListeners.mouseup();

    expect(rowsEl.children[0].children[0]).toBe(barBefore);
    expect(barBefore.style.left).not.toBe(leftBefore);
    const dragClick = { preventDefault: jest.fn(), stopPropagation: jest.fn() };
    viewport.captureListeners.click(dragClick);
    expect(dragClick.preventDefault).toHaveBeenCalledTimes(1);

    // Rebuilding with empty games clears chart DOM and removes window listeners
    context.buildTimeline([], "kr_cz");
    expect(elements.timelineChart.children).toHaveLength(0);
    expect(winListeners.mousemove).toBeUndefined();
    expect(winListeners.mouseup).toBeUndefined();
  });
});

describe("daily_game_timeline async session race protection", () => {
  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  test("ignores stale loadArchivesForUser and loadAdditionalMonth responses after user switch", async () => {
    const source = fs.readFileSync(path.join(__dirname, "daily_game_timeline.js"), "utf8");
    const elements = {};
    const el = (id) =>
      (elements[id] ||= {
        style: {},
        textContent: "",
        innerHTML: "",
        value: "",
        disabled: false,
        classList: { toggle: jest.fn() },
        addEventListener: jest.fn(),
        focus: jest.fn(),
      });

    const oldExtra = deferred();
    const oldExtraStarted = deferred();
    const fetchMock = jest.fn(async (url) => {
      if (url === "old-month-1") {
        return {
          ok: true,
          status: 200,
          json: () => {
            oldExtraStarted.resolve();
            return oldExtra.promise;
          },
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ archives: ["new-month-1", "new-month-2"] }),
      };
    });

    const context = vm.createContext({
      ...utils,
      el,
      fetch: fetchMock,
      createCachedArchiveFetch: (fn) => fn,
      ensureCurrentMonthArchive: (a) => a,
      loadRecentGamesFromArchives: jest.fn(async () => ({
        games: [{ id: "new-game", time_class: "daily" }],
        archivesLoaded: 1,
        droppedLatestArchive: false,
        failedArchives: [],
        rateLimited: false,
      })),
      window: { location: { search: "" } },
      URLSearchParams,
    });
    vm.runInContext(source, context);
    context.buildTimeline = jest.fn();

    vm.runInContext(
      'sessionArchives = ["old-month-1", "old-month-2"]; sessionArchivesLoaded = 1; sessionUsername = "old"; sessionGames = [{ id: "old-game" }];',
      context
    );

    const pendingOldMonth = context.loadAdditionalMonth();
    await oldExtraStarted.promise;
    await context.loadArchivesForUser("new_user");

    oldExtra.resolve({ games: [{ id: "stale-old-extra" }] });
    await pendingOldMonth;

    const finalState = JSON.parse(
      vm.runInContext("JSON.stringify({ sessionUsername, sessionGames, sessionArchivesLoaded })", context)
    );
    expect(finalState.sessionUsername).toBe("new_user");
    expect(finalState.sessionGames).toEqual([{ id: "new-game", time_class: "daily" }]);
    expect(finalState.sessionArchivesLoaded).toBe(1);
  });

  test("includes ongoing daily games in progress curves, row packing, direct Chess.com links, and tooltips", () => {
    const ongoingGame = utils.normalizeOngoingDailyGame({
      url: "https://www.chess.com/game/daily/888",
      white: "https://api.chess.com/pub/player/kr_cz",
      black: "https://api.chess.com/pub/player/rival",
      start_time: 100000,
      last_activity: 103600,
      move_by: 362800,
      turn: "white",
      time_control: "1/259200",
      time_class: "daily",
      pgn: `[White "kr_cz"]
[Black "rival"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 71:45:00]} 1... e5 {[%clk 71:15:00]} *`,
    });

    // Progress curve spans [start, last_activity] (3600s) out of [start, now] (7200s) -> activeFrac = 0.5, plus flat tail to [1, 1]
    const pts = getDailyMoveProgressPoints(ongoingGame, { start: 100000, end: 107200 });
    expect(pts).toEqual([
      [0, 0],
      [0.125, 0.5],
      [0.5, 1],
      [1, 1],
    ]);

    const { withTimes, packedRows } = packTimelineRows([ongoingGame], "kr_cz", { nowSec: 107200 });
    expect(withTimes).toHaveLength(1);
    expect(packedRows[0][0]).toMatchObject({
      outcome: "ongoing",
      isOngoing: true,
      opponent: "rival",
      start: 100000,
      end: 107200,
      reviewUrl: null,
      gameUrl: "https://www.chess.com/game/daily/888",
    });

    // Verify rendered bar links directly to Chess.com and tooltip shows in-progress turn info
    const source = fs.readFileSync(path.join(__dirname, "daily_game_timeline.js"), "utf8");
    const elements = {};
    class MockEl {
      constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.attributes = {};
        this.listeners = {};
        this.captureListeners = {};
        this.className = "";
        this.textContent = "";
      }
      set innerHTML(v) {
        if (!v) this.children = [];
      }
      appendChild(c) {
        if (c && c.isFragment) this.children.push(...c.children);
        else this.children.push(c);
      }
      setAttribute(k, v) {
        this.attributes[k] = v;
      }
      addEventListener(name, fn, capture) {
        if (capture === true) this.captureListeners[name] = fn;
        else this.listeners[name] = fn;
      }
      getBoundingClientRect() {
        return { left: 0, top: 10, right: 200, width: 1000, height: 30 };
      }
      focus() {}
    }
    const el = (id) => (elements[id] ||= new MockEl("div"));
    const context = vm.createContext({
      ...utils,
      el,
      document: {
        createElement: (tag) => new MockEl(tag),
        createElementNS: (_ns, tag) => new MockEl(tag),
        createDocumentFragment: () => ({
          isFragment: true,
          children: [],
          appendChild(c) {
            this.children.push(c);
          },
        }),
        querySelectorAll: () => [],
        getElementById: el,
        activeElement: null,
      },
      window: {
        location: { search: "" },
        innerWidth: 1000,
        innerHeight: 800,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      fetch: jest.fn(),
      createCachedArchiveFetch: (fn) => fn,
      URLSearchParams,
    });
    vm.runInContext(source, context);
    context.buildTimeline([ongoingGame], "kr_cz");

    const viewport = elements.timelineChart.children[1];
    const bar = viewport.children[1].children[1].children[0].children[0];
    expect(bar.className).toBe("game-bar game-bar-ongoing");
    expect(bar.href).toBe("https://www.chess.com/game/daily/888");
    expect(bar.target).toBe("_blank");
    expect(bar.rel).toBe("noopener noreferrer");
    expect(bar.attributes["aria-label"]).toContain("vs rival (ongoing)");

    bar.listeners.mouseenter({ clientX: 50, clientY: 50 });
    expect(elements.gameTooltip.textContent).toContain("In progress ⏳");
    expect(elements.gameTooltip.textContent).toContain("Turn: Your move");
    expect(elements.gameTooltip.textContent).toContain("Click: open on Chess.com");
  });

  test("loadArchivesForUser fetches ongoing daily games, deduplicates against archives, and supports ongoing-only accounts", async () => {
    const source = fs.readFileSync(path.join(__dirname, "daily_game_timeline.js"), "utf8");
    const elements = {};
    const el = (id) =>
      (elements[id] ||= {
        style: {},
        textContent: "",
        innerHTML: "",
        value: "",
        disabled: false,
        classList: { toggle: jest.fn() },
        addEventListener: jest.fn(),
        focus: jest.fn(),
      });

    const fetchMock = jest.fn(async (url) => {
      if (url.endsWith("/games/archives")) {
        return { ok: true, status: 200, json: async () => ({ archives: [] }) };
      }
      if (url.endsWith("/games")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            games: [
              {
                url: "https://www.chess.com/game/daily/555",
                white: "https://api.chess.com/pub/player/onlyongoing",
                black: "https://api.chess.com/pub/player/opp",
                start_time: 1000,
                last_activity: 2000,
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const context = vm.createContext({
      ...utils,
      el,
      fetch: fetchMock,
      createCachedArchiveFetch: (fn) => fn,
      ensureCurrentMonthArchive: (a) => a,
      loadRecentGamesFromArchives: jest.fn(),
      window: { location: { search: "" } },
      URLSearchParams,
    });
    vm.runInContext(source, context);
    context.buildTimeline = jest.fn();

    await context.loadArchivesForUser("onlyongoing");

    const finalState = JSON.parse(
      vm.runInContext("JSON.stringify({ sessionGames, sessionArchivesLoaded })", context)
    );
    expect(finalState.sessionArchivesLoaded).toBe(0);
    expect(finalState.sessionGames).toHaveLength(1);
    expect(finalState.sessionGames[0].is_ongoing).toBe(true);
    expect(elements.status.textContent).toBe("Loaded 1 ongoing daily game.");
    expect(context.buildTimeline).toHaveBeenCalledTimes(1);
  });

  test("returns null progress curve when activeFrac is 0 and surfaces ongoing fetch failures", async () => {
    const zeroSpanGame = utils.normalizeOngoingDailyGame({
      url: "https://www.chess.com/game/daily/889",
      white: "https://api.chess.com/pub/player/kr_cz",
      black: "https://api.chess.com/pub/player/rival",
      start_time: 100000,
      last_activity: 100000,
      time_control: "1/259200",
      time_class: "daily",
      pgn: `[White "kr_cz"]
[Black "rival"]
[TimeControl "1/259200"]
[Result "*"]

1. e4 {[%clk 71:45:00]} *`,
    });
    expect(getDailyMoveProgressPoints(zeroSpanGame, { start: 100000, end: 107200 })).toBeNull();

    const source = fs.readFileSync(path.join(__dirname, "daily_game_timeline.js"), "utf8");
    const elements = {};
    const el = (id) =>
      (elements[id] ||= {
        style: {},
        textContent: "",
        innerHTML: "",
        value: "",
        disabled: false,
        classList: { toggle: jest.fn() },
        addEventListener: jest.fn(),
        focus: jest.fn(),
      });

    const context = vm.createContext({
      ...utils,
      el,
      fetch: jest.fn(async (url) => {
        if (url.endsWith("/games/archives")) {
          return { ok: true, status: 200, json: async () => ({ archives: ["m1"] }) };
        }
        return { ok: false, status: 503, json: async () => ({}) };
      }),
      createCachedArchiveFetch: (fn) => fn,
      ensureCurrentMonthArchive: (a) => a,
      loadRecentGamesFromArchives: jest.fn(async () => ({
        games: [{ url: "https://www.chess.com/game/daily/1", end_time: 2100, time_class: "daily" }],
        archivesLoaded: 1,
        droppedLatestArchive: false,
        failedArchives: [],
        rateLimited: false,
      })),
      window: { location: { search: "" } },
      URLSearchParams,
    });
    vm.runInContext(source, context);
    context.buildTimeline = jest.fn();

    await context.loadArchivesForUser("alice");
    expect(elements.status.textContent).toBe(
      "Loaded 1 games (1 daily) from 1 recent archive (ongoing daily games unavailable)."
    );

    // Empty archives + 429 on /games surfaces rate limit error
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) return { ok: true, status: 200, json: async () => ({ archives: [] }) };
      return { ok: false, status: 429, json: async () => ({}) };
    });
    await context.loadArchivesForUser("newbie");
    expect(elements.status.textContent).toContain("429");
    expect(elements.status.textContent).not.toContain("No archives found");
  });
});


