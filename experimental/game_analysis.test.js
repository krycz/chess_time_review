const fs = require("fs");
const path = require("path");
const analysis = require("./game_analysis");

describe("experimental/game_analysis.js pure evaluation and Maia blunder-risk math", () => {
  test("cpToWinPercent and mateToWinPercent behave monotonically and clamp cleanly", () => {
    expect(analysis.cpToWinPercent(0)).toBeCloseTo(50, 4);
    expect(analysis.cpToWinPercent(300)).toBeGreaterThan(70);
    expect(analysis.cpToWinPercent(-300)).toBeLessThan(30);
    expect(analysis.cpToWinPercent(100000)).toBeLessThanOrEqual(100);
    expect(analysis.mateToWinPercent(3)).toBe(100);
    expect(analysis.mateToWinPercent(-2)).toBe(0);
    expect(analysis.mateToWinPercent(0)).toBe(50);
  });

  test("evalToUserWinPercent respects white and black perspectives", () => {
    const pos = { cp: 200, mate: null };
    const wWin = analysis.evalToUserWinPercent(pos, "w");
    const bWin = analysis.evalToUserWinPercent(pos, "b");
    expect(wWin + bWin).toBeCloseTo(100, 5);
    expect(wWin).toBeGreaterThan(60);

    expect(analysis.evalToUserWinPercent({ cp: null, mate: 4 }, "w")).toBe(100);
    expect(analysis.evalToUserWinPercent({ cp: null, mate: 4 }, "b")).toBe(0);
  });

  test("classifyMove and computeMoveAccuracy categorize win-percent loss", () => {
    expect(analysis.classifyMove(55, 55, true).key).toBe("best");
    expect(analysis.classifyMove(55, 52, false).key).toBe("good");
    expect(analysis.classifyMove(60, 54, false).key).toBe("inaccuracy");
    expect(analysis.classifyMove(60, 48, false).key).toBe("mistake");
    expect(analysis.classifyMove(60, 35, false).key).toBe("blunder");

    expect(analysis.computeMoveAccuracy(0)).toBeCloseTo(100, 0);
    expect(analysis.computeMoveAccuracy(25)).toBeLessThan(35);
    expect(analysis.computeGameAccuracy([100, 80, 90])).toBeCloseTo(90, 1);
  });

  test("computeOpponentBlunderRisk calculates blunder probability and practical win%", () => {
    // Opponent currently has baseWinPct = 0.50
    const result = analysis.computeOpponentBlunderRisk(
      [
        { uci: "e7e5", probability: 0.45, winProbability: 0.50 }, // fine
        { uci: "g7g5", probability: 0.30, winProbability: 0.25 }, // -25% drop -> blunder!
        { uci: "f7f6", probability: 0.10, winProbability: 0.10 }, // -40% drop -> blunder!
      ],
      0.50
    );
    expect(result.blunderRisk).toBeCloseTo(0.40, 3);
    const expectedPractical = (0.45 * 0.5 + 0.30 * 0.75 + 0.10 * 0.90) / 0.85;
    expect(result.practicalWinPct).toBeCloseTo(expectedPractical, 3);
    expect(result.topReplies.filter((r) => r.isBlunder).map((r) => r.uci)).toEqual(["g7g5", "f7f6"]);
  });

  test("parseUciInfoLine extracts depth, multipv, score cp/mate, nodes, and PV", () => {
    const cpLine = analysis.parseUciInfoLine(
      "info depth 14 seldepth 20 multipv 2 score cp -45 nodes 123456 nps 500000 pv e7e5 g1f3 b8c6"
    );
    expect(cpLine).toEqual({
      depth: 14,
      multipv: 2,
      nodes: 123456,
      cp: -45,
      mate: null,
      pv: ["e7e5", "g1f3", "b8c6"],
      bestMove: "e7e5",
    });

    const mateLine = analysis.parseUciInfoLine("info depth 12 score mate 3 nodes 1000 pv d1h5 g7g6 h5e5");
    expect(mateLine.mate).toBe(3);
    expect(mateLine.cp).toBeNull();
    expect(mateLine.bestMove).toBe("d1h5");

    expect(analysis.parseUciInfoLine("readyok")).toBeNull();
    expect(analysis.parseUciInfoLine("info string NNUE loaded")).toBeNull();
  });

  test("computePgnSha256 produces deterministic 64-char lowercase hex digest", async () => {
    const h1 = await analysis.computePgnSha256("1. e4 e5 2. Nf3 Nc6");
    const h2 = await analysis.computePgnSha256("1. e4 e5 2. Nf3 Nc6");
    const h3 = await analysis.computePgnSha256("1. d4 d5");
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  test("enrichMoveClassifications and buildSummaryFromPlies handle White and Black moves", () => {
    const flatMoves = [
      { color: "w", san: "e4" },
      { color: "b", san: "f6" },
    ];
    const plies = [
      { cp: 20, mate: null, best: "e2e4", d: 15 },
      { cp: 20, mate: null, best: "e7e5", d: 15 },
      { cp: 320, mate: null, best: "g1f3", d: 15 },
    ];
    analysis.enrichMoveClassifications(plies, flatMoves, ["e2e4", "f7f6"]);
    expect(plies[1].cls).toBe("best");
    expect(plies[2].cls).toBe("blunder");

    const summary = analysis.buildSummaryFromPlies(plies, flatMoves);
    expect(summary.whiteBlunders).toBe(0);
    expect(summary.blackBlunders).toBe(1);
    expect(summary.plyCount).toBe(2);
    expect(summary.whiteAccuracy).toBeGreaterThan(summary.blackAccuracy);
  });

  test("createAnalysisCacheStore supports put/get, hash invalidation, remove, and clearAll", async () => {
    const store = analysis.createAnalysisCacheStore({ indexedDB: null });
    const record = {
      gameKey: "chesscom:12345",
      pgnSha256: "a".repeat(64),
      schemaVersion: 1,
      engineMeta: { depth: 15 },
      summary: { whiteAccuracy: 90, blackAccuracy: 85, whiteBlunders: 0, blackBlunders: 1 },
      plies: [{ cp: 15, mate: null, best: "e2e4", d: 15 }],
      updatedAt: "2027-01-01T00:00:00.000Z",
    };

    expect(await store.get("chesscom:12345", "a".repeat(64))).toBeNull();
    expect(await store.put(record)).toBe(true);

    // Matching hash (case-insensitive) hits cache.
    const hit = await store.get("chesscom:12345", "A".repeat(64));
    expect(hit).toEqual(record);

    // Stale hash misses cache.
    expect(await store.get("chesscom:12345", "b".repeat(64))).toBeNull();

    // Remove deletes specific key.
    expect(await store.remove("chesscom:12345")).toBe(true);
    expect(await store.get("chesscom:12345", "a".repeat(64))).toBeNull();

    // clearAll wipes all entries.
    await store.put(record);
    await store.put({ ...record, gameKey: "chesscom:67890" });
    expect(await store.clearAll()).toBe(true);
    expect(await store.get("chesscom:12345", "a".repeat(64))).toBeNull();
    expect(await store.get("chesscom:67890", "a".repeat(64))).toBeNull();
  });

  test("GA app.js and index.html remain decoupled from experimental/game_analysis.js", () => {
    const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
    const indexHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
    expect(appSrc).not.toMatch(/game_analysis|stockfish|maia|firebase/i);
    expect(indexHtml).not.toMatch(/game_analysis|stockfish|maia|firebase|auth_bootstrap/i);
    expect(indexHtml).toContain("experimental_loader.js");
    expect(appSrc).toContain("chesstime:init");
    expect(appSrc).toContain("chesstime:gamechange");
    expect(appSrc).toContain("chesstime:movechange");
    expect(appSrc).toContain("chesstime:timelinerender");
    expect(appSrc).toContain("chesstime:statsrender");
  });

  test("orderIndicesBySwing, selectTopDivergentOpponentPlies, and applyStockfishEval work correctly", () => {
    const plies = [
      { cp: 10, mate: null, best: "e2e4", d: 10, loss: 0, maiaWin: 0.50 },
      { cp: 20, mate: null, best: "e7e5", d: 10, loss: 12, maiaWin: 0.90 }, // Black to move, big SF vs Maia gap
      { cp: 15, mate: null, best: "g1f3", d: 10, loss: 25, maiaWin: 0.52 },
      { cp: 200, mate: null, best: "d7d5", d: 10, loss: 2, maiaWin: 0.72 }, // Black to move, smaller gap
    ];
    expect(analysis.orderIndicesBySwing(plies, 3)).toEqual([3, 2, 1, 0]);

    const fens = [
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
    ];
    // For userColor = "w", opponent-to-move plies are 1 and 3; ply 1 has larger |SF - Maia| gap.
    expect(analysis.selectTopDivergentOpponentPlies(plies, fens, "w", 1)).toEqual([1]);

    const target = { cp: null, mate: null, best: null, d: 0 };
    analysis.applyStockfishEval(target, {
      bestMove: "e7e5",
      pv1: { cp: -40, mate: null },
      pv2: { cp: -90, mate: null },
    }, "b", 15);
    // Inverted from Black's POV to White's POV.
    expect(target).toEqual({ cp: 40, mate: null, best: "e7e5", d: 15, cp2: 90 });
  });

  test("mount and unmount manage listeners and restore #clockCurveCard display for Daily games", () => {
    const makeEl = (tag) => ({
      tagName: tag.toUpperCase(),
      children: [],
      style: { display: "none" },
      attributes: {},
      className: "",
      textContent: "",
      innerHTML: "",
      parentNode: null,
      isConnected: true,
      clientWidth: 400,
      classList: {
        classes: new Set(),
        add(c) { this.classes.add(c); },
        toggle(c, force) {
          if (force) this.classes.add(c);
          else this.classes.delete(c);
        },
      },
      setAttribute(k, v) { this.attributes[k] = v; },
      addEventListener() {},
      removeEventListener() {},
      appendChild(child) { child.parentNode = this; this.children.push(child); },
      append(...nodes) {
        nodes.forEach((n) => {
          if (typeof n === "object" && n) this.appendChild(n);
        });
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
      },
      querySelectorAll() { return []; },
      querySelector() { return null; },
    });

    const card = makeEl("div");
    const origWindow = global.window;
    const origDocument = global.document;
    const listeners = {};
    global.window = {
      addEventListener(name, fn) { listeners[name] = fn; },
      removeEventListener(name, fn) { if (listeners[name] === fn) delete listeners[name]; },
      __chessTimeLastEvents: {},
    };
    global.document = {
      getElementById: (id) => (id === "clockCurveCard" ? card : null),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
    };

    try {
      analysis.mount({
        cacheStore: analysis.createAnalysisCacheStore({ indexedDB: null }),
        events: {
          "chesstime:timelinerender": { card, plot: null, svgWidth: 0, totalPlies: 2, hasClockCurve: false },
          "chesstime:gamechange": {
            game: { time_class: "daily", white: { rating: 1500 }, black: { rating: 1500 } },
            gameId: "daily/1",
            pgn: "1. e4 e5",
            flatMoves: [{ color: "w", san: "e4" }, { color: "b", san: "e5" }],
            precomputedGame: {
              initialFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
              plies: [],
            },
            userColor: "w",
          },
        },
      });
      expect(card.style.display).toBe("");
      expect(card.children.length).toBe(1);
      expect(Object.keys(listeners)).toEqual(
        expect.arrayContaining(["chesstime:init", "chesstime:gamechange", "chesstime:timelinerender", "chesstime:movechange"])
      );

      analysis.unmount();
      expect(card.children.length).toBe(0);
      expect(card.style.display).toBe("none");
      expect(Object.keys(listeners)).toHaveLength(0);
    } finally {
      global.window = origWindow;
      global.document = origDocument;
    }
  });

  test("board.js drawArrow appends SVG-namespaced defs on root svg without clearing existing arrows", () => {
    const board = require("../board.js");
    const makeSvgNode = (tag) => ({
      tagName: tag,
      attributes: {},
      children: [],
      setAttribute(k, v) { this.attributes[k] = v; },
      appendChild(c) { this.children.push(c); },
      querySelector(sel) {
        const id = sel.startsWith("#") ? sel.slice(1) : null;
        const walk = (node) => {
          if (id && node.attributes && node.attributes.id === id) return node;
          for (const ch of node.children || []) {
            const hit = walk(ch);
            if (hit) return hit;
          }
          return null;
        };
        return walk(this);
      },
    });
    const svg = makeSvgNode("svg");
    const origDoc = global.document;
    global.document = {
      getElementById: (id) => (id === "svgOverlay" ? svg : null),
      createElementNS: (_ns, tag) => makeSvgNode(tag),
    };

    try {
      board.drawArrow("e2", "e4");
      const countAfterFirst = svg.children.length;
      board.drawArrow("g1", "f3", { append: true, color: "#16a34a", className: "analysis-best-arrow" });
      expect(svg.children.length).toBe(countAfterFirst + 2); // <defs> on root svg + <g class="analysis-best-arrow">
      const addedDefs = svg.children.find((c) => c.tagName === "defs" && c.children[0].attributes.id === "arrowhead-16a34a");
      expect(addedDefs).toBeDefined();
      expect(addedDefs.children[0].children[0].tagName).toBe("path");
      const overlayGroup = svg.children.find((c) => c.tagName === "g");
      expect(overlayGroup.attributes.class).toBe("analysis-best-arrow");
      // Second arrow with same color reuses existing <defs>/<marker>.
      const countAfterSecond = svg.children.length;
      board.drawArrow("d2", "d4", { append: true, color: "#16a34a", className: "analysis-best-arrow" });
      expect(svg.children.length).toBe(countAfterSecond + 1);
    } finally {
      global.document = origDoc;
    }
  });

  test("computePositionCriticality and computeSideMedianDuration handle edge cases cleanly", () => {
    expect(analysis.computePositionCriticality({ cp: 200, cp2: -100, mate: null })).toBeGreaterThan(25);
    expect(analysis.computePositionCriticality({ cp: 15, cp2: 10, mate: null })).toBeLessThan(2);
    expect(analysis.computePositionCriticality({ cp: null, cp2: 50, mate: 3 })).toBeGreaterThan(40);
    expect(analysis.computePositionCriticality({ cp: 50, mate: null })).toBeNull();
    expect(analysis.computePositionCriticality(null)).toBeNull();

    // Skips opening move indices 0 and 1 when >= 4 moves for that side and >= 2 remain.
    const moves = [
      { color: "w", duration: 99 }, // idx 0 (skipped)
      { color: "b", duration: 10 },
      { color: "w", duration: 6 },  // idx 2
      { color: "b", duration: 12 },
      { color: "w", duration: 10 }, // idx 4
      { color: "b", duration: 14 },
      { color: "w", duration: 14 }, // idx 6
    ];
    expect(analysis.computeSideMedianDuration(moves, "w")).toBe(10);
    expect(analysis.computeSideMedianDuration([{ color: "w", duration: null }], "w")).toBeNull();
    expect(analysis.computeSideMedianDuration([], "b")).toBeNull();
  });

  test("computeMoveInsights covers every taxonomy, clock, creative, and trap branch", () => {
    const baseCtx = { medianDuration: 10, troubleThresholdSec: 30, isDaily: false };

    // Time scramble takes priority over everything else.
    const scramble = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "d2d4" },
      { cls: "blunder", pPlayed: 0.4 },
      { duration: 1, clkAfter: 20 },
      baseCtx
    );
    expect(scramble.taxonomy.key).toBe("time_scramble");

    // Daily ignores time scramble.
    const dailySkip = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "e2e4" },
      { cls: "blunder", pPlayed: 0.1 },
      { duration: 1, clkAfter: 20 },
      { medianDuration: 10, troubleThresholdSec: 30, isDaily: true }
    );
    expect(dailySkip.taxonomy.key).toBe("rushed");

    // Computer-only when popular human move diverges from SF best.
    const compOnly = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "d2d4" },
      { cls: "mistake", pPlayed: 0.35 },
      { duration: 12, clkAfter: 120 },
      baseCtx
    );
    expect(compOnly.taxonomy.key).toBe("computer_only");

    // Rushed miss (quick duration, not time trouble, not computer-only).
    const rushed = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "e2e4" },
      { cls: "mistake", pPlayed: 0.1 },
      { duration: 3, clkAfter: 120 },
      baseCtx
    );
    expect(rushed.taxonomy.key).toBe("rushed");

    // Blind spot (long think blunder/mistake).
    const blindSpot = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "e2e4" },
      { cls: "blunder", pPlayed: 0.1 },
      { duration: 25, clkAfter: 120 },
      baseCtx
    );
    expect(blindSpot.taxonomy.key).toBe("blind_spot");

    // Wasted clock (long think in flat position, criticality < 4, good/best move).
    const wasted = analysis.computeMoveInsights(
      { cp: 10, cp2: 0, mate: null },
      { cls: "good" },
      { duration: 25, clkAfter: 120 },
      baseCtx
    );
    expect(wasted.clockTag.key).toBe("wasted_clock");

    // Good think (long think in critical position, criticality >= 12, best move).
    const goodThink = analysis.computeMoveInsights(
      { cp: 200, cp2: 0, mate: null },
      { cls: "best" },
      { duration: 25, clkAfter: 120 },
      baseCtx
    );
    expect(goodThink.clockTag.key).toBe("good_think");

    // Creative find + practical trap can coexist on the same ply.
    const creativeTrap = analysis.computeMoveInsights(
      { cp: 50, cp2: -100, mate: null },
      { cls: "best", pPlayed: 0.02, oppRisk: 0.42 },
      { duration: 12, clkAfter: 120 },
      baseCtx
    );
    expect(creativeTrap.creativeTag.key).toBe("creative");
    expect(creativeTrap.trapTag.key).toBe("trap");
    expect(creativeTrap.trapTag.label).toBe("Trap 42%");
  });

  test("buildGameInsights aggregates per-side counts and ordered stateIndicesByKey", () => {
    const flatMoves = [
      { color: "w", san: "e4", moveNumber: 1, duration: 10, clkAfter: 170 },
      { color: "b", san: "e5", moveNumber: 1, duration: 10, clkAfter: 170 },
      { color: "w", san: "Qh5", moveNumber: 2, duration: 2, clkAfter: 168 },
      { color: "b", san: "g6", moveNumber: 2, duration: 10, clkAfter: 160 },
    ];
    const plies = [
      { cp: 20, cp2: 0, mate: null, best: "e2e4", mBest: "e2e4" },
      { cp: 20, cp2: 0, mate: null, best: "e7e5", mBest: "e7e5", cls: "best", pPlayed: 0.03 },
      { cp: 15, cp2: 0, mate: null, best: "g1f3", mBest: "g1f3", cls: "good", pPlayed: 0.5 },
      { cp: 200, cp2: 0, mate: null, best: "b8c6", mBest: "b8c6", cls: "blunder", pPlayed: 0.05 },
      { cp: 10, cp2: 0, mate: null, best: "h5e5", mBest: "h5e5", cls: "best", oppRisk: 0.35 },
    ];
    const insights = analysis.buildGameInsights(plies, flatMoves, { time_class: "blitz" });
    expect(insights.perMove).toHaveLength(4);
    expect(insights.sides.w.counts.creative).toBe(1);
    expect(insights.sides.w.stateIndicesByKey.creative).toEqual([1]);
    expect(insights.sides.w.counts.rushed).toBe(1);
    expect(insights.sides.w.stateIndicesByKey.rushed).toEqual([3]);
    expect(insights.sides.b.counts.trap).toBe(1);
    expect(insights.sides.b.stateIndicesByKey.trap).toEqual([4]);
  });

  test("Batch A UI: lens switching, popover dismissal, #gameStatsCard chips, and full listener cleanup", async () => {
    const makeEl = (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        children: [],
        style: { display: "" },
        attributes: {},
        className: "",
        textContent: "",
        innerHTML: "",
        parentNode: null,
        isConnected: true,
        clientWidth: 400,
        _listeners: {},
        classList: {
          classes: new Set(),
          add(...cs) { cs.forEach((c) => this.classes.add(c)); },
          remove(...cs) { cs.forEach((c) => this.classes.delete(c)); },
          contains(c) { return this.classes.has(c); },
          toggle(c, force) {
            const next = force === undefined ? !this.classes.has(c) : Boolean(force);
            if (next) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        setAttribute(k, v) {
          this.attributes[k] = String(v);
          if (k === "class") {
            this.className = String(v);
            this.classList.classes = new Set(String(v).split(/\s+/).filter(Boolean));
          }
        },
        getAttribute(k) { return this.attributes[k] ?? null; },
        addEventListener(name, fn) {
          this._listeners[name] = this._listeners[name] || [];
          this._listeners[name].push(fn);
        },
        removeEventListener(name, fn) {
          if (!this._listeners[name]) return;
          this._listeners[name] = this._listeners[name].filter((f) => f !== fn);
        },
        dispatch(name, ev) {
          (this._listeners[name] || []).forEach((fn) => fn(ev));
        },
        appendChild(child) { child.parentNode = this; this.children.push(child); },
        append(...nodes) {
          nodes.forEach((n) => {
            if (typeof n === "object" && n) this.appendChild(n);
            else if (n != null) this.textContent += String(n);
          });
        },
        removeChild(child) {
          this.children = this.children.filter((c) => c !== child);
          child.parentNode = null;
        },
        remove() {
          if (this.parentNode) this.parentNode.removeChild(this);
        },
        contains(target) {
          if (target === this) return true;
          return this.children.some((c) => c && typeof c.contains === "function" && c.contains(target));
        },
        querySelectorAll(sel) {
          const results = [];
          const match = (el) => {
            if (sel === ".analysis-stats-row") return el.className.split(/\s+/).includes("analysis-stats-row");
            if (sel === ".stats-side[data-color]") {
              return el.className.split(/\s+/).includes("stats-side") && el.getAttribute("data-color") != null;
            }
            return false;
          };
          const walk = (el) => {
            for (const ch of el.children || []) {
              if (match(ch)) results.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return results;
        },
        querySelector() { return null; },
      };
      return node;
    };

    const findAll = (root, pred, out = []) => {
      for (const ch of root.children || []) {
        if (pred(ch)) out.push(ch);
        findAll(ch, pred, out);
      }
      return out;
    };

    const card = makeEl("div");
    const statsCard = makeEl("div");
    const whiteSide = makeEl("div");
    whiteSide.className = "stats-side";
    whiteSide.setAttribute("data-color", "w");
    const blackSide = makeEl("div");
    blackSide.className = "stats-side";
    blackSide.setAttribute("data-color", "b");
    statsCard.appendChild(whiteSide);
    statsCard.appendChild(blackSide);

    const winListeners = {};
    const docListeners = {};
    const origWindow = global.window;
    const origDocument = global.document;

    global.window = {
      addEventListener(name, fn) { winListeners[name] = fn; },
      removeEventListener(name, fn) { if (winListeners[name] === fn) delete winListeners[name]; },
      __chessTimeLastEvents: {},
    };
    global.document = {
      getElementById: (id) => (id === "clockCurveCard" ? card : id === "gameStatsCard" ? statsCard : null),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener(name, fn) { docListeners[name] = fn; },
      removeEventListener(name, fn) { if (docListeners[name] === fn) delete docListeners[name]; },
    };

    const pgn = "1. e4 e5 2. Qh5 g6";
    const pgnSha256 = await analysis.computePgnSha256(pgn);
    const cacheStore = analysis.createAnalysisCacheStore({ indexedDB: null });
    await cacheStore.put({
      gameKey: "chesscom:999:w",
      pgnSha256,
      schemaVersion: 1,
      engineMeta: { depth: 15 },
      summary: { whiteAccuracy: 82.5, blackAccuracy: 90.0, whiteBlunders: 1, blackBlunders: 0, whiteMistakes: 0, blackMistakes: 0 },
      plies: [
        { cp: 20, cp2: 0, mate: null, best: "e2e4", mBest: "e2e4", d: 15 },
        { cp: 20, cp2: 0, mate: null, best: "e7e5", mBest: "e7e5", d: 15, cls: "best", pPlayed: 0.02, maiaWin: 0.52 },
        { cp: 15, cp2: 0, mate: null, best: "g1f3", mBest: "g1f3", d: 15, cls: "good", pPlayed: 0.4, maiaWin: 0.5 },
        { cp: 200, cp2: 0, mate: null, best: "b8c6", mBest: "b8c6", d: 15, cls: "blunder", loss: 25, sym: "??", pPlayed: 0.05, maiaWin: 0.7 },
        { cp: 10, cp2: 0, mate: null, best: "h5e5", mBest: "h5e5", d: 15, cls: "best", oppRisk: 0.35, maiaWin: 0.51 },
      ],
    });

    const selectedStates = [];
    const selectedMoves = [];
    try {
      analysis.mount({
        cacheStore,
        events: {
          "chesstime:init": {
            selectMoveIndex: (m) => selectedMoves.push(m),
            selectStateIndex: (s) => selectedStates.push(s),
          },
          "chesstime:timelinerender": { card, plot: null, svgWidth: 0, totalPlies: 4, hasClockCurve: false },
          "chesstime:gamechange": {
            game: { time_class: "blitz", white: { rating: 1500 }, black: { rating: 1500 } },
            gameId: "999",
            pgn,
            flatMoves: [
              { color: "w", san: "e4", moveNumber: 1, duration: 10, clkAfter: 170 },
              { color: "b", san: "e5", moveNumber: 1, duration: 10, clkAfter: 170 },
              { color: "w", san: "Qh5", moveNumber: 2, duration: 2, clkAfter: 168 },
              { color: "b", san: "g6", moveNumber: 2, duration: 10, clkAfter: 160 },
            ],
            precomputedGame: {
              initialFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
              plies: [],
            },
            userColor: "w",
          },
        },
      });

      // Allow async SHA-256 + cache get to resolve.
      await new Promise((r) => setTimeout(r, 20));

      expect(Object.keys(winListeners)).toEqual(
        expect.arrayContaining(["chesstime:init", "chesstime:gamechange", "chesstime:timelinerender", "chesstime:movechange", "chesstime:statsrender"])
      );
      expect(Object.keys(docListeners)).toEqual(expect.arrayContaining(["click", "keydown"]));

      // #gameStatsCard received accuracy + clickable insight chips for White (navigates by 0-based moveIdx).
      expect(statsCard.querySelectorAll(".analysis-stats-row")).toHaveLength(2);
      const chips = findAll(whiteSide, (n) => n.className.includes("analysis-stat-chip"));
      expect(chips.length).toBeGreaterThanOrEqual(1);
      chips[0].dispatch("click", {});
      // Priority key order puts "rushed" first: White's move 2 Qh5 is moveIdx 2 (stateIdx 3).
      expect(selectedMoves).toEqual([2]);
      expect(selectedStates).toEqual([]);

      // Timeline SVG exposes slider semantics and keyboard controls.
      const svgSlider = findAll(card, (n) => n.getAttribute("role") === "slider")[0];
      expect(svgSlider).toBeDefined();
      expect(svgSlider.getAttribute("tabindex")).toBe("0");
      expect(svgSlider.getAttribute("aria-valuemin")).toBe("0");
      expect(svgSlider.getAttribute("aria-valuemax")).toBe("4");
      svgSlider.dispatch("keydown", { key: "ArrowRight", preventDefault() {}, stopPropagation() {} });
      svgSlider.dispatch("keydown", { key: "End", preventDefault() {}, stopPropagation() {} });
      svgSlider.dispatch("keydown", { key: "Home", preventDefault() {}, stopPropagation() {} });
      expect(selectedStates).toEqual([1, 4, 0]);

      // Switching lenses updates aria-selected, roving tabindex, and SVG contents.
      const tabs = findAll(card, (n) => n.getAttribute("role") === "tab");
      expect(tabs).toHaveLength(3);
      tabs[1].dispatch("click", {}); // Clock
      expect(tabs[1].getAttribute("aria-selected")).toBe("true");
      expect(tabs[1].getAttribute("tabindex")).toBe("0");
      expect(tabs[0].getAttribute("aria-selected")).toBe("false");
      expect(tabs[0].getAttribute("tabindex")).toBe("-1");
      let stopped = false;
      tabs[1].dispatch("keydown", { key: "ArrowRight", preventDefault() {}, stopPropagation() { stopped = true; } });
      expect(stopped).toBe(true);
      expect(tabs[2].getAttribute("aria-selected")).toBe("true");
      expect(findAll(card, (n) => n.className === "analysis-human-line").length).toBe(1);

      // Popover opens via ⋮ button and closes on Escape (restoring focus) / outside click.
      const menuBtn = findAll(card, (n) => n.getAttribute("aria-haspopup") === "true")[0];
      let menuFocused = false;
      menuBtn.focus = () => { menuFocused = true; };
      const popover = findAll(card, (n) => n.getAttribute("role") === "group")[0];
      expect(menuBtn.getAttribute("aria-expanded")).toBe("false");
      menuBtn.dispatch("click", {});
      expect(menuBtn.getAttribute("aria-expanded")).toBe("true");
      docListeners.keydown({ key: "Escape" });
      expect(menuBtn.getAttribute("aria-expanded")).toBe("false");
      expect(menuFocused).toBe(true);
      menuBtn.dispatch("click", {});
      docListeners.click({ target: makeEl("div") });
      expect(menuBtn.getAttribute("aria-expanded")).toBe("false");
      expect(popover).toBeDefined();

      // Re-rendering stats triggers re-injection via chesstime:statsrender.
      winListeners["chesstime:statsrender"]({ detail: { card: statsCard, hasStats: true } });
      expect(statsCard.querySelectorAll(".analysis-stats-row")).toHaveLength(2);

      // Switching to a game without PGN clears stale analysis UI & injected stats rows.
      winListeners["chesstime:gamechange"]({
        detail: {
          game: { time_class: "daily", white: { rating: 1500 }, black: { rating: 1500 } },
          gameId: "no-pgn",
          pgn: "",
          flatMoves: [{ color: "w", san: "e4", moveNumber: 1 }],
          precomputedGame: { initialFen: "", plies: [] },
          userColor: "w",
        },
      });
      expect(statsCard.querySelectorAll(".analysis-stats-row")).toHaveLength(0);

      // Unmount removes panel, injected stats rows, and ALL window + document listeners.
      analysis.unmount();
      expect(card.children).toHaveLength(0);
      expect(statsCard.querySelectorAll(".analysis-stats-row")).toHaveLength(0);
      expect(Object.keys(winListeners)).toHaveLength(0);
      expect(Object.keys(docListeners)).toHaveLength(0);
    } finally {
      global.window = origWindow;
      global.document = origDocument;
    }
  });

  test("Review fixes: mate2 criticality, full UCI promotion match, and zero-second bullet median", () => {
    const target = { cp: null, mate: null, best: null, d: 0 };
    analysis.applyStockfishEval(target, {
      bestMove: "d1h5",
      pv1: { cp: null, mate: 2 },
      pv2: { cp: null, mate: -1 },
    }, "w", 15);
    expect(target.mate).toBe(2);
    expect(target.mate2).toBe(-1);
    expect(analysis.computePositionCriticality(target)).toBe(100);

    // Underpromotion e7e8n must NOT be marked best when engine prefers e7e8q.
    const flatMoves = [{ color: "w", san: "e8=N" }];
    const plies = [
      { cp: 500, mate: null, best: "e7e8q", d: 15 },
      { cp: -200, mate: null, best: "a1a2", d: 15 },
    ];
    analysis.enrichMoveClassifications(plies, flatMoves, ["e7e8n"]);
    expect(plies[1].cls).toBe("blunder");

    // Fast bullet game with medianDuration === 0 still tags instant blunder as rushed.
    const rushedBullet = analysis.computeMoveInsights(
      { cp: 100, mate: null, best: "e2e4", mBest: "e2e4" },
      { cls: "blunder", pPlayed: 0.1 },
      { duration: 0, clkAfter: 45 },
      { medianDuration: 0, troubleThresholdSec: 10, isDaily: false }
    );
    expect(rushedBullet.taxonomy.key).toBe("rushed");
  });

  test("Review fix: ResizeObserver disconnects and re-observes new svgEl when Daily panel is recreated", () => {
    const origWin = global.window;
    const origDoc = global.document;
    const origRO = global.ResizeObserver;
    let disconnectCount = 0;
    const observed = [];
    global.ResizeObserver = class {
      observe(el) { observed.push(el); }
      disconnect() { disconnectCount++; }
    };

    const makeEl = (tag) => ({
      tagName: tag.toUpperCase(),
      children: [],
      style: { display: "none" },
      attributes: {},
      className: "",
      textContent: "",
      innerHTML: "",
      parentNode: null,
      get isConnected() { return Boolean(this.parentNode); },
      clientWidth: 400,
      classList: {
        classes: new Set(),
        add(c) { this.classes.add(c); },
        remove(c) { this.classes.delete(c); },
        toggle(c, force) { if (force) this.classes.add(c); else this.classes.delete(c); },
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      addEventListener() {},
      removeEventListener() {},
      appendChild(child) { child.parentNode = this; this.children.push(child); },
      append(...nodes) { nodes.forEach((n) => { if (typeof n === "object" && n) this.appendChild(n); }); },
      removeChild(child) { this.children = this.children.filter((c) => c !== child); child.parentNode = null; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
    });

    const card = makeEl("div");
    const winListeners = {};
    global.window = {
      addEventListener(n, fn) { winListeners[n] = fn; },
      removeEventListener(n, fn) { if (winListeners[n] === fn) delete winListeners[n]; },
      __chessTimeLastEvents: {},
    };
    global.document = {
      getElementById: (id) => (id === "clockCurveCard" ? card : null),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      analysis.mount({
        cacheStore: analysis.createAnalysisCacheStore({ indexedDB: null }),
        events: {
          "chesstime:timelinerender": { card, plot: null, svgWidth: 0, totalPlies: 2, hasClockCurve: false },
          "chesstime:gamechange": {
            game: { time_class: "daily", white: { rating: 1500 }, black: { rating: 1500 } },
            gameId: "d1",
            pgn: "1. e4 e5",
            flatMoves: [{ color: "w", san: "e4" }, { color: "b", san: "e5" }],
            precomputedGame: { initialFen: "", plies: [] },
            userColor: "w",
          },
        },
      });
      expect(observed).toHaveLength(1);
      // Simulate app.js renderClockCurveCard() clearing card.innerHTML on next Daily game.
      card.children.forEach((c) => { c.parentNode = null; });
      card.children = [];
      winListeners["chesstime:timelinerender"]({ detail: { card, plot: null, svgWidth: 0, totalPlies: 2, hasClockCurve: false } });
      expect(disconnectCount).toBe(1);
      expect(observed).toHaveLength(2);
      expect(observed[1]).not.toBe(observed[0]);
      analysis.unmount();
      expect(disconnectCount).toBe(2);
    } finally {
      global.window = origWin;
      global.document = origDoc;
      global.ResizeObserver = origRO;
    }
  });

  test("Copilot fixes: mate 0 normalization, coveredProb, repetition history, and eligibility", () => {
    // White delivers checkmate (Black to move, score mate 0).
    const whiteMates = analysis.normalizeEngineEvalToWhitePov({ cp: null, mate: 0 }, "b");
    expect(whiteMates).toEqual({ cp: 10000, mate: 0 });
    expect(analysis.evalToUserWinPercent(whiteMates, "w")).toBe(100);
    expect(analysis.evalToUserWinPercent(whiteMates, "b")).toBe(0);
    expect(analysis.formatEvalScore(whiteMates)).toBe("+#");

    // Black delivers checkmate (White to move, score mate 0).
    const blackMates = analysis.normalizeEngineEvalToWhitePov({ cp: null, mate: 0 }, "w");
    expect(blackMates).toEqual({ cp: -10000, mate: 0 });
    expect(analysis.evalToUserWinPercent(blackMates, "w")).toBe(0);
    expect(analysis.evalToUserWinPercent(blackMates, "b")).toBe(100);
    expect(analysis.formatEvalScore(blackMates)).toBe("-#");

    // Alternative mating move (not engine's #1 mate move) still gets 0% loss / "best".
    const matePliesW = [
      { cp: null, mate: 1, best: "d1h5", d: 15 },
      { ...whiteMates, best: null, d: 15 },
    ];
    analysis.enrichMoveClassifications(matePliesW, [{ color: "w", san: "Qd8#" }], ["d1d8"]);
    expect(matePliesW[1].cls).toBe("best");
    expect(matePliesW[1].loss).toBe(0);

    const matePliesB = [
      { cp: null, mate: -1, best: "d8h4", d: 15 },
      { ...blackMates, best: null, d: 15 },
    ];
    analysis.enrichMoveClassifications(matePliesB, [{ color: "b", san: "Qd1#" }], ["d8d1"]);
    expect(matePliesB[1].cls).toBe("best");
    expect(matePliesB[1].loss).toBe(0);

    // computeOpponentBlunderRisk exposes coveredProb.
    const risk = analysis.computeOpponentBlunderRisk(
      [
        { uci: "e7e5", probability: 0.4, winProbability: 0.5 },
        { uci: "g7g5", probability: 0.25, winProbability: 0.2 },
      ],
      0.5
    );
    expect(risk.coveredProb).toBeCloseTo(0.65, 3);
    expect(analysis.computeOpponentBlunderRisk([], 0.5).coveredProb).toBe(0);

    // buildStockfishPositionCommand preserves repetition history and falls back when incomplete.
    const initFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const fens = [initFen, "fen1", "fen2"];
    expect(analysis.buildStockfishPositionCommand(initFen, fens, ["e2e4", "e7e5"], 0)).toBe(`position fen ${initFen}`);
    expect(analysis.buildStockfishPositionCommand(initFen, fens, ["e2e4", "e7e5"], 2)).toBe(`position fen ${initFen} moves e2e4 e7e5`);
    expect(analysis.buildStockfishPositionCommand(initFen, fens, ["e2e4", ""], 2)).toBe("position fen fen2");

    // getAnalysisEligibility rejects unsupported variants and desynchronized replays.
    expect(analysis.getAnalysisEligibility({ game: { rules: "chess960" }, pgn: "1. e4 e5" }).ok).toBe(false);
    expect(analysis.getAnalysisEligibility({
      game: { rules: "chess" },
      pgn: "1. e4 e5",
      precomputedGame: { desyncedAt: 3 },
    }).ok).toBe(false);
    expect(analysis.getAnalysisEligibility({
      game: { rules: "chess" },
      pgn: "1. e4 e5",
      precomputedGame: { desyncedAt: -1 },
    }).ok).toBe(true);
    expect(analysis.getAnalysisEligibility({ game: {}, pgn: "1. e4 e5" }).ok).toBe(true);
  });

  test("Copilot fix: IndexedDB put waits for tx.oncomplete and returns false on tx.onabort", async () => {
    let lastTx = null;
    let lastReq = null;
    const mockDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        lastTx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: () => ({
            put: () => {
              lastReq = { onsuccess: null, onerror: null, result: "k" };
              return lastReq;
            },
          }),
        };
        return lastTx;
      },
    };
    const mockIdb = {
      open: () => {
        const req = { result: mockDb, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        setTimeout(() => req.onsuccess && req.onsuccess(), 0);
        return req;
      },
    };

    const store = analysis.createAnalysisCacheStore({ indexedDB: mockIdb });
    const putPromise = store.put({ gameKey: "chesscom:1:w", pgnSha256: "a".repeat(64) });
    let resolved = false;
    putPromise.then(() => { resolved = true; });
    await new Promise((r) => setTimeout(r, 10));
    lastReq.onsuccess();
    await new Promise((r) => setTimeout(r, 0));
    expect(resolved).toBe(false);
    lastTx.onabort();
    expect(await putPromise).toBe(false);

    const putOkPromise = store.put({ gameKey: "chesscom:2:w", pgnSha256: "a".repeat(64) });
    await new Promise((r) => setTimeout(r, 10));
    lastReq.onsuccess();
    lastTx.oncomplete();
    expect(await putOkPromise).toBe(true);
  });

  test("Copilot fix: cache key isolates viewer color and failed Maia record keeps Retry Maia visible", async () => {
    const makeEl = (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        children: [],
        style: { display: "" },
        attributes: {},
        className: "",
        textContent: "",
        innerHTML: "",
        parentNode: null,
        isConnected: true,
        clientWidth: 400,
        classList: {
          classes: new Set(),
          add(...cs) { cs.forEach((c) => this.classes.add(c)); },
          remove(...cs) { cs.forEach((c) => this.classes.delete(c)); },
          contains(c) { return this.classes.has(c); },
          toggle(c, force) {
            const next = force === undefined ? !this.classes.has(c) : Boolean(force);
            if (next) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] ?? null; },
        addEventListener() {},
        removeEventListener() {},
        appendChild(child) { child.parentNode = this; this.children.push(child); },
        append(...nodes) {
          nodes.forEach((n) => {
            if (typeof n === "object" && n) this.appendChild(n);
            else if (n != null) this.textContent += String(n);
          });
        },
        removeChild(child) { this.children = this.children.filter((c) => c !== child); child.parentNode = null; },
        querySelectorAll() { return []; },
        querySelector() { return null; },
      };
      return node;
    };
    const findAll = (root, pred, out = []) => {
      for (const ch of root.children || []) {
        if (pred(ch)) out.push(ch);
        findAll(ch, pred, out);
      }
      return out;
    };

    const card = makeEl("div");
    const winListeners = {};
    const origWin = global.window;
    const origDoc = global.document;
    global.window = {
      addEventListener(n, fn) { winListeners[n] = fn; },
      removeEventListener(n, fn) { if (winListeners[n] === fn) delete winListeners[n]; },
      __chessTimeLastEvents: {},
    };
    global.document = {
      getElementById: (id) => (id === "clockCurveCard" ? card : null),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };

    const pgn = "1. e4 e5";
    const pgnSha256 = await analysis.computePgnSha256(pgn);
    const cacheStore = analysis.createAnalysisCacheStore({ indexedDB: null });
    await cacheStore.put({
      gameKey: "chesscom:555:w",
      pgnSha256,
      schemaVersion: 1,
      engineMeta: { depth: 15, maiaStatus: "failed", maiaModel: "" },
      summary: { whiteAccuracy: 90, blackAccuracy: 90, whiteBlunders: 0, blackBlunders: 0, whiteMistakes: 0, blackMistakes: 0 },
      plies: [{ cp: 20, mate: null, best: "e2e4", d: 15 }],
    });

    try {
      analysis.mount({
        cacheStore,
        events: {
          "chesstime:timelinerender": { card, plot: null, svgWidth: 0, totalPlies: 2, hasClockCurve: false },
          "chesstime:gamechange": {
            game: { time_class: "blitz", white: { rating: 1500 }, black: { rating: 1500 } },
            gameId: "555",
            pgn,
            flatMoves: [{ color: "w", san: "e4" }, { color: "b", san: "e5" }],
            precomputedGame: { initialFen: "", plies: [] },
            userColor: "w",
          },
        },
      });
      await new Promise((r) => setTimeout(r, 20));

      const status = findAll(card, (n) => n.className.includes("analysis-status"))[0];
      expect(status.textContent).toBe("Cached (d15, Maia failed)");
      const retryBtn = findAll(card, (n) => n.tagName === "BUTTON" && n.textContent === "Retry Maia")[0];
      expect(retryBtn).toBeDefined();
      expect(retryBtn.classList.contains("analysis-hidden")).toBe(false);

      // Opening the same game from Black's perspective misses White's cache key.
      winListeners["chesstime:gamechange"]({
        detail: {
          game: { time_class: "blitz", white: { rating: 1500 }, black: { rating: 1500 } },
          gameId: "555",
          pgn,
          flatMoves: [{ color: "w", san: "e4" }, { color: "b", san: "e5" }],
          precomputedGame: { initialFen: "", plies: [] },
          userColor: "b",
        },
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(status.textContent).toBe("Not analyzed");

      analysis.unmount();
    } finally {
      global.window = origWin;
      global.document = origDoc;
    }
  });

  test("Off-by-one fix: Clock bars, direct clicks, playhead, and readout align in both pre-move and post-move modes", async () => {
    const makeEl = (tag) => {
      let _inner = "";
      const node = {
        tagName: tag.toUpperCase(),
        children: [],
        style: { display: "" },
        attributes: {},
        className: "",
        textContent: "",
        parentNode: null,
        isConnected: true,
        clientWidth: 400,
        _listeners: {},
        get innerHTML() { return _inner; },
        set innerHTML(v) {
          _inner = v;
          if (v === "") {
            this.children = [];
            this.textContent = "";
          }
        },
        classList: {
          classes: new Set(),
          add(...cs) { cs.forEach((c) => this.classes.add(c)); },
          remove(...cs) { cs.forEach((c) => this.classes.delete(c)); },
          contains(c) { return this.classes.has(c); },
          toggle(c, force) {
            const next = force === undefined ? !this.classes.has(c) : Boolean(force);
            if (next) this.classes.add(c);
            else this.classes.delete(c);
          },
        },
        setAttribute(k, v) {
          this.attributes[k] = String(v);
          if (k === "class") this.className = String(v);
        },
        getAttribute(k) { return this.attributes[k] ?? null; },
        addEventListener(name, fn) {
          this._listeners[name] = this._listeners[name] || [];
          this._listeners[name].push(fn);
        },
        removeEventListener(name, fn) {
          if (!this._listeners[name]) return;
          this._listeners[name] = this._listeners[name].filter((f) => f !== fn);
        },
        dispatch(name, ev) {
          (this._listeners[name] || []).forEach((fn) => fn(ev));
        },
        appendChild(child) { child.parentNode = this; this.children.push(child); },
        append(...nodes) {
          nodes.forEach((n) => {
            if (typeof n === "object" && n) this.appendChild(n);
            else if (n != null) this.textContent += String(n);
          });
        },
        removeChild(child) { this.children = this.children.filter((c) => c !== child); child.parentNode = null; },
        querySelectorAll() { return []; },
        querySelector() { return null; },
      };
      return node;
    };
    const findAll = (root, pred, out = []) => {
      for (const ch of root.children || []) {
        if (pred(ch)) out.push(ch);
        findAll(ch, pred, out);
      }
      return out;
    };
    const collectText = (node) =>
      (node.textContent || "") + (node.children || []).map(collectText).join(" ");

    const card = makeEl("div");
    const winListeners = {};
    const origWin = global.window;
    const origDoc = global.document;
    global.window = {
      addEventListener(n, fn) { winListeners[n] = fn; },
      removeEventListener(n, fn) { if (winListeners[n] === fn) delete winListeners[n]; },
      __chessTimeLastEvents: {},
    };
    global.document = {
      getElementById: (id) => (id === "clockCurveCard" ? card : null),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };

    const pgn = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6";
    const pgnSha256 = await analysis.computePgnSha256(pgn);
    const cacheStore = analysis.createAnalysisCacheStore({ indexedDB: null });
    await cacheStore.put({
      gameKey: "chesscom:777:w",
      pgnSha256,
      schemaVersion: 1,
      engineMeta: { depth: 15 },
      summary: { whiteAccuracy: 70, blackAccuracy: 95, whiteBlunders: 1, blackBlunders: 0, whiteMistakes: 0, blackMistakes: 0 },
      plies: [
        { cp: 20, cp2: 0, mate: null, best: "e2e4", mBest: "e2e4", d: 15 },
        { cp: 20, cp2: 0, mate: null, best: "e7e5", mBest: "e7e5", d: 15, cls: "best" },
        { cp: 25, cp2: 0, mate: null, best: "d2d4", mBest: "d2d4", d: 15, cls: "good" },
        { cp: -300, cp2: 0, mate: null, best: "b8c6", mBest: "b8c6", d: 15, cls: "blunder", sym: "??", loss: 35, pPlayed: 0.1 },
        { cp: -290, cp2: 0, mate: null, best: "f1c4", mBest: "f1c4", d: 15, cls: "best" },
        { cp: -280, cp2: 0, mate: null, best: "g8f6", mBest: "g8f6", d: 15, cls: "best" },
        { cp: -280, cp2: 0, mate: null, best: "d2d3", mBest: "d2d3", d: 15, cls: "best" },
      ],
    });

    const plot = { left: 40, right: 640, top: 8, bottom: 60 }; // width = 600 across 6 plies => 100px/ply
    const xOf = (idx) => plot.left + (idx / 6) * (plot.right - plot.left);
    const selectedMoves = [];
    const selectedStates = [];

    try {
      analysis.mount({
        cacheStore,
        events: {
          "chesstime:init": {
            selectMoveIndex: (m) => selectedMoves.push(m),
            selectStateIndex: (s) => selectedStates.push(s),
          },
          "chesstime:timelinerender": { card, plot, svgWidth: 660, totalPlies: 6, hasClockCurve: true },
          "chesstime:movechange": { selectedMoveIndex: 0, stateIndex: 0, showAfter: false, displayOrientation: "w" },
          "chesstime:gamechange": {
            game: { time_class: "blitz", white: { rating: 1500 }, black: { rating: 1500 } },
            gameId: "777",
            pgn,
            flatMoves: [
              { color: "w", san: "e4", moveNumber: 1, duration: 10, clkAfter: 170 },
              { color: "b", san: "e5", moveNumber: 1, duration: 5, clkAfter: 175 },
              { color: "w", san: "Nf3", moveNumber: 2, duration: 45, clkAfter: 125 },
              { color: "b", san: "Nc6", moveNumber: 2, duration: 5, clkAfter: 170 },
              { color: "w", san: "Bc4", moveNumber: 3, duration: 10, clkAfter: 115 },
              { color: "b", san: "Nf6", moveNumber: 3, duration: 5, clkAfter: 165 },
            ],
            precomputedGame: { initialFen: "", plies: [] },
            userColor: "w",
          },
        },
      });
      await new Promise((r) => setTimeout(r, 20));

      // Switch to Clock lens.
      const tabs = findAll(card, (n) => n.getAttribute("role") === "tab");
      tabs[1].dispatch("click", {});

      // In default pre-move mode (showAfter = false), White's 2. Nf3 bar (moveIdx 2) sits at xOf(2) = 240.
      const getNf3Bar = () => findAll(card, (n) => n.tagName === "RECT" && n.className === "analysis-bar-blunder")[0];
      const barPre = getNf3Bar();
      expect(barPre).toBeDefined();
      const preCenter = Number(barPre.getAttribute("x")) + Number(barPre.getAttribute("width")) / 2;
      expect(preCenter).toBeCloseTo(xOf(2), 1);

      // Clicking the bar selects moveIdx 2 (White's 2. Nf3), stopping fallback to selectStateIndex.
      let stopped = false;
      barPre.dispatch("click", { stopPropagation() { stopped = true; } });
      expect(stopped).toBe(true);
      expect(selectedMoves).toEqual([2]);
      expect(selectedStates).toEqual([]);

      // Moving to selectedMoveIndex=2, stateIndex=2 (showAfter=false) aligns playhead at xOf(2) and shows 2. Nf3's stats.
      winListeners["chesstime:movechange"]({
        detail: { selectedMoveIndex: 2, stateIndex: 2, showAfter: false, displayOrientation: "w" },
      });
      const playheadPre = findAll(card, (n) => n.className === "analysis-playhead")[0];
      expect(Number(playheadPre.getAttribute("x1"))).toBeCloseTo(xOf(2), 1);
      const readoutPre = collectText(findAll(card, (n) => n.className === "analysis-readout")[0]);
      expect(readoutPre).toContain("Think 45s");
      expect(readoutPre).toContain("Blind spot");

      // Toggling showAfter=true redraws 2. Nf3's bar at xOf(3) = 340, playhead aligns at xOf(3), click still selects moveIdx 2.
      winListeners["chesstime:movechange"]({
        detail: { selectedMoveIndex: 2, stateIndex: 3, showAfter: true, displayOrientation: "w" },
      });
      const barPost = getNf3Bar();
      const postCenter = Number(barPost.getAttribute("x")) + Number(barPost.getAttribute("width")) / 2;
      expect(postCenter).toBeCloseTo(xOf(3), 1);
      const playheadPost = findAll(card, (n) => n.className === "analysis-playhead")[0];
      expect(Number(playheadPost.getAttribute("x1"))).toBeCloseTo(xOf(3), 1);
      barPost.dispatch("click", { stopPropagation() {} });
      expect(selectedMoves).toEqual([2, 2]);

      analysis.unmount();
    } finally {
      global.window = origWin;
      global.document = origDoc;
    }
  });
});
