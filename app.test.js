const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { Chess } = require("chess.js");

const utils = require("./utils.js");
Object.assign(global, utils);

const board = require("./board.js");
Object.assign(global, board);

const {
  formatGameSelectDate,
  precomputeGamePositions,
  isTextEditableTarget,
  isShowAfterMoveEnabled,
  getSelectedCurveStateIndex,
  curveStateIndexToMoveIndex,
} = require("./app.js");

const repoRoot = __dirname;
const indexHtml = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
const dailyHtml = fs.readFileSync(path.join(repoRoot, "daily_game_timeline.html"), "utf8");
const todHtml = fs.readFileSync(path.join(repoRoot, "time_of_day.html"), "utf8");

const appJs = fs.readFileSync(path.join(repoRoot, "app.js"), "utf8");
const boardJs = fs.readFileSync(path.join(repoRoot, "board.js"), "utf8");
const dailyJs = fs.readFileSync(path.join(repoRoot, "daily_game_timeline.js"), "utf8");
const todJs = fs.readFileSync(path.join(repoRoot, "time_of_day.js"), "utf8");

function getIdsFromHtml(html) {
  return new Set([...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
}

function getDomIdRefs(source) {
  return new Set([
    ...[...source.matchAll(/\bel\("([^"]+)"\)/g)].map((match) => match[1]),
    ...[...source.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]),
    ...[...source.matchAll(/querySelector\("#([^"]+)"\)/g)].map((match) => match[1]),
  ]);
}

describe("DOM reference & HTML security/navigation regression checks", () => {
  test("app.js does not reference removed PR #13 elements", () => {
    expect(appJs).not.toMatch(/gameMeta/);
    expect(appJs).not.toMatch(/boardTitle/);
  });

  test("app.js and board.js only reference IDs that exist in index.html", () => {
    const htmlIds = getIdsFromHtml(indexHtml);
    const referencedIds = new Set([...getDomIdRefs(appJs), ...getDomIdRefs(boardJs)]);
    expect([...referencedIds].filter((id) => !htmlIds.has(id))).toEqual([]);
  });

  test("daily_game_timeline.js only references IDs that exist in daily_game_timeline.html", () => {
    const htmlIds = getIdsFromHtml(dailyHtml);
    const referencedIds = getDomIdRefs(dailyJs);
    expect([...referencedIds].filter((id) => !htmlIds.has(id))).toEqual([]);
  });

  test("time_of_day.js only references IDs that exist in time_of_day.html", () => {
    const htmlIds = getIdsFromHtml(todHtml);
    const referencedIds = getDomIdRefs(todJs);
    expect([...referencedIds].filter((id) => !htmlIds.has(id))).toEqual([]);
  });

  test("all three app pages share cross-page navigation links and live status regions", () => {
    const helpHtml = fs.readFileSync(path.join(repoRoot, "help.html"), "utf8");
    for (const html of [indexHtml, dailyHtml, todHtml]) {
      expect(html).toContain('data-nav-page="index.html"');
      expect(html).toContain('data-nav-page="daily_game_timeline.html"');
      expect(html).toContain('data-nav-page="time_of_day.html"');
      expect(html).toContain('data-nav-page="help.html"');
      expect(html).toMatch(/id="status"[^>]*role="status"/);
    }

    expect(helpHtml).toContain('data-nav-page="index.html"');
    expect(helpHtml).toContain('data-nav-page="daily_game_timeline.html"');
    expect(helpHtml).toContain('data-nav-page="time_of_day.html"');
    expect(helpHtml).toContain('data-nav-page="help.html"');

    const imgMatches = [...helpHtml.matchAll(/<img[^>]+src="(help\/images\/[^"]+)"/g)].map((m) => m[1]);
    expect(imgMatches.length).toBeGreaterThan(0);
    for (const relPath of imgMatches) {
      const fullPath = path.join(repoRoot, relPath);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
    }
  });

  test("external chess.js CDN script includes Subresource Integrity", () => {
    expect(indexHtml).toMatch(/chess\.min\.js"[^>]*integrity="sha384-[A-Za-z0-9+/=]+"/);
    expect(indexHtml).toMatch(/crossorigin="anonymous"/);
  });

  test("showAfterMoveCheckbox is unchecked by default in index.html and fallback helper", () => {
    const checkboxMatch = indexHtml.match(/<input[^>]*id="showAfterMoveCheckbox"[^>]*>/);
    expect(checkboxMatch).not.toBeNull();
    expect(checkboxMatch[0]).not.toMatch(/\bchecked\b/i);
    expect(isShowAfterMoveEnabled()).toBe(false);
  });

  test("index.html groups player bars, board, move list, and move navigation inside viewerStage", () => {
    const stageMatch = indexHtml.match(/<div[^>]*id="viewerStage"[^>]*>([\s\S]*?)<div class="board-toolbar">/);
    expect(stageMatch).not.toBeNull();
    const stageHtml = stageMatch[1];
    expect(stageHtml).toContain('id="topPlayerBar"');
    expect(stageHtml).toContain('id="board"');
    expect(stageHtml).toContain('id="bottomPlayerBar"');
    expect(stageHtml).toContain('id="movesList"');
    expect(stageHtml).toContain('id="prevMoveBtn"');
    expect(stageHtml).toContain('id="nextMoveBtn"');
    expect(stageHtml).not.toContain('id="clockCurveCard"');
    expect(stageHtml).not.toContain('id="gameStatsCard"');

    const curvePos = indexHtml.indexOf('id="clockCurveCard"');
    const statsPos = indexHtml.indexOf('id="gameStatsCard"');
    expect(curvePos).toBeGreaterThan(-1);
    expect(statsPos).toBeGreaterThan(curvePos);
  });
});

describe("board.js coordinate, square color & piece helpers", () => {
  test("squareToPercentCoords flips coordinates cleanly between white and black orientations", () => {
    expect(board.squareToPercentCoords("a1", "w")).toEqual({ x: 6.25, y: 93.75 });
    expect(board.squareToPercentCoords("h8", "w")).toEqual({ x: 93.75, y: 6.25 });

    expect(board.squareToPercentCoords("a1", "b")).toEqual({ x: 93.75, y: 6.25 });
    expect(board.squareToPercentCoords("h8", "b")).toEqual({ x: 6.25, y: 93.75 });

    expect(board.squareToPercentCoords("z9", "w")).toBeNull();
    expect(board.squareToPercentCoords("", "w")).toBeNull();
  });

  test("drawBoard colors a1 dark and h1 light (standard chessboard coloring)", () => {
    const squares = {};
    const makeEl = (tag) => {
      const node = {
        tag,
        children: [],
        dataset: {},
        attributes: {},
        className: "",
        innerHTML: "",
        appendChild(c) {
          this.children.push(c);
          if (c.dataset && c.dataset.square) squares[c.dataset.square] = c;
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
      };
      return node;
    };
    const origDoc = global.document;
    const boardNode = makeEl("table");
    const svgNode = makeEl("svg");
    global.document = {
      getElementById: (id) => (id === "board" ? boardNode : id === "svgOverlay" ? svgNode : null),
      createElement: makeEl,
    };

    board.drawBoard(new Chess(), "w");
    global.document = origDoc;

    expect(squares.a1.className).toBe("dark");
    expect(squares.h1.className).toBe("light");
    expect(squares.a8.className).toBe("light");
    expect(squares.h8.className).toBe("dark");
    expect(squares.e1.attributes["aria-label"]).toBe("White king on e1");
  });

  test("pieceToUnicode maps white and black pieces accurately", () => {
    expect(board.pieceToUnicode({ type: "q", color: "w" })).toBe("♕");
    expect(board.pieceToUnicode({ type: "n", color: "b" })).toBe("♞");
    expect(board.pieceToUnicode(null)).toBe("");
  });
});

describe("app.js precomputeGamePositions, input checks, and session error handling", () => {
  test("precomputes snapshots up through final checkmate position and shares N+1 board references", () => {
    const pgn = `[Event "Live Chess"]
[TimeControl "180"]

1. f3 {[%clk 0:02:58]} e5 {[%clk 0:02:57]} 2. g4 {[%clk 0:02:55]} Qh4# {[%clk 0:02:54]} 0-1`;
    const parsed = utils.parseMovesWithClocks(pgn);
    const flat = utils.computeDurations(parsed, 180, 0);
    const pre = precomputeGamePositions(Chess, pgn, flat, 180);

    expect(pre.boards).toHaveLength(5);
    expect(pre.plies).toHaveLength(4);
    expect(pre.desyncedAt).toBe(-1);
    expect(pre.plies[1].boardBefore).toBe(pre.plies[0].boardAfter);
    expect(pre.plies[0].from).toBe("f2");
    expect(pre.plies[0].to).toBe("f3");
    expect(pre.plies[3].from).toBe("d8");
    expect(pre.plies[3].to).toBe("h4");

    const finalChess = new Chess(pre.plies[3].fenAfter);
    expect(finalChess.in_checkmate()).toBe(true);
    expect(pre.plies[3].clockAfter).toEqual({ w: 175, b: 174 });
  });

  test("marks player clock unknown when a move omits %clk and stops on invalid FEN / illegal moves", () => {
    const pgn = `[TimeControl "600"]

1. e4 e5 {[%clk 0:09:50]} 2. Nf3 {[%clk 0:09:40]} *`;
    const parsed = utils.parseMovesWithClocks(pgn);
    const flat = utils.computeDurations(parsed, 600, 0);
    const pre = precomputeGamePositions(Chess, pgn, flat, 600);

    // Move 1 (White e4) had no %clk -> White clock is unknown (null), Black still at 600
    expect(pre.plies[0].clockAfter).toEqual({ w: null, b: 600 });
    expect(pre.plies[1].clockAfter).toEqual({ w: null, b: 590 });
    expect(pre.plies[2].clockAfter).toEqual({ w: 580, b: 590 });

    // Invalid FEN returns null instead of silently starting at standard position
    expect(precomputeGamePositions(Chess, '[FEN "not-a-valid-fen"]\n\n1. e4 *', flat, 600)).toBeNull();

    // Illegal/variant move sets desyncedAt and halts replay
    const badMoves = [{ san: "e4", color: "w", clkAfter: 590 }, { san: "Qxh8", color: "b", clkAfter: 580 }];
    const badPre = precomputeGamePositions(Chess, "", badMoves, 600);
    expect(badPre.desyncedAt).toBe(1);
    expect(badPre.plies[1].from).toBeNull();
  });

  test("isTextEditableTarget allows arrow shortcuts on checkboxes while blocking text inputs and selects", () => {
    expect(isTextEditableTarget({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTextEditableTarget({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTextEditableTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTextEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  test("formatGameSelectDate handles missing timestamps", () => {
    expect(formatGameSelectDate(null)).toBe("");
    expect(formatGameSelectDate(1700000000)).toMatch(/^\d{1,2}\/\d{2} \d{2}:\d{2}$/);
  });

  test("loadArchivesForUser clears stale gamesSelect/filteredGameList on error and preserves missing deep-link URL", async () => {
    function makeNode(tag) {
      return {
        tag,
        children: [],
        style: {},
        dataset: {},
        attributes: {},
        value: "",
        checked: false,
        disabled: false,
        textContent: "",
        _innerHTML: "",
        get innerHTML() {
          return this._innerHTML;
        },
        set innerHTML(v) {
          this._innerHTML = v;
          if (!v) this.children = [];
        },
        classList: { add: jest.fn(), remove: jest.fn(), toggle: jest.fn() },
        appendChild(c) {
          if (c && c.isFragment) {
            this.children.push(...c.children);
          } else {
            this.children.push(c);
          }
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        removeAttribute(k) {
          delete this.attributes[k];
        },
        addEventListener: jest.fn(),
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ top: 0, height: 20 }),
        focus: jest.fn(),
      };
    }

    const elements = {};
    const el = (id) => (elements[id] ||= makeNode(id === "gamesSelect" ? "select" : "div"));
    el("showAfterMoveCheckbox").checked = true;
    el("timeClassFilter").value = "all";

    const replaceState = jest.fn();
    const fetchMock = jest.fn(async (url) => {
      if (url.includes("/alice/")) {
        return { ok: true, status: 200, json: async () => ({ archives: ["https://api.chess.com/pub/player/alice/games/2026/08"] }) };
      }
      if (url.includes("/bob/")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({ games: [] }) };
    });

    const utilsSource = fs.readFileSync(path.join(repoRoot, "utils.js"), "utf8");
    const boardSource = fs.readFileSync(path.join(repoRoot, "board.js"), "utf8");

    const context = vm.createContext({
      Chess,
      fetch: fetchMock,
      document: {
        getElementById: el,
        createElement: makeNode,
        createElementNS: (_ns, tag) => makeNode(tag),
        createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
        querySelectorAll: () => [],
        addEventListener: jest.fn(),
      },
      window: {
        location: { pathname: "/index.html", search: "?user=alice&game=daily%2F999", hash: "" },
        history: { replaceState },
      },
      URLSearchParams,
      URL,
      console,
    });

    vm.runInContext(utilsSource, context);
    vm.runInContext(boardSource, context);
    context.el = el;
    context.createCachedArchiveFetch = (fn) => fn;
    context.ensureCurrentMonthArchive = (a) => a;
    context.loadRecentGamesFromArchives = jest.fn(async () => ({
      games: [
        {
          time_class: "blitz",
          end_time: 1700000000,
          url: "https://www.chess.com/game/live/111",
          white: { username: "alice", result: "win" },
          black: { username: "opp", result: "resigned" },
          pgn: '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:58]} 1-0',
        },
      ],
      archivesLoaded: 1,
      droppedLatestArchive: false,
      failedArchives: [],
      rateLimited: false,
    }));

    vm.runInContext(appJs, context);
    // Wait for initial auto-load of alice with missing deep-link daily/999
    await new Promise((r) => setTimeout(r, 20));
    // URL should NOT have overwritten `?game=daily%2F999` with `live/111`
    expect(replaceState).not.toHaveBeenCalled();
    expect(elements.status.textContent).toContain("Linked game not found");

    // Now load non-existent user bob -> gamesSelect and filteredGameList must be cleared!
    await context.loadArchivesForUser("bob");
    expect(elements.gamesSelect.children).toHaveLength(1);
    expect(elements.gamesSelect.children[0].textContent).toBe("Unable to load games");
    expect(vm.runInContext("filteredGameList.length", context)).toBe(0);
    expect(elements.status.textContent).toContain('"bob" was not found');
  });

  test("default pre-move mode shows captured piece ahead of capture, scrolls final step, and frames mobile stage", async () => {
    const squares = {};
    function makeNode(tag) {
      const listeners = {};
      return {
        tag,
        children: [],
        style: {},
        dataset: {},
        attributes: {},
        value: "",
        checked: false,
        disabled: false,
        textContent: "",
        clientHeight: 0,
        scrollTop: 0,
        _rect: { top: 0, bottom: 20, height: 20, width: 350 },
        _innerHTML: "",
        get innerHTML() {
          return this._innerHTML;
        },
        set innerHTML(v) {
          this._innerHTML = v;
          if (!v) this.children = [];
        },
        classList: {
          classes: new Set(),
          add(...cls) {
            cls.forEach((c) => this.classes.add(c));
          },
          remove(...cls) {
            cls.forEach((c) => this.classes.delete(c));
          },
          toggle(c, force) {
            if (force === undefined ? !this.classes.has(c) : force) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        appendChild(c) {
          if (c && c.isFragment) {
            this.children.push(...c.children);
          } else {
            this.children.push(c);
            if (c && c.dataset && c.dataset.square) {
              squares[c.dataset.square] = c;
            }
          }
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        removeAttribute(k) {
          delete this.attributes[k];
        },
        addEventListener(type, fn) {
          (listeners[type] ||= []).push(fn);
        },
        trigger(type, ev = {}) {
          (listeners[type] || []).forEach((fn) => fn(ev));
        },
        querySelector: () => null,
        querySelectorAll(sel) {
          if (sel === ".move-row") {
            return this.children.filter((c) => String(c.className || "").includes("move-row"));
          }
          return [];
        },
        getBoundingClientRect() {
          return this._rect;
        },
        focus: jest.fn(),
      };
    }

    const elements = {};
    const el = (id) => (elements[id] ||= makeNode(id === "gamesSelect" ? "select" : "div"));
    // Default state: showAfterMoveCheckbox is unchecked (false)
    el("showAfterMoveCheckbox").checked = false;
    el("timeClassFilter").value = "all";
    el("movesList").clientHeight = 100;
    el("movesList")._rect = { top: 400, bottom: 500, height: 100, width: 355 };
    el("gamesSelect")._rect = { top: 140, bottom: 172, height: 32, width: 355 };
    el("viewerStage")._rect = { top: 180, bottom: 820, height: 640, width: 355 };

    const scrollTo = jest.fn();
    const utilsSource = fs.readFileSync(path.join(repoRoot, "utils.js"), "utf8");
    const boardSource = fs.readFileSync(path.join(repoRoot, "board.js"), "utf8");

    const context = vm.createContext({
      Chess,
      fetch: jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ archives: ["https://api.chess.com/pub/player/alice/games/2026/08"] }),
      })),
      document: {
        getElementById: el,
        createElement: makeNode,
        createElementNS: (_ns, tag) => makeNode(tag),
        createDocumentFragment: () => ({
          isFragment: true,
          children: [],
          appendChild(c) {
            this.children.push(c);
          },
        }),
        querySelectorAll: () => [],
        addEventListener: jest.fn(),
      },
      window: {
        innerWidth: 375,
        innerHeight: 667,
        scrollY: 0,
        scrollTo,
        location: { pathname: "/index.html", search: "?user=alice", hash: "" },
        history: { replaceState: jest.fn() },
      },
      URLSearchParams,
      URL,
      console,
    });

    vm.runInContext(utilsSource, context);
    vm.runInContext(boardSource, context);
    context.el = el;
    context.createCachedArchiveFetch = (fn) => fn;
    context.ensureCurrentMonthArchive = (a) => a;
    context.loadRecentGamesFromArchives = jest.fn(async () => ({
      games: [
        {
          time_class: "blitz",
          end_time: 1700000000,
          url: "https://www.chess.com/game/live/222",
          white: { username: "alice", rating: 1500, result: "win" },
          black: { username: "bob", rating: 1490, result: "resigned" },
          pgn: '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:58]} d5 {[%clk 0:02:56]} 2. exd5 {[%clk 0:02:50]} Qxd5 {[%clk 0:02:45]} 1-0',
        },
      ],
      archivesLoaded: 1,
      droppedLatestArchive: false,
      failedArchives: [],
      rateLimited: false,
    }));

    vm.runInContext(appJs, context);
    await new Promise((r) => setTimeout(r, 20));

    // Mobile framing scrolled viewerStage cleanly into the 375x667 viewport
    expect(scrollTo).toHaveBeenCalledWith({ top: 172, behavior: "smooth" });

    // Move rows layout geometry for scrolling verification
    const rows = el("movesList").querySelectorAll(".move-row");
    expect(rows).toHaveLength(4);
    rows.forEach((row, idx) => {
      row.getBoundingClientRect = () => ({
        top: 400 + idx * 50 - el("movesList").scrollTop,
        bottom: 450 + idx * 50 - el("movesList").scrollTop,
        height: 50,
        width: 340,
      });
    });

    // At initial selectedMoveIndex = 0 (1. e4), pre-move board still has White pawn on e2 and empty e4
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);
    expect(el("prevMoveBtn").disabled).toBe(true);
    expect(el("nextMoveBtn").disabled).toBe(false);
    expect(squares.e2.attributes["aria-label"]).toBe("White pawn on e2");
    expect(squares.e4.attributes["aria-label"]).toBe("e4");

    // Step twice to index 2 (`2. exd5`): pre-move board shows BOTH White pawn on e4 and Black pawn on d5
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(2);
    expect(squares.e4.attributes["aria-label"]).toBe("White pawn on e4");
    expect(squares.d5.attributes["aria-label"]).toBe("Black pawn on d5");

    // Jump to final post-move step (`selectedMoveIndex === 4`): Black queen is on d5, last row keeps tabindex="0", and list scrolled down
    el("lastMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(4);
    expect(el("nextMoveBtn").disabled).toBe(true);
    expect(squares.d5.attributes["aria-label"]).toBe("Black queen on d5");
    expect(rows[3].attributes.tabindex).toBe("0");
    expect(rows[0].attributes.tabindex).toBe("-1");
    expect(el("movesList").scrollTop).toBeGreaterThan(0);

    // Toggling showAfterMoveCheckbox ON at boundary index 4 clamps selectedMoveIndex to 3 (final ply in after-move mode)
    el("showAfterMoveCheckbox").checked = true;
    expect(context.isShowAfterMoveEnabled()).toBe(true);
    el("showAfterMoveCheckbox").trigger("change");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(3);

    // Stepping backward to start position (-1 in after-move mode) scrolls move list back to top (0)
    el("firstMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(-1);
    expect(el("movesList").scrollTop).toBe(0);

    // Toggling showAfterMoveCheckbox OFF at boundary index -1 clamps selectedMoveIndex back to 0
    el("showAfterMoveCheckbox").checked = false;
    el("showAfterMoveCheckbox").trigger("change");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);

    // Combined gamesSelect + viewerStage framing when viewport is tall enough (e.g. 390x720), respecting prefers-reduced-motion
    scrollTo.mockClear();
    context.window.innerWidth = 390;
    context.window.innerHeight = 720;
    context.window.matchMedia = jest.fn(() => ({ matches: true }));
    el("gamesSelect")._rect = { top: 120, bottom: 152, height: 32, width: 370 };
    el("viewerStage")._rect = { top: 160, bottom: 800, height: 640, width: 370 };
    // Trigger via longest-move button inside #gameStatsCard
    const longestBtns = [];
    const findLongestBtns = (node) => {
      if (!node) return;
      if (node.className === "longest-move-btn") longestBtns.push(node);
      (node.children || []).forEach(findLongestBtns);
    };
    findLongestBtns(el("gameStatsCard"));
    expect(longestBtns.length).toBeGreaterThan(0);
    longestBtns[0].trigger("click");
    expect(scrollTo).toHaveBeenCalledWith({ top: 112, behavior: "auto" });

    // No-op when viewerStage already fits inside viewport
    scrollTo.mockClear();
    el("viewerStage")._rect = { top: 40, bottom: 680, height: 640, width: 370 };
    el("gamesSelect").trigger("change");
    expect(scrollTo).not.toHaveBeenCalled();

    // Large landscape phone (932x430) still frames viewerStage, whereas desktop (1100x800) does not
    scrollTo.mockClear();
    context.window.innerWidth = 932;
    context.window.innerHeight = 430;
    el("viewerStage")._rect = { top: 130, bottom: 544, height: 414, width: 912 };
    el("gamesSelect").trigger("change");
    expect(scrollTo).toHaveBeenCalledWith({ top: 122, behavior: "auto" });

    scrollTo.mockClear();
    context.window.innerWidth = 1100;
    context.window.innerHeight = 800;
    el("viewerStage")._rect = { top: 200, bottom: 900, height: 700, width: 1050 };
    el("gamesSelect").trigger("change");
    expect(scrollTo).not.toHaveBeenCalled();

    // loadOlderArchive does NOT frame viewerStage when pending deep-link game has invalid/desynced PGN
    scrollTo.mockClear();
    context.window.innerWidth = 375;
    context.window.innerHeight = 667;
    el("viewerStage")._rect = { top: 180, bottom: 820, height: 640, width: 355 };
    vm.runInContext(
      'sessionArchives = ["https://api.chess.com/pub/player/alice/games/2026/07", "https://api.chess.com/pub/player/alice/games/2026/08"]; sessionArchivesLoaded = 1; pendingDeepLinkGameId = "live/999";',
      context
    );
    context.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        games: [
          {
            time_class: "blitz",
            end_time: 1690000000,
            url: "https://www.chess.com/game/live/999",
            white: { username: "alice", result: "win" },
            black: { username: "bob", result: "resigned" },
            pgn: '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:58]} Qxh8 {[%clk 0:02:55]} 1-0',
          },
        ],
      }),
    });
    await context.loadOlderArchive();
    expect(el("status").textContent).toContain("Board replay stopped at ply 2");
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe("clock curve state mapping and interactive controller integration", () => {
  test("getSelectedCurveStateIndex and curveStateIndexToMoveIndex map pre-move and post-move boundaries accurately", () => {
    const N = 4;
    // Pre-move mode (showAfter = false): moveIdx in [0..N] <-> stateIdx in [0..N]
    expect(getSelectedCurveStateIndex(-1, N, false)).toBe(0);
    expect(getSelectedCurveStateIndex(0, N, false)).toBe(0);
    expect(getSelectedCurveStateIndex(2, N, false)).toBe(2);
    expect(getSelectedCurveStateIndex(3, N, false)).toBe(3);
    expect(getSelectedCurveStateIndex(4, N, false)).toBe(4);
    expect(getSelectedCurveStateIndex(10, N, false)).toBe(4);

    expect(curveStateIndexToMoveIndex(0, N, false)).toBe(0);
    expect(curveStateIndexToMoveIndex(2, N, false)).toBe(2);
    expect(curveStateIndexToMoveIndex(4, N, false)).toBe(4);
    expect(curveStateIndexToMoveIndex(-2, N, false)).toBe(0);
    expect(curveStateIndexToMoveIndex(9, N, false)).toBe(4);

    // Post-move mode (showAfter = true): moveIdx in [-1..N-1] <-> stateIdx in [0..N]
    expect(getSelectedCurveStateIndex(-1, N, true)).toBe(0);
    expect(getSelectedCurveStateIndex(0, N, true)).toBe(1);
    expect(getSelectedCurveStateIndex(2, N, true)).toBe(3);
    expect(getSelectedCurveStateIndex(3, N, true)).toBe(4);
    expect(getSelectedCurveStateIndex(4, N, true)).toBe(4);

    expect(curveStateIndexToMoveIndex(0, N, true)).toBe(-1);
    expect(curveStateIndexToMoveIndex(1, N, true)).toBe(0);
    expect(curveStateIndexToMoveIndex(3, N, true)).toBe(2);
    expect(curveStateIndexToMoveIndex(4, N, true)).toBe(3);
    expect(curveStateIndexToMoveIndex(9, N, true)).toBe(3);

    // Empty move list
    expect(getSelectedCurveStateIndex(0, 0, false)).toBe(0);
    expect(curveStateIndexToMoveIndex(0, 0, true)).toBe(-1);
  });

  test("renders SVG clock curve for blitz game, syncs playhead on step/toggle/click, and hides for daily game", async () => {
    function makeNode(tag) {
      const listeners = {};
      return {
        tag,
        children: [],
        style: {},
        dataset: {},
        attributes: {},
        value: "",
        checked: false,
        disabled: false,
        textContent: "",
        _rect: { left: 0, top: 0, right: 600, bottom: 120, width: 600, height: 120 },
        _innerHTML: "",
        get innerHTML() {
          return this._innerHTML;
        },
        set innerHTML(v) {
          this._innerHTML = v;
          if (!v) this.children = [];
        },
        classList: {
          classes: new Set(),
          add(...cls) {
            cls.forEach((c) => this.classes.add(c));
          },
          remove(...cls) {
            cls.forEach((c) => this.classes.delete(c));
          },
          toggle(c, force) {
            if (force === undefined ? !this.classes.has(c) : force) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        appendChild(c) {
          if (c && c.isFragment) {
            this.children.push(...c.children);
          } else {
            this.children.push(c);
          }
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        removeAttribute(k) {
          delete this.attributes[k];
        },
        addEventListener(type, fn) {
          (listeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          if (!listeners[type]) return;
          listeners[type] = listeners[type].filter((f) => f !== fn);
        },
        trigger(type, ev = {}) {
          (listeners[type] || []).forEach((fn) => fn(ev));
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect() {
          return this._rect;
        },
        focus: jest.fn(),
      };
    }

    const elements = {};
    const el = (id) => (elements[id] ||= makeNode(id === "gamesSelect" ? "select" : "div"));
    el("showAfterMoveCheckbox").checked = false;
    el("timeClassFilter").value = "all";

    const docListeners = {};
    const scrollTo = jest.fn();
    const utilsSource = fs.readFileSync(path.join(repoRoot, "utils.js"), "utf8");
    const boardSource = fs.readFileSync(path.join(repoRoot, "board.js"), "utf8");

    const context = vm.createContext({
      Chess,
      fetch: jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ archives: ["https://api.chess.com/pub/player/alice/games/2026/08"] }),
      })),
      document: {
        getElementById: el,
        createElement: makeNode,
        createElementNS: (_ns, tag) => makeNode(tag),
        createDocumentFragment: () => ({
          isFragment: true,
          children: [],
          appendChild(c) {
            this.children.push(c);
          },
        }),
        querySelectorAll: () => [],
        addEventListener(type, fn) {
          (docListeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          if (!docListeners[type]) return;
          docListeners[type] = docListeners[type].filter((f) => f !== fn);
        },
      },
      window: {
        innerWidth: 390,
        innerHeight: 720,
        scrollY: 0,
        scrollTo,
        location: { pathname: "/index.html", search: "?user=alice", hash: "" },
        history: { replaceState: jest.fn() },
      },
      URLSearchParams,
      URL,
      console,
    });

    vm.runInContext(utilsSource, context);
    vm.runInContext(boardSource, context);
    context.el = el;
    context.createCachedArchiveFetch = (fn) => fn;
    context.ensureCurrentMonthArchive = (a) => a;
    context.loadRecentGamesFromArchives = jest.fn(async () => ({
      games: [
        {
          time_class: "blitz",
          end_time: 1700000100,
          url: "https://www.chess.com/game/live/333",
          white: { username: "alice", rating: 1550, result: "win" },
          black: { username: "bob", rating: 1540, result: "resigned" },
          pgn: '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:55]} e5 {[%clk 0:02:50]} 2. Nf3 {[%clk 0:02:40]} Nc6 {[%clk 0:02:30]} 1-0',
        },
        {
          time_class: "daily",
          end_time: 1700000000,
          url: "https://www.chess.com/game/daily/444",
          white: { username: "alice", rating: 1550, result: "win" },
          black: { username: "carol", rating: 1520, result: "resigned" },
          pgn: '[TimeControl "1/259200"]\n\n1. d4 {[%clk 71:50:00]} d5 {[%clk 71:40:00]} 1-0',
        },
      ],
      archivesLoaded: 1,
      droppedLatestArchive: false,
      failedArchives: [],
      rateLimited: false,
    }));

    vm.runInContext(appJs, context);
    await new Promise((r) => setTimeout(r, 20));

    const curveCard = el("clockCurveCard");
    expect(curveCard.style.display).not.toBe("none");

    function findAll(node, pred, out = []) {
      if (!node) return out;
      if (pred(node)) out.push(node);
      (node.children || []).forEach((c) => findAll(c, pred, out));
      return out;
    }

    const svgs = findAll(curveCard, (n) => n.tag === "svg");
    expect(svgs).toHaveLength(1);
    const svg = svgs[0];
    expect(svg.attributes.role).toBe("slider");
    expect(svg.attributes["aria-valuemax"]).toBe("4");

    const playhead = findAll(svg, (n) => n.attributes.class === "clock-curve-playhead")[0];
    const readout = findAll(curveCard, (n) => n.className === "clock-curve-readout")[0];
    expect(playhead).toBeDefined();
    expect(readout).toBeDefined();

    // Initial pre-move mode at move 0 -> state 0 ("Start")
    expect(svg.attributes["aria-valuenow"]).toBe("0");
    expect(playhead.attributes.x1).toBe("42.00");
    expect(readout.textContent).toContain("Start — You 3:00 · Opp 3:00");

    // Step forward twice -> selectedMoveIndex = 2, state = 2 ("After 1… e5")
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(2);
    expect(svg.attributes["aria-valuenow"]).toBe("2");
    expect(Number(playhead.attributes.x1)).toBeCloseTo(315, 2);
    expect(readout.textContent).toContain("After 1… e5");

    // Toggle showAfterMoveCheckbox ON -> selectedMoveIndex stays 2, state becomes 3 ("After 2. Nf3")
    el("showAfterMoveCheckbox").checked = true;
    el("showAfterMoveCheckbox").trigger("change");
    expect(svg.attributes["aria-valuenow"]).toBe("3");
    expect(readout.textContent).toContain("After 2. Nf3");

    // Clicking SVG at plot.right (x = 588 on 600px viewBox) jumps to state 4 -> selectedMoveIndex 3 in post-move mode
    scrollTo.mockClear();
    svg.trigger("click", { clientX: 588 });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(3);
    expect(svg.attributes["aria-valuenow"]).toBe("4");
    expect(scrollTo).not.toHaveBeenCalled();

    // Toggle back to pre-move mode and click plot.left (x = 42) -> state 0 -> selectedMoveIndex 0
    el("showAfterMoveCheckbox").checked = false;
    el("showAfterMoveCheckbox").trigger("change");
    svg.trigger("click", { clientX: 42 });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);
    expect(svg.attributes["aria-valuenow"]).toBe("0");

    // Mouse drag scrub across SVG updates selectedMoveIndex and cleans up on pointerup
    svg.trigger("pointerdown", { pointerType: "mouse", button: 0, pointerId: 1, clientX: 42 });
    expect((docListeners.pointermove || []).length).toBe(1);
    (docListeners.pointermove || []).forEach((fn) => fn({ pointerId: 1, clientX: 588 }));
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(4);
    (docListeners.pointerup || []).forEach((fn) => fn({ pointerId: 1 }));
    expect((docListeners.pointermove || []).length).toBe(0);

    // Selecting the daily game hides #clockCurveCard
    el("gamesSelect").value = "1";
    el("gamesSelect").trigger("change");
    expect(curveCard.style.display).toBe("none");
  });

  test("handles dynamic viewBox, ResizeObserver, H:MM:SS margin, rAF flush/cancel, touch/right-click ignore, keyboard slider, clock gaps, spectator labels, and consistent delta rounding", async () => {
    function makeNode(tag) {
      const listeners = {};
      return {
        tag,
        children: [],
        style: {},
        dataset: {},
        attributes: {},
        value: "",
        checked: false,
        disabled: false,
        textContent: "",
        _rect: { left: 0, top: 0, right: 600, bottom: 104, width: 600, height: 104 },
        _innerHTML: "",
        get innerHTML() {
          return this._innerHTML;
        },
        set innerHTML(v) {
          this._innerHTML = v;
          if (!v) this.children = [];
        },
        classList: {
          classes: new Set(),
          add(...cls) {
            cls.forEach((c) => this.classes.add(c));
          },
          remove(...cls) {
            cls.forEach((c) => this.classes.delete(c));
          },
          toggle(c, force) {
            if (force === undefined ? !this.classes.has(c) : force) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        appendChild(c) {
          if (c && c.isFragment) {
            this.children.push(...c.children);
          } else {
            this.children.push(c);
          }
        },
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        removeAttribute(k) {
          delete this.attributes[k];
        },
        addEventListener(type, fn) {
          (listeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          if (!listeners[type]) return;
          listeners[type] = listeners[type].filter((f) => f !== fn);
        },
        trigger(type, ev = {}) {
          (listeners[type] || []).forEach((fn) => fn(ev));
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect() {
          return this._rect;
        },
        focus: jest.fn(),
      };
    }

    const elements = {};
    const el = (id) => (elements[id] ||= makeNode(id === "gamesSelect" ? "select" : "div"));
    el("showAfterMoveCheckbox").checked = false;
    el("timeClassFilter").value = "all";

    const winListeners = {};
    const docListeners = {};
    let nextRafId = 1;
    const rafCallbacks = new Map();
    const requestAnimationFrameMock = jest.fn((cb) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const cancelAnimationFrameMock = jest.fn((id) => {
      rafCallbacks.delete(id);
    });

    let roCallback = null;
    const roDisconnect = jest.fn();
    class MockResizeObserver {
      constructor(cb) {
        roCallback = cb;
      }
      observe() {}
      disconnect() {
        roDisconnect();
      }
    }

    const bodyNode = makeNode("body");
    const utilsSource = fs.readFileSync(path.join(repoRoot, "utils.js"), "utf8");
    const boardSource = fs.readFileSync(path.join(repoRoot, "board.js"), "utf8");

    const context = vm.createContext({
      Chess,
      fetch: jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ archives: ["https://api.chess.com/pub/player/alice/games/2026/08"] }),
      })),
      document: {
        body: bodyNode,
        getElementById: el,
        createElement: makeNode,
        createElementNS: (_ns, tag) => makeNode(tag),
        createDocumentFragment: () => ({
          isFragment: true,
          children: [],
          appendChild(c) {
            this.children.push(c);
          },
        }),
        querySelectorAll: () => [],
        addEventListener(type, fn) {
          (docListeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          if (!docListeners[type]) return;
          docListeners[type] = docListeners[type].filter((f) => f !== fn);
        },
      },
      window: {
        innerWidth: 1024,
        innerHeight: 768,
        scrollY: 0,
        scrollTo: jest.fn(),
        location: { pathname: "/index.html", search: "?user=spectator", hash: "" },
        history: { replaceState: jest.fn() },
        addEventListener(type, fn) {
          (winListeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          if (!winListeners[type]) return;
          winListeners[type] = winListeners[type].filter((f) => f !== fn);
        },
      },
      requestAnimationFrame: requestAnimationFrameMock,
      cancelAnimationFrame: cancelAnimationFrameMock,
      ResizeObserver: MockResizeObserver,
      URLSearchParams,
      URL,
      console,
    });

    vm.runInContext(utilsSource, context);
    vm.runInContext(boardSource, context);
    context.el = el;
    context.createCachedArchiveFetch = (fn) => fn;
    context.ensureCurrentMonthArchive = (a) => a;
    context.loadRecentGamesFromArchives = jest.fn(async () => ({
      games: [
        // Game 0: 1h+ time control, spectator perspective, rounding edge (179.4 vs 178.6 after move 2), plus null clock gap on move 2
        {
          time_class: "rapid",
          end_time: 1700000200,
          url: "https://www.chess.com/game/live/501",
          white: { username: "playerW", rating: 1600, result: "win" },
          black: { username: "playerB", rating: 1590, result: "resigned" },
          pgn: '[TimeControl "3600"]\n\n1. e4 {[%clk 0:59:50]} e5 {[%clk 0:59:45]} 2. Nf3 Nc6 {[%clk 0:59:30]} 3. Bb5 {[%clk 0:02:59.4]} a6 {[%clk 0:02:58.6]} 4. Ba4 {[%clk 0:02:50]} Nf6 {[%clk 0:02:40]} 5. O-O {[%clk 0:02:35]} Be7 {[%clk 0:02:30]} 6. Re1 {[%clk 0:02:20]} b5 {[%clk 0:02:15]} 1-0',
        },
        // Game 1: fewer than 2 finite clocks (<2 clocks hides #clockCurveCard)
        {
          time_class: "blitz",
          end_time: 1700000100,
          url: "https://www.chess.com/game/live/502",
          white: { username: "playerW", result: "win" },
          black: { username: "playerB", result: "resigned" },
          pgn: '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:58]} e5 1-0',
        },
      ],
      archivesLoaded: 1,
      droppedLatestArchive: false,
      failedArchives: [],
      rateLimited: false,
    }));

    vm.runInContext(appJs, context);
    await new Promise((r) => setTimeout(r, 20));

    const curveCard = el("clockCurveCard");
    expect(curveCard.style.display).not.toBe("none");

    function findAll(node, pred, out = []) {
      if (!node) return out;
      if (pred(node)) out.push(node);
      (node.children || []).forEach((c) => findAll(c, pred, out));
      return out;
    }

    const svg = findAll(curveCard, (n) => n.tag === "svg")[0];
    expect(svg.attributes.preserveAspectRatio).toBeUndefined();
    expect(svg.attributes["aria-orientation"]).toBe("horizontal");
    // 1:00:00 label ("01:00:00", len 8) widens leftMargin to 62
    expect(svg.attributes.viewBox).toBe("0 0 600 104");
    const playhead = () => findAll(svg, (n) => n.attributes.class === "clock-curve-playhead")[0];
    expect(playhead().attributes.x1).toBe("62.00");

    // Spectator labels ("White" / "Black") and gap segments (>1 userSegments path)
    const readout = findAll(curveCard, (n) => n.className === "clock-curve-readout")[0];
    expect(readout.textContent).toContain("Start — White 01:00:00 · Black 01:00:00");
    expect(findAll(svg, (n) => n.attributes.class === "clock-curve-line-user")).toHaveLength(2);

    // At state 3 (after 2. Nf3 without %clk), White clock is null -> userDot hidden
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(3);
    const userDot = () => findAll(svg, (n) => n.attributes.class === "clock-curve-dot-user")[0];
    expect(userDot().style.display).toBe("none");

    // At state 6 (after 3... a6: 179.4 vs 178.6 -> both round to 2:59), delta is 0 -> no (+0:01) contradiction
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    el("nextMoveBtn").trigger("click");
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(6);
    expect(readout.textContent).toBe("After 3… a6 — White 2:59 · Black 2:59");

    // ResizeObserver updates viewBox width and repositions playhead without preserveAspectRatio="none"
    svg._rect = { left: 0, top: 0, right: 800, bottom: 104, width: 800, height: 104 };
    roCallback([{ contentRect: { width: 800, height: 104 } }]);
    expect(svg.attributes.viewBox).toBe("0 0 800 104");
    expect(Number(playhead().attributes.x1)).toBeCloseTo(425, 1);

    // Keyboard slider navigation: ArrowUp/ArrowDown/PageUp/PageDown/Home/End with stopPropagation
    const stopProp = jest.fn();
    svg.trigger("keydown", { key: "ArrowUp", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(7);
    expect(stopProp).toHaveBeenCalledTimes(1);
    svg.trigger("keydown", { key: "ArrowDown", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(6);
    svg.trigger("keydown", { key: "PageUp", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(12);
    svg.trigger("keydown", { key: "PageDown", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(2);
    svg.trigger("keydown", { key: "End", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(12);
    svg.trigger("keydown", { key: "Home", preventDefault: jest.fn(), stopPropagation: stopProp });
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);

    // Touch and right-click pointerdown are ignored
    svg.trigger("pointerdown", { pointerType: "touch", button: 0, clientX: 788 });
    svg.trigger("pointerdown", { pointerType: "mouse", button: 2, clientX: 788 });
    expect((winListeners.pointermove || []).length).toBe(0);
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);

    // Mouse click does NOT double-redraw board (pointerdown jumps once; subsequent click at same coordinate skips redraw)
    const origDrawBoard = context.drawBoard;
    const drawBoardSpy = jest.fn((...args) => origDrawBoard(...args));
    context.drawBoard = drawBoardSpy;

    svg.trigger("pointerdown", { pointerType: "mouse", button: 0, pointerId: 7, clientX: 788 });
    expect(bodyNode.classList.classes.has("clock-curve-scrubbing")).toBe(true);
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(12);
    expect(drawBoardSpy).toHaveBeenCalledTimes(1);

    // Pending rAF throttles pointermove and flushes final release position on pointerup outside SVG
    (winListeners.pointermove || []).forEach((fn) => fn({ pointerId: 7, buttons: 1, clientX: -50 }));
    expect(requestAnimationFrameMock).toHaveBeenCalledTimes(1);
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(12); // deferred until rAF or pointerup

    (winListeners.pointerup || []).forEach((fn) => fn({ type: "pointerup", pointerId: 7, clientX: -50 }));
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0); // out-of-bounds left clamped to 0 & flushed!
    expect(cancelAnimationFrameMock).toHaveBeenCalledTimes(1);
    expect(bodyNode.classList.classes.has("clock-curve-scrubbing")).toBe(false);
    expect((winListeners.pointermove || []).length).toBe(0);

    // Click after pointerup at same coordinate does NOT trigger a redundant board redraw
    drawBoardSpy.mockClear();
    svg.trigger("click", { clientX: -50 });
    expect(drawBoardSpy).not.toHaveBeenCalled();

    // pointercancel cancels pending rAF WITHOUT flushing pendingClientX
    svg.trigger("pointerdown", { pointerType: "mouse", button: 0, pointerId: 8, clientX: 62 });
    (winListeners.pointermove || []).forEach((fn) => fn({ pointerId: 8, buttons: 1, clientX: 788 }));
    (winListeners.pointercancel || []).forEach((fn) => fn({ type: "pointercancel", pointerId: 8 }));
    expect(vm.runInContext("selectedMoveIndex", context)).toBe(0);
    expect((winListeners.pointermove || []).length).toBe(0);

    // Switching games mid-drag cleans up active scrub + disconnects ResizeObserver, and <2 finite clocks hides card
    svg.trigger("pointerdown", { pointerType: "mouse", button: 0, pointerId: 9, clientX: 62 });
    (winListeners.pointermove || []).forEach((fn) => fn({ pointerId: 9, buttons: 1, clientX: 788 }));
    el("gamesSelect").value = "1";
    el("gamesSelect").trigger("change");
    expect(roDisconnect).toHaveBeenCalledTimes(1);
    expect((winListeners.pointermove || []).length).toBe(0);
    expect(bodyNode.classList.classes.has("clock-curve-scrubbing")).toBe(false);
    expect(curveCard.style.display).toBe("none");
  });
});


