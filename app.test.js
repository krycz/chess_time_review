const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { Chess } = require("chess.js");

const utils = require("./utils.js");
Object.assign(global, utils);

const board = require("./board.js");
Object.assign(global, board);

const { formatGameSelectDate, precomputeGamePositions, isTextEditableTarget } = require("./app.js");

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

  test("all three pages share cross-page navigation links and live status regions", () => {
    for (const html of [indexHtml, dailyHtml, todHtml]) {
      expect(html).toContain('data-nav-page="index.html"');
      expect(html).toContain('data-nav-page="daily_game_timeline.html"');
      expect(html).toContain('data-nav-page="time_of_day.html"');
      expect(html).toMatch(/id="status"[^>]*role="status"/);
    }
  });

  test("external chess.js CDN script includes Subresource Integrity", () => {
    expect(indexHtml).toMatch(/chess\.min\.js"[^>]*integrity="sha384-[A-Za-z0-9+/=]+"/);
    expect(indexHtml).toMatch(/crossorigin="anonymous"/);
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
});
