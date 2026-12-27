// Unit tests for utils.js pure functions
const {
  parseClockToSeconds,
  parseTimeControl,
  parseMovesWithClocks,
  computeDurations,
  durationToBarPercent,
  loadRecentGamesFromArchives,
  getCurrentMonthArchiveUrl,
  ensureCurrentMonthArchive,
  fmtSeconds,
  getCapturedPieces,
  isBotGame,
  getGameResultMethod,
  getVariantLabel,
  extractActivitiesFromProfile,
  extractActivitiesFromStats,
  extractActivitiesFromClubs,
  loadPlayerActivities,
} = require("./utils.js");

describe("isBotGame", () => {
  test("recognizes games against a coach from the PGN event", () => {
    expect(isBotGame({
      pgn: '[Event "Play vs Coach"]',
      white: { username: "kr_cz" },
      black: { username: "Coach-Magnus" },
    })).toBe(true);
  });

  test("recognizes a player explicitly titled BOT", () => {
    expect(isBotGame({
      white: { username: "kr_cz" },
      black: { username: "computer", title: "BOT" },
    })).toBe(true);
  });

  test("does not exclude ordinary games", () => {
    expect(isBotGame({
      pgn: '[Event "Daily Chess"]',
      white: { username: "kr_cz" },
      black: { username: "friend" },
    })).toBe(false);
  });
});

describe("getGameResultMethod", () => {
  test("marks wins by checkmate, resignation, and timeout", () => {
    expect(getGameResultMethod("win", "checkmated", "win")).toBe("Won by checkmate");
    expect(getGameResultMethod("win", "resigned", "win")).toBe("Won by resignation");
    expect(getGameResultMethod("win", "timeout", "win")).toBe("Won on time");
    expect(getGameResultMethod("win", "abandoned", "win")).toBe("Won by abandonment");
  });

  test("marks losses by the same causes", () => {
    expect(getGameResultMethod("checkmated", "win", "loss")).toBe("Lost by checkmate");
    expect(getGameResultMethod("resigned", "win", "loss")).toBe("Lost by resignation");
    expect(getGameResultMethod("timeout", "win", "loss")).toBe("Lost on time");
  });

  test("returns null for draws", () => {
    expect(getGameResultMethod("agreed", "agreed", "draw")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseClockToSeconds
// ---------------------------------------------------------------------------
describe("parseClockToSeconds", () => {
  test("H:MM:SS format", () => {
    expect(parseClockToSeconds("0:15:00")).toBe(900);
    expect(parseClockToSeconds("1:00:00")).toBe(3600);
    expect(parseClockToSeconds("0:00:05")).toBe(5);
  });

  test("MM:SS format", () => {
    expect(parseClockToSeconds("14:50")).toBe(890);
    expect(parseClockToSeconds("0:00")).toBe(0);
    expect(parseClockToSeconds("10:10")).toBe(610);
  });

  test("single number", () => {
    expect(parseClockToSeconds("600")).toBe(600);
  });

  test("preserves fractional seconds", () => {
    expect(parseClockToSeconds("0:05:22.7")).toBeCloseTo(322.7);
  });

  test("D:HH:MM:SS format", () => {
    expect(parseClockToSeconds("2:23:55:00")).toBe(258900);
    expect(parseClockToSeconds("0:00:04:30")).toBe(270);
  });

  test("null / empty returns null", () => {
    expect(parseClockToSeconds(null)).toBeNull();
    expect(parseClockToSeconds("")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseTimeControl
// ---------------------------------------------------------------------------
describe("parseTimeControl", () => {
  test("plain seconds", () => {
    expect(parseTimeControl("600")).toEqual({ initial: 600, increment: 0 });
  });

  test("seconds + increment", () => {
    expect(parseTimeControl("600+5")).toEqual({ initial: 600, increment: 5 });
    expect(parseTimeControl("900+10")).toEqual({ initial: 900, increment: 10 });
  });

  test("daily / correspondence format", () => {
    expect(parseTimeControl("1/259200")).toEqual({ initial: 259200, increment: 0 });
  });

  test("null / empty", () => {
    expect(parseTimeControl(null)).toEqual({ initial: null, increment: 0 });
    expect(parseTimeControl("")).toEqual({ initial: null, increment: 0 });
  });

  test("malformed returns nulls gracefully", () => {
    const result = parseTimeControl("abc");
    expect(result.increment).toBe(0);
    // initial will be NaN from parseInt, which is not finite, so should be null
    expect(result.initial).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseMovesWithClocks
// ---------------------------------------------------------------------------

// A minimal representative PGN with %clk for both colors, 900+10 time control.
const SAMPLE_PGN = `[Event "Test"]
[White "Alice"]
[Black "Bob"]
[TimeControl "900+10"]

1. e4 {[%clk 0:14:55]} e5 {[%clk 0:14:58]} 2. Nf3 {[%clk 0:14:48]} Nc6 {[%clk 0:14:53]} 3. Bb5 {[%clk 0:14:40]} a6 {[%clk 0:14:47]} 1-0
`;

describe("parseMovesWithClocks", () => {
  test("parses 3 full moves", () => {
    const moves = parseMovesWithClocks(SAMPLE_PGN);
    expect(moves).toHaveLength(3);
  });

  test("move 1 has correct SANs and clocks", () => {
    const moves = parseMovesWithClocks(SAMPLE_PGN);
    expect(moves[0].moveNumber).toBe(1);
    expect(moves[0].white.san).toBe("e4");
    expect(moves[0].white.clk).toBe(895); // 0:14:55
    expect(moves[0].black.san).toBe("e5");
    expect(moves[0].black.clk).toBe(898); // 0:14:58
  });

  test("move 2 has correct SANs and clocks", () => {
    const moves = parseMovesWithClocks(SAMPLE_PGN);
    expect(moves[1].white.san).toBe("Nf3");
    expect(moves[1].white.clk).toBe(888); // 0:14:48
    expect(moves[1].black.san).toBe("Nc6");
    expect(moves[1].black.clk).toBe(893); // 0:14:53
  });

  test("move 3 has correct SANs and clocks", () => {
    const moves = parseMovesWithClocks(SAMPLE_PGN);
    expect(moves[2].white.san).toBe("Bb5");
    expect(moves[2].white.clk).toBe(880); // 0:14:40
    expect(moves[2].black.san).toBe("a6");
    expect(moves[2].black.clk).toBe(887); // 0:14:47
  });
});

// ---------------------------------------------------------------------------
// computeDurations
// ---------------------------------------------------------------------------
describe("computeDurations", () => {
  // Hand-computed expected durations for SAMPLE_PGN, 900+10:
  //
  //  White move 1 (e4): prevClock.w=900, clkAfter=895, inc=10 -> 900+10-895 = 15s
  //  Black move 1 (e5): prevClock.b=900, clkAfter=898, inc=10 -> 900+10-898 = 12s
  //  White move 2 (Nf3): prevClock.w=895, clkAfter=888, inc=10 -> 895+10-888 = 17s
  //  Black move 2 (Nc6): prevClock.b=898, clkAfter=893, inc=10 -> 898+10-893 = 15s
  //  White move 3 (Bb5): prevClock.w=888, clkAfter=880, inc=10 -> 888+10-880 = 18s
  //  Black move 3 (a6):  prevClock.b=893, clkAfter=887, inc=10 -> 893+10-887 = 16s

  let flat;
  beforeAll(() => {
    const parsedMoves = parseMovesWithClocks(SAMPLE_PGN);
    flat = computeDurations(parsedMoves, 900, 10);
  });

  test("returns 6 plies for 3 full moves", () => {
    expect(flat).toHaveLength(6);
  });

  test("colors alternate w/b", () => {
    expect(flat[0].color).toBe("w");
    expect(flat[1].color).toBe("b");
    expect(flat[2].color).toBe("w");
    expect(flat[3].color).toBe("b");
    expect(flat[4].color).toBe("w");
    expect(flat[5].color).toBe("b");
  });

  test("white durations are correct with increment", () => {
    expect(flat[0].duration).toBe(15); // e4
    expect(flat[2].duration).toBe(17); // Nf3
    expect(flat[4].duration).toBe(18); // Bb5
  });

  test("black durations are correct with increment", () => {
    expect(flat[1].duration).toBe(12); // e5
    expect(flat[3].duration).toBe(15); // Nc6
    expect(flat[5].duration).toBe(16); // a6
  });

  test("all durations are non-negative", () => {
    flat.forEach((mv) => {
      expect(mv.duration).toBeGreaterThanOrEqual(0);
    });
  });

  test("without increment durations are different (larger)", () => {
    const parsedMoves = parseMovesWithClocks(SAMPLE_PGN);
    const flatNoInc = computeDurations(parsedMoves, 900, 0);
    // Without increment, white move 1: 900-895=5 (not 15)
    expect(flatNoInc[0].duration).toBe(5);
  });

  test("daily games use scaled per-move durations instead of countdown deltas", () => {
    const dailyPgn = `[Event "Let's Play!"]
[White "BrunoAFM"]
[Black "kr_cz"]
[TimeControl "1/259200"]

1. e4 {[%clk 0:05:22.7]} 1... e5 {[%clk 1:01:57.5]} 2. d3 {[%clk 0:47:56.2]} 2... Nf6 {[%clk 0:19:35.1]} *
`;

    const parsedMoves = parseMovesWithClocks(dailyPgn);
    const { initial, increment } = parseTimeControl("1/259200");
    const flat = computeDurations(parsedMoves, initial, increment, { isDaily: true });

    expect(flat[0].duration).toBeCloseTo(3227); // 0:05:22.7 -> 322.7s -> 3227s
    expect(flat[1].duration).toBeCloseTo(37175); // 1:01:57.5 -> 3717.5s -> 37175s
    expect(flat[2].duration).toBeCloseTo(28762); // 0:47:56.2 -> 2876.2s -> 28762s
    expect(flat[3].duration).toBeCloseTo(11751); // 0:19:35.1 -> 1175.1s -> 11751s

    expect(fmtSeconds(flat[0].duration)).toBe("53:47");
    expect(fmtSeconds(flat[1].duration)).toBe("10:19:35");
  });
});

// ---------------------------------------------------------------------------
// Regression: rapid 900+10 game — no all-zero / ever-growing durations
// This models the kr_cz vs madden599 bug: increment was discarded, causing
// one color to have all-zero durations while the other grew to 5+ minutes.
// ---------------------------------------------------------------------------
describe("Regression: 900+10 rapid game with increment", () => {
  // Construct a short PGN modelling the reported game's clock structure.
  // Clocks decrement by ~30s per move each, increment restores +10.
  const RAPID_PGN = `[Event "Rapid Game"]
[White "kr_cz"]
[Black "madden599"]
[TimeControl "900+10"]

1. e4 {[%clk 0:14:40]} e5 {[%clk 0:14:38]} 2. d4 {[%clk 0:14:15]} exd4 {[%clk 0:14:12]} 3. Nf3 {[%clk 0:13:55]} d5 {[%clk 0:13:50]} 4. exd5 {[%clk 0:13:30]} Qxd5 {[%clk 0:13:25]} 1/2-1/2
`;

  test("all durations are non-negative", () => {
    const { initial, increment } = parseTimeControl("900+10");
    const parsedMoves = parseMovesWithClocks(RAPID_PGN);
    const flat = computeDurations(parsedMoves, initial, increment);
    flat.forEach((mv) => {
      expect(mv.duration).toBeGreaterThanOrEqual(0);
    });
  });

  test("no color has all-zero durations while the other has large values", () => {
    const { initial, increment } = parseTimeControl("900+10");
    const parsedMoves = parseMovesWithClocks(RAPID_PGN);
    const flat = computeDurations(parsedMoves, initial, increment);
    const whiteMoves = flat.filter((m) => m.color === "w" && m.duration != null);
    const blackMoves = flat.filter((m) => m.color === "b" && m.duration != null);

    const whiteAllZero = whiteMoves.every((m) => m.duration === 0);
    const blackAllZero = blackMoves.every((m) => m.duration === 0);
    expect(whiteAllZero).toBe(false);
    expect(blackAllZero).toBe(false);

    // No single duration should exceed the initial time (pathological growing)
    flat.forEach((mv) => {
      if (mv.duration != null) {
        expect(mv.duration).toBeLessThanOrEqual(initial);
      }
    });
  });

  test("durations are reasonable (within expected range)", () => {
    const { initial, increment } = parseTimeControl("900+10");
    const parsedMoves = parseMovesWithClocks(RAPID_PGN);
    const flat = computeDurations(parsedMoves, initial, increment);
    // Each move should take between 0 and 120 seconds in this test fixture
    flat.forEach((mv) => {
      if (mv.duration != null) {
        expect(mv.duration).toBeLessThan(120);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // durationToBarPercent
  // ---------------------------------------------------------------------------
  describe("durationToBarPercent", () => {
    test("returns fallback percent for null/invalid durations", () => {
      expect(durationToBarPercent(null, 100)).toBe(15);
      expect(durationToBarPercent(NaN, 100)).toBe(15);
      expect(durationToBarPercent(5, 0)).toBe(15);
      expect(durationToBarPercent(5, NaN)).toBe(15);
      expect(durationToBarPercent(5, -10)).toBe(15);
    });

    test("is monotonic with duration", () => {
      const max = 600;
      const w1 = durationToBarPercent(5, max);
      const w2 = durationToBarPercent(30, max);
      const w3 = durationToBarPercent(120, max);
      const w4 = durationToBarPercent(600, max);
      expect(w1).toBeLessThanOrEqual(w2);
      expect(w2).toBeLessThanOrEqual(w3);
      expect(w3).toBeLessThanOrEqual(w4);
    });

    test("respects configured min and max percent bounds", () => {
      const minPercent = 8;
      const maxPercent = 100;
      expect(durationToBarPercent(0, 300, { minPercent, maxPercent })).toBe(minPercent);
      expect(durationToBarPercent(300, 300, { minPercent, maxPercent })).toBe(maxPercent);
      expect(durationToBarPercent(600, 300, { minPercent, maxPercent })).toBe(maxPercent);
    });
  });
});

// ---------------------------------------------------------------------------
// getCapturedPieces
// ---------------------------------------------------------------------------

// Helper: build the 8x8 board array that getCapturedPieces expects.
// pieces is an array of { type, color } objects; the rest of the squares are null.
// We just need the flat piece list — position on the board doesn't matter for counting.
function makeBoard(pieces) {
  // Fill a flat 64-slot array with nulls, then place pieces.
  const flat = Array(64).fill(null);
  pieces.forEach((p, i) => { flat[i] = p; });
  // Reshape into 8 rows of 8
  const board = [];
  for (let r = 0; r < 8; r++) {
    board.push(flat.slice(r * 8, r * 8 + 8));
  }
  return board;
}

// Build the starting position pieces array (standard chess starting set).
function startingPieces() {
  const pieces = [];
  const add = (color, type, count) => {
    for (let i = 0; i < count; i++) pieces.push({ color, type });
  };
  for (const color of ["w", "b"]) {
    add(color, "p", 8);
    add(color, "n", 2);
    add(color, "b", 2);
    add(color, "r", 2);
    add(color, "q", 1);
    add(color, "k", 1);
  }
  return pieces;
}

describe("getCapturedPieces", () => {
  test("starting position: no pieces captured, delta 0", () => {
    const board = makeBoard(startingPieces());
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByWhite).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
    expect(capturedByBlack).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
    expect(delta).toBe(0);
  });

  test("white takes one black pawn: capturedByWhite.p = 1, delta = +1", () => {
    const all = startingPieces();
    const firstBlackPawn = all.findIndex((x) => x.color === "b" && x.type === "p");
    const pieces = all.filter((_, i) => i !== firstBlackPawn);
    const board = makeBoard(pieces);
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByWhite.p).toBe(1);
    expect(capturedByBlack.p).toBe(0);
    expect(delta).toBe(1);
  });

  test("each side takes one knight: delta 0, capturedByWhite.n = 1, capturedByBlack.n = 1", () => {
    const pieces = startingPieces()
      .filter((p, i, arr) => {
        // Remove one black knight and one white knight
        const firstBlackN = arr.findIndex((x) => x.color === "b" && x.type === "n");
        const firstWhiteN = arr.findIndex((x) => x.color === "w" && x.type === "n");
        return i !== firstBlackN && i !== firstWhiteN;
      });
    const board = makeBoard(pieces);
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByWhite.n).toBe(1);
    expect(capturedByBlack.n).toBe(1);
    expect(delta).toBe(0);
  });

  test("pawn promotion: white promotes one pawn to queen — does not inflate captures", () => {
    // White has 7 pawns + 2 queens (one original + one promoted), all other pieces intact.
    // Black has all pieces intact.
    // Expected: capturedByBlack.p = 0 (the pawn promoted, wasn't captured by black),
    //           capturedByBlack.q = 0 (white has an extra queen but it's not a black capture),
    //           capturedByWhite = all zeros (black lost nothing),
    //           delta = +8 (promotion increases on-board material by 8 points).
    const pieces = startingPieces()
      .filter((p, i, arr) => {
        // Remove one white pawn
        const firstWhiteP = arr.findIndex((x) => x.color === "w" && x.type === "p");
        return i !== firstWhiteP;
      });
    // Add an extra white queen (the promoted pawn)
    pieces.push({ color: "w", type: "q" });
    const board = makeBoard(pieces);
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByBlack.p).toBe(0);
    expect(capturedByBlack.q).toBe(0);
    expect(capturedByWhite).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
    // White traded a pawn (1pt) for a queen (9pt): net +8.
    expect(delta).toBe(8);
  });

  test("pawn promotion after capturing a piece: white promotes pawn (takes black rook), black queen captured", () => {
    // Scenario: white has 7 pawns + 2 queens (one promoted), lost nothing.
    //           black is missing one rook (captured by white) and one queen (captured by white).
    // capturedByWhite.r = 1, capturedByWhite.q = 1, capturedByBlack = all zeros, delta = 14.
    const pieces = startingPieces()
      .filter((p, i, arr) => {
        const firstWhiteP = arr.findIndex((x) => x.color === "w" && x.type === "p");
        const firstBlackR = arr.findIndex((x) => x.color === "b" && x.type === "r");
        const firstBlackQ = arr.findIndex((x) => x.color === "b" && x.type === "q");
        return i !== firstWhiteP && i !== firstBlackR && i !== firstBlackQ;
      });
    pieces.push({ color: "w", type: "q" }); // promoted pawn
    const board = makeBoard(pieces);
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByBlack.p).toBe(0);
    expect(capturedByWhite.r).toBe(1);
    expect(capturedByWhite.q).toBe(1);
    // White: 7p+2q+2n+2b+2r=47, Black: 8p+0q+2n+2b+1r=25, delta=+22.
    expect(delta).toBe(22);
  });

  test("multiple promotions: white promotes 2 pawns to queens", () => {
    // White has 6 pawns + 3 queens. Black has all pieces.
    const pieces = startingPieces().filter((p, i, arr) => {
      const whitePs = arr.reduce((acc, x, idx) => {
        if (x.color === "w" && x.type === "p") acc.push(idx);
        return acc;
      }, []);
      return i !== whitePs[0] && i !== whitePs[1];
    });
    pieces.push({ color: "w", type: "q" });
    pieces.push({ color: "w", type: "q" });
    const board = makeBoard(pieces);
    const { capturedByBlack, delta } = getCapturedPieces(board);
    expect(capturedByBlack.p).toBe(0);
    // White: 6p+3q+2n+2b+2r=55, Black: 8p+1q+2n+2b+2r=39, delta=+16.
    expect(delta).toBe(16);
  });

  test("accepts a chess.js-style instance with .board() method", () => {
    const chessLike = { board: () => makeBoard(startingPieces()) };
    const { delta } = getCapturedPieces(chessLike);
    expect(delta).toBe(0);
  });

  test("hidden promotion edge case: pawn promotes to queen then promoted queen captured", () => {
    // Net board state: 7 pawns + 1 queen for white (same as if pawn was just captured).
    // Without move history, the board snapshot cannot distinguish "pawn captured" from
    // "pawn promoted, then promoted piece was captured". We assert the known behaviour:
    // the missing pawn shows up as capturedByBlack.p = 1.
    const all = startingPieces();
    const firstWhiteP = all.findIndex((x) => x.color === "w" && x.type === "p");
    const pieces = all.filter((_, i) => i !== firstWhiteP); // 7 white pawns, 1 queen (original)
    const board = makeBoard(pieces);
    const { capturedByBlack } = getCapturedPieces(board);
    // Known limitation matches chess.com / Lichess behaviour for this board snapshot.
    expect(capturedByBlack.p).toBe(1);
    expect(capturedByBlack.q).toBe(0);
  });
});

describe("loadRecentGamesFromArchives", () => {
  test("loads only latest archive when it already has enough games", async () => {
    const archiveUrls = [
      "u1",
      "u2",
      "u3",
      "u4",
      "u5",
    ];
    const responses = {
      u5: { games: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }] },
    };
    const fetchMock = jest.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => responses[url] || { games: [] },
    }));

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 6,
      maxArchives: 4,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("u5");
    expect(archivesLoaded).toBe(1);
    expect(games).toHaveLength(6);
  });

  test("falls back to previous months until minimum games is reached", async () => {
    const archiveUrls = ["oldest", "mid1", "mid2", "latest"];
    const responses = {
      latest: { games: [{ id: 1 }, { id: 2 }] },
      mid2: { games: [{ id: 3 }, { id: 4 }, { id: 5 }] },
      mid1: { games: [{ id: 6 }] },
    };
    const fetchMock = jest.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => responses[url] || { games: [] },
    }));

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 6,
      maxArchives: 4,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["latest", "mid2", "mid1"]);
    expect(archivesLoaded).toBe(3);
    expect(games).toHaveLength(6);
    expect(games.map((g) => g.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("does not load more than maxArchives", async () => {
    const archiveUrls = ["m1", "m2", "m3", "m4", "m5", "m6"];
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ games: [{ id: "g" }] }),
    }));

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 20,
      maxArchives: 4,
    });

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["m6", "m5", "m4", "m3"]);
    expect(archivesLoaded).toBe(4);
    expect(games).toHaveLength(4);
  });

  test("handles 404/error on new month gracefully and loads previous archives", async () => {
    const archiveUrls = [
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ];
    const fetchMock = jest.fn(async (url) => {
      if (url.endsWith("2026/09")) {
        return {
          ok: false,
          status: 404,
          statusText: "Not Found",
          json: async () => ({ message: "Archive not found" }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          games: [{ id: "august_1" }, { id: "august_2" }, { id: "august_3" }, { id: "august_4" }, { id: "august_5" }, { id: "august_6" }],
        }),
      };
    });

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 6,
      maxArchives: 4,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.chess.com/pub/player/kr_cz/games/2026/09");
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.chess.com/pub/player/kr_cz/games/2026/08");
    expect(archivesLoaded).toBe(2);
    expect(games).toHaveLength(6);
    expect(games[0].id).toBe("august_1");
  });

  test("handles empty games list in new month and falls back to previous archives", async () => {
    const archiveUrls = [
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ];
    const fetchMock = jest.fn(async (url) => {
      if (url.endsWith("2026/09")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ games: [] }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          games: [{ id: "august_1" }, { id: "august_2" }, { id: "august_3" }, { id: "august_4" }, { id: "august_5" }, { id: "august_6" }],
        }),
      };
    });

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 6,
      maxArchives: 4,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(archivesLoaded).toBe(2);
    expect(games).toHaveLength(6);
  });

  test("handles network exception gracefully and continues to previous archives", async () => {
    const archiveUrls = [
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ];
    const fetchMock = jest.fn(async (url) => {
      if (url.endsWith("2026/09")) {
        throw new Error("Network error");
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          games: [{ id: "august_1" }, { id: "august_2" }, { id: "august_3" }, { id: "august_4" }, { id: "august_5" }, { id: "august_6" }],
        }),
      };
    });

    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetchMock, archiveUrls, {
      minGames: 6,
      maxArchives: 4,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(archivesLoaded).toBe(2);
    expect(games).toHaveLength(6);
  });
});

describe("getCurrentMonthArchiveUrl", () => {
  test("generates expected URL with username and UTC date", () => {
    const date = new Date("2026-09-01T18:34:16.356Z");
    expect(getCurrentMonthArchiveUrl("kr_cz", date)).toBe(
      "https://api.chess.com/pub/player/kr_cz/games/2026/09"
    );
  });

  test("normalizes username by trimming and lowercasing", () => {
    const date = new Date("2026-01-15T00:00:00Z");
    expect(getCurrentMonthArchiveUrl("  KR_CZ  ", date)).toBe(
      "https://api.chess.com/pub/player/kr_cz/games/2026/01"
    );
  });

  test("returns null if username is missing", () => {
    expect(getCurrentMonthArchiveUrl("", new Date())).toBeNull();
    expect(getCurrentMonthArchiveUrl(null, new Date())).toBeNull();
  });
});

describe("ensureCurrentMonthArchive", () => {
  test("appends current month when it is missing from archives", () => {
    const archives = [
      "https://api.chess.com/pub/player/kr_cz/games/2026/07",
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
    ];
    const date = new Date("2026-09-01T18:34:16.356Z");
    const result = ensureCurrentMonthArchive(archives, "kr_cz", date);

    expect(result).toEqual([
      "https://api.chess.com/pub/player/kr_cz/games/2026/07",
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ]);
  });

  test("does not add duplicate when current month is already in archives", () => {
    const archives = [
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ];
    const date = new Date("2026-09-01T18:34:16.356Z");
    const result = ensureCurrentMonthArchive(archives, "kr_cz", date);

    expect(result).toEqual([
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ]);
  });

  test("works when archives array is empty", () => {
    const date = new Date("2026-09-01T00:00:00Z");
    const result = ensureCurrentMonthArchive([], "kr_cz", date);
    expect(result).toEqual(["https://api.chess.com/pub/player/kr_cz/games/2026/09"]);
  });

  test("infers base URL from existing archive when username is not supplied", () => {
    const archives = ["https://api.chess.com/pub/player/kr_cz/games/2026/08"];
    const date = new Date("2026-09-01T00:00:00Z");
    const result = ensureCurrentMonthArchive(archives, "", date);
    expect(result).toEqual([
      "https://api.chess.com/pub/player/kr_cz/games/2026/08",
      "https://api.chess.com/pub/player/kr_cz/games/2026/09",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Extended PGN parsing, UTC timestamps, deep-linking, caching, and stats tests
// ---------------------------------------------------------------------------
const {
  parsePgnTimestamp,
  getGameStartTime,
  getGameEndTime,
  getGameId,
  matchesGameId,
  buildGameReviewUrl,
  computeGameTimeStats,
  createCachedArchiveFetch,
  isImmutablePastArchiveUrl,
  formatChessApiError,
  positionTooltip,
} = require("./utils.js");

describe("parseMovesWithClocks edge cases", () => {
  test("extracts %clk from multi-tag and whitespace-padded comments", () => {
    const pgn = `[Event "Live Chess"]

1. e4 { [%clk 0:04:58] } 1... e5 {[%eval +0.15] [%clk 0:04:55]} 2. Nf3 {[%clk 0:04:50] [%emt 0:00:08]} 1-0`;
    const moves = parseMovesWithClocks(pgn);
    expect(moves).toHaveLength(2);
    expect(moves[0].white).toEqual({ san: "e4", clk: 298 });
    expect(moves[0].black).toEqual({ san: "e5", clk: 295 });
    expect(moves[1].white).toEqual({ san: "Nf3", clk: 290 });
  });

  test("ignores NAGs, nested variations, line comments, and supports attached move numbers", () => {
    const pgn = `1.e4 $1 (1. d4 d5 (1... Nf6 2. c4)) 1...e5 !? ; comment until newline
2.Nf3 $14 Nc6 *`;
    const moves = parseMovesWithClocks(pgn);
    expect(moves).toHaveLength(2);
    expect(moves[0].white.san).toBe("e4");
    expect(moves[0].black.san).toBe("e5");
    expect(moves[1].white.san).toBe("Nf3");
    expect(moves[1].black.san).toBe("Nc6");
  });
});

describe("PGN UTC timestamps & game IDs", () => {
  test("parses PGN Date + StartTime strictly as UTC", () => {
    const pgn = '[Date "2026.05.10"]\n[StartTime "14:30:00"]\n[EndDate "2026.05.11"]\n[EndTime "08:00:00"]';
    expect(parsePgnTimestamp(pgn, "Date", "StartTime")).toBe(Date.UTC(2026, 4, 10, 14, 30, 0) / 1000);
    expect(getGameStartTime({ pgn })).toBe(Date.UTC(2026, 4, 10, 14, 30, 0) / 1000);
    expect(getGameEndTime({ pgn })).toBe(Date.UTC(2026, 4, 11, 8, 0, 0) / 1000);
  });

  test("falls back to end_time - fallbackDurationSec when start tags are missing", () => {
    expect(getGameStartTime({ end_time: 200000 }, 86400)).toBe(113600);
    expect(getGameStartTime({ end_time: 200000 })).toBeNull();
  });

  test("extracts and matches game IDs for deep-linking", () => {
    const game = {
      pgn: '[Link "https://www.chess.com/game/daily/987654321"]',
      url: "https://www.chess.com/game/daily/987654321",
    };
    expect(getGameId(game)).toBe("daily/987654321");
    expect(matchesGameId(game, "daily/987654321")).toBe(true);
    expect(matchesGameId(game, "987654321")).toBe(true);
    expect(matchesGameId(game, "111111")).toBe(false);
    expect(buildGameReviewUrl(game, "kr_cz")).toBe("index.html?user=kr_cz&game=daily%2F987654321");
  });
});

describe("computeGameTimeStats", () => {
  test("computes total, average, longest move, and time trouble counts", () => {
    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", duration: 4, clkAfter: 176 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", duration: 10, clkAfter: 170 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", duration: 150, clkAfter: 26 },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", duration: 20, clkAfter: 150 },
    ];
    const stats = computeGameTimeStats(flatMoves, { troubleThresholdSec: 30, isDaily: false });
    expect(stats.w.totalTime).toBe(154);
    expect(stats.w.avgTime).toBe(77);
    expect(stats.w.longestMove.san).toBe("Nf3");
    expect(stats.w.timeTroubleMoves).toBe(1);
    expect(stats.b.totalTime).toBe(30);
    expect(stats.b.timeTroubleMoves).toBe(0);
  });
});

describe("synthetic current-month 404 & past-archive caching", () => {
  test("drops synthetic current-month 404 without wasting maxArchives slots", async () => {
    const archives = [
      "https://api.chess.com/pub/player/u/games/2026/07",
      "https://api.chess.com/pub/player/u/games/2026/08",
      "https://api.chess.com/pub/player/u/games/2026/09",
    ];
    const fetchMock = jest.fn(async (url) => {
      if (url.endsWith("2026/09")) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ games: [{ url }] }) };
    });

    const res = await loadRecentGamesFromArchives(fetchMock, archives, {
      minGames: 0,
      minArchives: 2,
      maxArchives: 2,
      hasSyntheticCurrentMonth: true,
    });

    expect(res.droppedLatestArchive).toBe(true);
    expect(res.archivesLoaded).toBe(2);
    expect(res.games).toHaveLength(2);
  });

  test("caches immutable past archives in storage and refreshes current month", async () => {
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    };
    const now = () => new Date("2026-09-15T00:00:00Z");
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/a/games/2026/08", now())).toBe(true);
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/a/games/2026/09", now())).toBe(false);

    const baseFetch = jest.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => ({ games: [{ id: url }] }),
    }));
    const cachedFetch = createCachedArchiveFetch(baseFetch, { storage: mockStorage, now });

    await cachedFetch("https://api.chess.com/pub/player/cached_user/games/2026/08");
    await cachedFetch("https://api.chess.com/pub/player/cached_user/games/2026/08");
    expect(baseFetch).toHaveBeenCalledTimes(1);

    await cachedFetch("https://api.chess.com/pub/player/cached_user/games/2026/09");
    await cachedFetch("https://api.chess.com/pub/player/cached_user/games/2026/09");
    expect(baseFetch).toHaveBeenCalledTimes(3);
  });

  test("formats user-friendly 404 and 429 Chess.com errors", () => {
    expect(formatChessApiError(404, "nobody")).toContain('"nobody" was not found');
    expect(formatChessApiError(429, "kr_cz")).toContain("rate limit");
  });
});

describe("positionTooltip & custom FEN captured pieces", () => {
  test("clamps tooltip coordinates inside viewport bounds", () => {
    const origW = global.window;
    global.window = { innerWidth: 300, innerHeight: 200 };
    const tip = {
      style: {},
      getBoundingClientRect: () => ({ width: 120, height: 80 }),
    };
    positionTooltip(tip, 250, 170, 12, 12);
    expect(parseInt(tip.style.left, 10)).toBeLessThanOrEqual(300 - 120 - 8);
    expect(parseInt(tip.style.top, 10)).toBeLessThanOrEqual(200 - 80 - 8);
    global.window = origW;
  });

  test("supports custom starting board in getCapturedPieces without false deficits", () => {
    const customStart = makeBoard([
      { color: "w", type: "k" },
      { color: "w", type: "r" },
      { color: "b", type: "k" },
      { color: "b", type: "r" },
    ]);
    const afterCapture = makeBoard([
      { color: "w", type: "k" },
      { color: "w", type: "r" },
      { color: "b", type: "k" },
    ]);
    const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(afterCapture, customStart);
    expect(capturedByWhite).toEqual({ p: 0, n: 0, b: 0, r: 1, q: 0 });
    expect(capturedByBlack).toEqual({ p: 0, n: 0, b: 0, r: 0, q: 0 });
    expect(delta).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Security, parser, cache isolation, 429 handling & clamping regressions
// ---------------------------------------------------------------------------
const {
  getPgnTag,
  getGameUrl,
  getGameTypeLabel,
  getUsernameFromUrl,
} = require("./utils.js");

describe("URL sanitization, PGN header isolation, and prototype safety", () => {
  test("getGameUrl blocks javascript:, data:, and non-chess.com URLs", () => {
    expect(getGameUrl({ pgn: '[Link "javascript:alert(1)"]' })).toBeNull();
    expect(getGameUrl({ url: "data:text/html,<script>alert(1)</script>" })).toBeNull();
    expect(getGameUrl({ url: "https://evil.example/game/live/1" })).toBeNull();
    expect(getGameUrl({ pgn: '[Link "https://www.chess.com/game/live/42"]' })).toBe(
      "https://www.chess.com/game/live/42"
    );
  });

  test("getPgnTag ignores fake tags embedded inside movetext comments", () => {
    const pgn = '[Event "Live Chess"]\n\n1. e4 {[Link "https://www.chess.com/game/live/999"]} 1-0';
    expect(getPgnTag(pgn, "Event")).toBe("Live Chess");
    expect(getPgnTag(pgn, "Link")).toBeNull();
  });

  test("prototype keys like constructor/toString do not leak into labels or methods", () => {
    expect(getGameTypeLabel({ time_class: "constructor", time_control: "300" })).toBe("♟️ 5+0");
    expect(getGameResultMethod("win", "toString", "win")).toBeNull();
  });

  test("getUsernameFromUrl trims whitespace and buildGameReviewUrl returns null without ID", () => {
    expect(getUsernameFromUrl("?user=%20kr_cz%20")).toBe("kr_cz");
    expect(buildGameReviewUrl({ pgn: "" }, "kr_cz")).toBeNull();
  });
});

describe("PGN parser variation spacing, attached NAGs, clock gaps, and timestamps", () => {
  test("preserves token boundary around variations without surrounding spaces and splits attached NAGs", () => {
    const moves = parseMovesWithClocks("1. e4$1(1. d4 d5)e5$2 2. Nf3! Nc6 *");
    expect(moves).toHaveLength(2);
    expect(moves[0].white.san).toBe("e4");
    expect(moves[0].black.san).toBe("e5");
    expect(moves[1].white.san).toBe("Nf3!");
    expect(moves[1].black.san).toBe("Nc6");
  });

  test("resets side clock on missing %clk so multi-move gaps do not skew stats", () => {
    const pgn = `[TimeControl "600"]

1. e4 {[%clk 0:09:50]} e5 {[%clk 0:09:55]} 2. Nf3 Nc6 {[%clk 0:09:40]} 3. Bb5 {[%clk 0:08:00]} a6 {[%clk 0:09:30]} *`;
    const parsed = parseMovesWithClocks(pgn);
    const flat = computeDurations(parsed, 600, 0);
    // White move 2 has no clk -> duration null; white move 3 cannot compute single-move duration -> also null
    expect(flat[0].duration).toBe(10);
    expect(flat[2].duration).toBeNull();
    expect(flat[4].duration).toBeNull();
    // Black has continuous clocks: 5s, 15s, 10s
    expect(flat[1].duration).toBe(5);
    expect(flat[3].duration).toBe(15);
    expect(flat[5].duration).toBe(10);

    const stats = computeGameTimeStats(flat, { isDaily: false });
    expect(stats.w.isIncomplete).toBe(true);
    expect(stats.w.timedMoveCount).toBe(1);
    expect(stats.w.moveCount).toBe(3);
    expect(stats.b.isIncomplete).toBe(false);
  });

  test("parseClockToSeconds rejects negative, blank, and >4 segment inputs", () => {
    expect(parseClockToSeconds("-0:05:00")).toBeNull();
    expect(parseClockToSeconds(" :05:00")).toBeNull();
    expect(parseClockToSeconds("1:02:03:04:05")).toBeNull();
  });

  test("parsePgnTimestamp rejects invalid calendar rollover dates and parseTimeControl keeps fractional increments", () => {
    expect(parsePgnTimestamp('[Date "2026.02.31"]\n[StartTime "12:00:00"]', "Date", "StartTime")).toBeNull();
    expect(parseTimeControl("180+0.5")).toEqual({ initial: 180, increment: 0.5 });
  });
});

describe("archive cache isolation, validation, grace window, and 429/status=0 handling", () => {
  test("isolates cache instances, clones returned arrays, ignores corrupt payloads, and enforces month bounds + 24h grace", async () => {
    const now = () => new Date("2026-09-01T12:00:00Z"); // within 24h of Aug end
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/u/games/2026/08", now())).toBe(false);
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/u/games/2026/07", now())).toBe(true);
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/u/games/2026/00", now())).toBe(false);
    expect(isImmutablePastArchiveUrl("https://api.chess.com/pub/player/u/games/2026/13", now())).toBe(false);

    const fetch1 = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ games: [{ id: "g1" }] }),
    }));
    const fetch2 = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ unexpected: true }),
    }));

    const cached1 = createCachedArchiveFetch(fetch1, { storage: null, now });
    const cached2 = createCachedArchiveFetch(fetch2, { storage: null, now });
    const url = "https://api.chess.com/pub/player/iso/games/2026/07";

    const data1 = await (await cached1(url)).json();
    data1.games.push({ id: "mutated" });
    const data1Again = await (await cached1(url)).json();
    expect(data1Again.games).toEqual([{ id: "g1" }]);
    expect(fetch1).toHaveBeenCalledTimes(1);

    // Second instance must not collide with instance 1, and invalid payload must not be cached
    await (await cached2(url)).json();
    await (await cached2(url)).json();
    expect(fetch2).toHaveBeenCalledTimes(2);
  });

  test("loadRecentGamesFromArchives stops on 429 and does not drop synthetic month on status 0", async () => {
    const archives = [
      "https://api.chess.com/pub/player/u/games/2026/08",
      "https://api.chess.com/pub/player/u/games/2026/09",
    ];
    const rateLimitFetch = jest.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    const rlRes = await loadRecentGamesFromArchives(rateLimitFetch, archives, {
      minGames: 6,
      maxArchives: 2,
      hasSyntheticCurrentMonth: true,
    });
    expect(rlRes.rateLimited).toBe(true);
    expect(rlRes.droppedLatestArchive).toBe(false);
    expect(rateLimitFetch).toHaveBeenCalledTimes(1);

    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const netErrFetch = jest.fn(async (u) => {
      if (u.endsWith("2026/09")) throw new Error("offline");
      return { ok: true, status: 200, json: async () => ({ games: [{ id: 1 }] }) };
    });
    const netRes = await loadRecentGamesFromArchives(netErrFetch, archives, {
      minGames: 6,
      maxArchives: 2,
      hasSyntheticCurrentMonth: true,
    });
    warnSpy.mockRestore();
    expect(netRes.droppedLatestArchive).toBe(false);
    expect(netRes.failedArchives).toHaveLength(1);
  });

  test("positionTooltip strictly clamps off-screen anchor coordinates inside viewport", () => {
    const origW = global.window;
    global.window = { innerWidth: 1000, innerHeight: 700 };
    const tip = {
      style: {},
      getBoundingClientRect: () => ({ width: 260, height: 120 }),
    };
    positionTooltip(tip, 1400, 900, 14, 14);
    expect(parseInt(tip.style.left, 10)).toBeLessThanOrEqual(1000 - 260 - 8);
    expect(parseInt(tip.style.top, 10)).toBeLessThanOrEqual(700 - 120 - 8);
    global.window = origW;
  });
});

describe("ongoing daily game helpers", () => {
  const {
    getGamePlayerName,
    isOngoingGame,
    normalizeOngoingDailyGame,
    loadOngoingDailyGames,
    mergeGamesWithOngoing,
  } = require("./utils.js");

  test("getGamePlayerName extracts username from Chess.com profile API URLs", () => {
    expect(getGamePlayerName("https://api.chess.com/pub/player/AntrolaChess")).toBe("AntrolaChess");
    expect(getGamePlayerName("https://api.chess.com/pub/player/erik/")).toBe("erik");
    expect(getGamePlayerName({ username: "Alice" })).toBe("Alice");
    expect(getGamePlayerName("PlainUser")).toBe("PlainUser");
  });

  test("isOngoingGame identifies ongoing daily games without misclassifying finished or undated fixtures", () => {
    expect(isOngoingGame({ is_ongoing: true })).toBe(true);
    expect(isOngoingGame({ start_time: 1000, last_activity: 2000, turn: "white" })).toBe(true);
    expect(isOngoingGame({ start_time: 1000, move_by: 5000 })).toBe(true);
    expect(isOngoingGame({ pgn: '[Result "*"]\n\n1. e4 *' })).toBe(false);
    expect(isOngoingGame({ turn: "white" })).toBe(false);
    expect(isOngoingGame({ start_time: 1000, end_time: 2000, last_activity: 2000 })).toBe(false);
    expect(isOngoingGame({ start_time: 1000, time_class: "daily", pgn: "moves" })).toBe(false);
  });

  test("normalizeOngoingDailyGame converts profile URL player strings using PGN tags and URL fallbacks", () => {
    const raw = {
      url: "https://www.chess.com/game/daily/1096983848",
      white: "https://api.chess.com/pub/player/adityasixteen",
      black: "https://api.chess.com/pub/player/erik",
      start_time: 1797805716,
      last_activity: 1798066887,
      turn: "white",
      time_control: "1/259200",
      pgn: '[White "AdityaSixteen"]\n[Black "erik"]\n[WhiteElo "1627"]\n[BlackElo "1508"]\n[Result "*"]\n\n1. c4 {[%clk 72:00:00]} *',
    };
    const norm = normalizeOngoingDailyGame(raw);
    expect(norm.is_ongoing).toBe(true);
    expect(norm.time_class).toBe("daily");
    expect(norm.white).toEqual({
      username: "AdityaSixteen",
      rating: 1627,
      result: "",
      "@id": "https://api.chess.com/pub/player/adityasixteen",
    });
    expect(norm.black).toEqual({
      username: "erik",
      rating: 1508,
      result: "",
      "@id": "https://api.chess.com/pub/player/erik",
    });

    // URL fallback when PGN lacks player tags
    const noPgn = normalizeOngoingDailyGame({
      white: "https://api.chess.com/pub/player/alice",
      black: "https://api.chess.com/pub/player/bob",
    });
    expect(noPgn.white.username).toBe("alice");
    expect(noPgn.black.username).toBe("bob");

    // URL fallback when PGN uses the standard '?' unknown placeholder
    const unknownTag = normalizeOngoingDailyGame({
      white: "https://api.chess.com/pub/player/alice",
      black: "https://api.chess.com/pub/player/bob",
      pgn: '[White "?"]\n[Black " ? "]\n[Result "*"]\n\n1. e4 *',
    });
    expect(unknownTag.white.username).toBe("alice");
    expect(unknownTag.black.username).toBe("bob");
  });

  test("getGameId preserves full UUIDs that start with digits instead of truncating", () => {
    const { getGameId } = require("./utils.js");
    expect(
      getGameId({
        url: "https://www.chess.com/game/daily/1096486884",
        pgn: '[Link "https://www.chess.com/game/daily/254dc436-fc7a-11f1-b6c9-58159601000b"]',
      })
    ).toBe("254dc436-fc7a-11f1-b6c9-58159601000b");
    expect(getGameId({ url: "https://www.chess.com/game/daily/1096486884" })).toBe("daily/1096486884");
    expect(getGameId({ url: "https://www.chess.com/game/live/12345?foo=bar" })).toBe("live/12345");
  });

  test("computeDurations decodes ongoing daily remaining-clock annotations independently per move", () => {
    const pgn = `[TimeControl "1/259200"]
[Result "*"]

1. c4 {[%clk 72:00:00]} 1... Nf6 {[%clk 71:59:57]} 2. g3 {[%clk 69:47:44]} 2... g6 3. Bg2 {[%clk 71:50:00]} *`;
    const { initial, increment } = parseTimeControl("1/259200");
    const moves = computeDurations(parseMovesWithClocks(pgn), initial, increment, { isOngoingDaily: true });
    expect(moves.map((m) => m.duration)).toEqual([0, 3, 7936, null, 600]);
  });

  test("computeDurations clamps negative ongoing daily durations and returns null without initialTime", () => {
    const parsed = parseMovesWithClocks("1. e4 {[%clk 73:00:00]} 1... e5 {[%clk 71:00:00]} *");
    expect(computeDurations(parsed, 259200, 0, { isOngoingDaily: true }).map((m) => m.duration)).toEqual([0, 3600]);
    expect(computeDurations(parsed, null, 0, { isOngoingDaily: true }).map((m) => m.duration)).toEqual([null, null]);
  });

  test("loadOngoingDailyGames fetches and normalizes games, and fails non-fatally", async () => {
    const fetchMock = jest.fn(async (u) => {
      expect(u).toBe("https://api.chess.com/pub/player/erik/games");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          games: [
            {
              url: "https://www.chess.com/game/daily/42",
              white: "https://api.chess.com/pub/player/erik",
              black: "https://api.chess.com/pub/player/opp",
              start_time: 1000,
              last_activity: 2000,
            },
          ],
        }),
      };
    });
    const okRes = await loadOngoingDailyGames(fetchMock, "Erik");
    expect(okRes.ok).toBe(true);
    expect(okRes.games).toHaveLength(1);
    expect(okRes.games[0].is_ongoing).toBe(true);
    expect(okRes.games[0].white.username).toBe("erik");

    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const errRes = await loadOngoingDailyGames(async () => {
      throw new Error("offline");
    }, "Erik");
    warnSpy.mockRestore();
    expect(errRes).toEqual({ games: [], ok: false, status: 0, rateLimited: false });
  });

  test("mergeGamesWithOngoing prefers archived copy when a game appears in both lists", () => {
    const archived = [
      { url: "https://www.chess.com/game/daily/100", end_time: 5000, white: { username: "a", result: "win" } },
    ];
    const ongoing = [
      { url: "https://www.chess.com/game/daily/100", is_ongoing: true, last_activity: 4999 },
      { url: "https://www.chess.com/game/daily/200", is_ongoing: true, last_activity: 6000 },
    ];
    const merged = mergeGamesWithOngoing(archived, ongoing);
    expect(merged).toHaveLength(2);
    expect(merged[0].end_time).toBe(5000);
    expect(merged[1].url).toBe("https://www.chess.com/game/daily/200");
  });

  test("mergeGamesWithOngoing deduplicates archived UUID PGN Link against ongoing numeric URL", () => {
    const archived = [
      {
        url: "https://www.chess.com/game/daily/1087286452",
        uuid: "e7a370b4-f5a2-11f1-bf18-5f27b101000b",
        pgn: '[Link "https://www.chess.com/game/daily/e7a370b4-f5a2-11f1-bf18-5f27b101000b"]',
        end_time: 5000,
      },
      {
        url: "https://www.chess.com/game/daily/1096486884",
        uuid: "254dc436-fc7a-11f1-b6c9-58159601000b",
        pgn: '[Link "https://www.chess.com/game/daily/254dc436-fc7a-11f1-b6c9-58159601000b"]',
        end_time: 5500,
      },
    ];
    const ongoing = [
      {
        url: "https://www.chess.com/game/daily/1087286452",
        pgn: '[Link "https://www.chess.com/game/daily/1087286452"]',
        is_ongoing: true,
        last_activity: 4999,
      },
      {
        url: "https://www.chess.com/game/daily/1096486884",
        pgn: '[Link "https://www.chess.com/game/daily/1096486884"]',
        is_ongoing: true,
        last_activity: 5499,
      },
      {
        url: "https://www.chess.com/game/daily/1096486999",
        pgn: '[Link "https://www.chess.com/game/daily/1096486999"]',
        is_ongoing: true,
        last_activity: 6000,
      },
    ];
    const merged = mergeGamesWithOngoing(archived, ongoing);
    expect(merged).toHaveLength(3);
    expect(merged[0].end_time).toBe(5000);
    expect(merged[1].end_time).toBe(5500);
    expect(merged[2].url).toBe("https://www.chess.com/game/daily/1096486999");
  });
});

describe("getTroubleThresholdSec and buildClockCurveData", () => {
  const { getTroubleThresholdSec, buildClockCurveData } = require("./utils.js");

  test("getTroubleThresholdSec returns 10 for bullet and 30 otherwise", () => {
    expect(getTroubleThresholdSec("bullet")).toBe(10);
    expect(getTroubleThresholdSec({ time_class: "bullet" })).toBe(10);
    expect(getTroubleThresholdSec("blitz")).toBe(30);
    expect(getTroubleThresholdSec("rapid")).toBe(30);
    expect(getTroubleThresholdSec({ time_class: "daily" })).toBe(30);
    expect(getTroubleThresholdSec(null)).toBe(30);
  });

  test("buildClockCurveData returns null for daily games, empty lists, or fewer than 2 finite clocks", () => {
    const sample = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 178, duration: 2 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 176, duration: 4 },
    ];
    expect(buildClockCurveData(sample, 180, { isDaily: true })).toBeNull();
    expect(buildClockCurveData(null, 180)).toBeNull();
    expect(buildClockCurveData([], 180)).toBeNull();
    expect(buildClockCurveData([sample[0]], 180)).toBeNull();
    expect(
      buildClockCurveData(
        [
          { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 178, duration: 2 },
          { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: null, duration: null },
        ],
        180
      )
    ).toBeNull();
  });

  test("buildClockCurveData builds canonical states, userColor perspective, and increment yMax", () => {
    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 184, duration: 1 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 175, duration: 10 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: 188, duration: 1 },
    ];
    const curve = buildClockCurveData(flatMoves, 180, {
      userColor: "b",
      troubleThresholdSec: 30,
    });

    expect(curve).not.toBeNull();
    expect(curve.totalPlies).toBe(3);
    expect(curve.yMax).toBe(188);
    expect(curve.states).toHaveLength(4);
    expect(curve.states[0]).toMatchObject({
      stateIndex: 0,
      moveIndex: -1,
      w: 180,
      b: 180,
      userSec: 180,
      oppSec: 180,
      leadSec: 0,
      colorMoved: null,
    });
    expect(curve.states[1]).toMatchObject({
      stateIndex: 1,
      moveIndex: 0,
      w: 184,
      b: 180,
      userSec: 180,
      oppSec: 184,
      leadSec: -4,
      colorMoved: "w",
      san: "e4",
    });
    expect(curve.states[3]).toMatchObject({
      stateIndex: 3,
      moveIndex: 2,
      w: 188,
      b: 175,
      userSec: 175,
      oppSec: 188,
      leadSec: -13,
      colorMoved: "w",
      san: "Nf3",
    });
    expect(curve.longestUser).toEqual({
      stateIndex: 2,
      moveIndex: 1,
      sec: 175,
      duration: 10,
      san: "e5",
      moveNumber: 1,
      color: "b",
    });
    expect(curve.longestOpp).toEqual({
      stateIndex: 1,
      moveIndex: 0,
      sec: 184,
      duration: 1,
      san: "e4",
      moveNumber: 1,
      color: "w",
    });
  });

  test("buildClockCurveData splits polyline segments on null clocks without bridging gaps", () => {
    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 170, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 175, duration: 5 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: null, duration: null },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", clkAfter: 165, duration: 10 },
      { index: 4, ply: 5, moveNumber: 3, color: "w", san: "Bb5", clkAfter: 150, duration: null },
    ];
    const curve = buildClockCurveData(flatMoves, 180, { userColor: "w" });

    // White clock is null at state 3 (after move 2) and state 4 (still null), then finite at state 5
    expect(curve.userSegments).toHaveLength(2);
    expect(curve.userSegments[0].map((p) => p.stateIndex)).toEqual([0, 1, 2]);
    expect(curve.userSegments[1].map((p) => p.stateIndex)).toEqual([5]);

    // Black clock has no missing annotations -> single contiguous segment 0..5
    expect(curve.oppSegments).toHaveLength(1);
    expect(curve.oppSegments[0].map((p) => p.stateIndex)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  test("buildClockCurveData builds sawtooth-free leadBands with exact crossing interpolation", () => {
    const flatMoves = [
      // Full move 1: White ends at 170, Black ends at 160 -> lead = +10 (ahead)
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 170, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 160, duration: 20 },
      // Full move 2: White ends at 130, Black ends at 150 -> lead = -20 (behind)
      // Crossing between s=2 (lead +10) and s=4 (lead -20): t = 10 / 30 = 1/3 -> sCross = 2 + 2/3, secCross = 170 + (1/3)*(-40) = 156.6667
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: 130, duration: 40 },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", clkAfter: 150, duration: 10 },
      // Odd final white move 3: White ends at 160? (e.g. increment), Black still 150 -> lead = +10 (ahead)
      // Crossing between s=4 (lead -20) and s=5 (lead +10): t = 20 / 30 = 2/3 -> sCross = 4 + 2/3, secCross = 150
      { index: 4, ply: 5, moveNumber: 3, color: "w", san: "Bb5", clkAfter: 160, duration: 1 },
    ];
    const curve = buildClockCurveData(flatMoves, 180, { userColor: "w" });

    expect(curve.leadBands).toHaveLength(3);
    expect(curve.leadBands[0].kind).toBe("ahead");
    expect(curve.leadBands[0].points[0]).toEqual({ stateIndex: 0, userSec: 180, oppSec: 180 });
    expect(curve.leadBands[0].points[1]).toEqual({ stateIndex: 2, userSec: 170, oppSec: 160 });
    const cross1 = curve.leadBands[0].points[2];
    expect(cross1.stateIndex).toBeCloseTo(2 + 2 / 3, 5);
    expect(cross1.userSec).toBeCloseTo(170 - 40 / 3, 5);
    expect(cross1.oppSec).toBeCloseTo(170 - 40 / 3, 5);

    expect(curve.leadBands[1].kind).toBe("behind");
    expect(curve.leadBands[1].points[0].stateIndex).toBeCloseTo(2 + 2 / 3, 5);
    expect(curve.leadBands[1].points[1]).toEqual({ stateIndex: 4, userSec: 130, oppSec: 150 });
    const cross2 = curve.leadBands[1].points[2];
    expect(cross2.stateIndex).toBeCloseTo(4 + 2 / 3, 5);
    expect(cross2.userSec).toBeCloseTo(150, 5);
    expect(cross2.oppSec).toBeCloseTo(150, 5);

    expect(curve.leadBands[2].kind).toBe("ahead");
    expect(curve.leadBands[2].points[0].stateIndex).toBeCloseTo(4 + 2 / 3, 5);
    expect(curve.leadBands[2].points[1]).toEqual({ stateIndex: 5, userSec: 160, oppSec: 150 });
  });

  test("buildClockCurveData enforces showTroubleLine ratio bounds [0.04, 0.35]", () => {
    const moves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 170, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 170, duration: 10 },
    ];
    const shortMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 50, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 50, duration: 10 },
    ];
    // 30 / 180 = 0.1667 -> visible
    expect(buildClockCurveData(moves, 180, { troubleThresholdSec: 30 }).showTroubleLine).toBe(true);
    // 30 / 900 = 0.0333 < 0.04 -> hidden
    expect(buildClockCurveData(moves, 900, { troubleThresholdSec: 30 }).showTroubleLine).toBe(false);
    // 30 / 60 = 0.5 > 0.35 -> hidden
    expect(buildClockCurveData(shortMoves, 60, { troubleThresholdSec: 30 }).showTroubleLine).toBe(false);
    // 10 / 60 = 0.1667 -> visible (bullet)
    expect(buildClockCurveData(shortMoves, 60, { troubleThresholdSec: 10 }).showTroubleLine).toBe(true);
  });

  test("buildClockCurveData handles initialTimeSec === null and all-zero durations", () => {
    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 300, duration: 0 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 295, duration: 0 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: 290, duration: 0 },
    ];
    const curve = buildClockCurveData(flatMoves, null, { userColor: "w" });

    expect(curve).not.toBeNull();
    expect(curve.yMax).toBe(300);
    expect(curve.states[0].userSec).toBeNull();
    expect(curve.states[0].oppSec).toBeNull();
    expect(curve.states[1].userSec).toBe(300);
    expect(curve.states[1].oppSec).toBeNull();
    expect(curve.userSegments[0].map((p) => p.stateIndex)).toEqual([1, 2, 3]);
    expect(curve.oppSegments[0].map((p) => p.stateIndex)).toEqual([2, 3]);
    expect(curve.longestUser).toBeNull();
    expect(curve.longestOpp).toBeNull();
  });

  test("buildClockCurveData splits leadBands across null clock gaps without bridging", () => {
    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 175, duration: 5 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 165, duration: 15 },
      // Gap on move 2: White clock missing
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: null, duration: null },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", clkAfter: 155, duration: 10 },
      // Resume move 3: both clocks present again
      { index: 4, ply: 5, moveNumber: 3, color: "w", san: "Bb5", clkAfter: 160, duration: null },
      { index: 5, ply: 6, moveNumber: 3, color: "b", san: "a6", clkAfter: 145, duration: 10 },
    ];
    const curve = buildClockCurveData(flatMoves, 180, { userColor: "w" });

    // Run 1: states [0, 2]; state 4 has null userSec so run breaks; Run 2 has only state [6] (< 2 points)
    expect(curve.leadBands).toHaveLength(1);
    expect(curve.leadBands[0].points.map((p) => p.stateIndex)).toEqual([0, 2]);
  });

  test("buildClockCurveData handles lead touching zero (+10 -> 0 -> +5) and flat zero (0 -> 0 -> 0)", () => {
    const bounceMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 170, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 160, duration: 20 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: 150, duration: 20 },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", clkAfter: 150, duration: 10 },
      { index: 4, ply: 5, moveNumber: 3, color: "w", san: "Bb5", clkAfter: 145, duration: 5 },
      { index: 5, ply: 6, moveNumber: 3, color: "b", san: "a6", clkAfter: 140, duration: 10 },
    ];
    const bounceCurve = buildClockCurveData(bounceMoves, 180, { userColor: "w" });
    expect(bounceCurve.leadBands).toHaveLength(2);
    expect(bounceCurve.leadBands[0].kind).toBe("ahead");
    expect(bounceCurve.leadBands[0].points.map((p) => p.stateIndex)).toEqual([0, 2, 4]);
    expect(bounceCurve.leadBands[1].kind).toBe("ahead");
    expect(bounceCurve.leadBands[1].points.map((p) => p.stateIndex)).toEqual([4, 6]);

    const flatMoves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 170, duration: 10 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 170, duration: 10 },
      { index: 2, ply: 3, moveNumber: 2, color: "w", san: "Nf3", clkAfter: 160, duration: 10 },
      { index: 3, ply: 4, moveNumber: 2, color: "b", san: "Nc6", clkAfter: 160, duration: 10 },
    ];
    const flatCurve = buildClockCurveData(flatMoves, 180, { userColor: "w" });
    expect(flatCurve.leadBands).toEqual([]);
  });

  test("buildClockCurveData reflects userColor='b' perspective in leadBands", () => {
    const moves = [
      { index: 0, ply: 1, moveNumber: 1, color: "w", san: "e4", clkAfter: 160, duration: 20 },
      { index: 1, ply: 2, moveNumber: 1, color: "b", san: "e5", clkAfter: 175, duration: 5 },
    ];
    const curve = buildClockCurveData(moves, 180, { userColor: "b" });
    expect(curve.leadBands).toHaveLength(1);
    expect(curve.leadBands[0].kind).toBe("ahead");
    expect(curve.leadBands[0].points).toEqual([
      { stateIndex: 0, userSec: 180, oppSec: 180 },
      { stateIndex: 2, userSec: 175, oppSec: 160 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// getVariantLabel
// ---------------------------------------------------------------------------
describe("getVariantLabel", () => {
  test("returns null for standard chess and empty inputs", () => {
    expect(getVariantLabel("chess")).toBeNull();
    expect(getVariantLabel("CHESS")).toBeNull();
    expect(getVariantLabel("")).toBeNull();
    expect(getVariantLabel(null)).toBeNull();
    expect(getVariantLabel(undefined)).toBeNull();
  });

  test("maps known variants and preserves unknown ones", () => {
    expect(getVariantLabel("chess960")).toBe("Chess960");
    expect(getVariantLabel("bughouse")).toBe("Bughouse");
    expect(getVariantLabel("kingofthehill")).toBe("King of the Hill");
    expect(getVariantLabel("threecheck")).toBe("Three-Check");
    expect(getVariantLabel("crazyhouse")).toBe("Crazyhouse");
    expect(getVariantLabel("oddschess")).toBe("Odds Chess");
    expect(getVariantLabel("customvariant")).toBe("customvariant");
  });
});

// ---------------------------------------------------------------------------
// Chess.com activity extractors
// ---------------------------------------------------------------------------
describe("extractActivitiesFromProfile", () => {
  test("extracts last_online and joined with sanitized profile URL fallback", () => {
    const acts = extractActivitiesFromProfile(
      { last_online: 1700000200, joined: 1600000000, url: "javascript:alert(1)" },
      "Alice"
    );
    expect(acts).toEqual([
      {
        type: "last_online",
        category: "other",
        timestamp: 1700000200,
        label: "Last online",
        detail: null,
        url: "https://www.chess.com/member/Alice",
      },
      {
        type: "joined",
        category: "other",
        timestamp: 1600000000,
        label: "Joined Chess.com",
        detail: null,
        url: "https://www.chess.com/member/Alice",
      },
    ]);
  });

  test("ignores invalid or missing timestamps and non-objects", () => {
    expect(extractActivitiesFromProfile(null, "Alice")).toEqual([]);
    expect(extractActivitiesFromProfile({ last_online: 0, joined: -5 }, "Alice")).toEqual([]);
  });
});

describe("extractActivitiesFromStats", () => {
  test("extracts tactics and lessons high/low milestones and ignores puzzle_rush", () => {
    const acts = extractActivitiesFromStats(
      {
        tactics: {
          highest: { rating: 1800, date: 1700000500 },
          lowest: { rating: 900, date: 1600000500 },
        },
        lessons: {
          highest: { rating: 1200, date: 1700000600 },
          lowest: { rating: 800, date: 1600000600 },
        },
        puzzle_rush: {
          best: { total_attempts: 20, score: 18 },
        },
      },
      "Alice"
    );
    expect(acts).toEqual([
      {
        type: "puzzle",
        category: "puzzle",
        timestamp: 1700000500,
        label: "Puzzle peak",
        detail: "rating 1800",
        url: "https://www.chess.com/member/Alice/stats/puzzles",
      },
      {
        type: "puzzle",
        category: "puzzle",
        timestamp: 1600000500,
        label: "Puzzle low",
        detail: "rating 900",
        url: "https://www.chess.com/member/Alice/stats/puzzles",
      },
      {
        type: "lessons",
        category: "other",
        timestamp: 1700000600,
        label: "Lessons peak",
        detail: "rating 1200",
        url: "https://www.chess.com/member/Alice",
      },
      {
        type: "lessons",
        category: "other",
        timestamp: 1600000600,
        label: "Lessons low",
        detail: "rating 800",
        url: "https://www.chess.com/member/Alice",
      },
    ]);
  });

  test("deduplicates when highest and lowest share the same date and rating (including undefined vs null)", () => {
    const acts = extractActivitiesFromStats(
      {
        tactics: {
          highest: { rating: 1500, date: 1700000500 },
          lowest: { rating: 1500, date: 1700000500 },
        },
        lessons: {
          highest: { date: 1700000600 },
          lowest: { rating: null, date: 1700000600 },
        },
      },
      "Bob"
    );
    expect(acts).toHaveLength(2);
    expect(acts[0].label).toBe("Puzzle activity");
    expect(acts[1].label).toBe("Lessons activity");
  });
});

describe("extractActivitiesFromClubs", () => {
  test("extracts club join dates, ignores club.last_activity, drops api @id fallback, and sanitizes URLs", () => {
    const acts = extractActivitiesFromClubs({
      clubs: [
        {
          name: "Zurich Chess",
          joined: 1700000100,
          last_activity: 1799999999,
          url: "https://www.chess.com/club/zurich-chess",
        },
        {
          name: "Bad Link Club",
          joined: 1700000200,
          url: "https://evil.example/club",
          "@id": "https://api.chess.com/pub/club/safe-club",
        },
        {
          name: "Userinfo Club",
          joined: 1700000250,
          url: "https://user:pass@www.chess.com/club/userinfo",
        },
        {
          name: "No Join Date",
          last_activity: 1799999999,
        },
      ],
    });
    expect(acts).toEqual([
      {
        type: "club",
        category: "other",
        timestamp: 1700000100,
        label: "Joined club",
        detail: "Zurich Chess",
        url: "https://www.chess.com/club/zurich-chess",
      },
      {
        type: "club",
        category: "other",
        timestamp: 1700000200,
        label: "Joined club",
        detail: "Bad Link Club",
        url: null,
      },
      {
        type: "club",
        category: "other",
        timestamp: 1700000250,
        label: "Joined club",
        detail: "Userinfo Club",
        url: null,
      },
    ]);
  });
});

describe("loadPlayerActivities", () => {
  test("fetches profile, stats, and clubs serially and handles partial failures", async () => {
    const callOrder = [];
    const fetchMock = jest.fn(async (url) => {
      callOrder.push(url);
      if (url.endsWith("/stats")) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      if (url.endsWith("/clubs")) {
        return { ok: true, status: 200, json: async () => ({ clubs: [{ name: "Club A", joined: 1700000300, url: "https://www.chess.com/club/a" }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ last_online: 1700000100 }) };
    });

    const res = await loadPlayerActivities(fetchMock, "Alice");
    expect(callOrder).toEqual([
      "https://api.chess.com/pub/player/alice",
      "https://api.chess.com/pub/player/alice/stats",
      "https://api.chess.com/pub/player/alice/clubs",
    ]);
    expect(res.ok).toBe(true);
    expect(res.partialFailure).toBe(true);
    expect(res.rateLimited).toBe(false);
    expect(res.status).toBe(200);
    expect(res.activities.map((a) => a.type)).toEqual(["last_online", "club"]);
  });

  test("stops immediately on HTTP 429 or profile 404, handles empty username, and tolerates network errors", async () => {
    expect(await loadPlayerActivities(jest.fn(), "")).toEqual({
      activities: [],
      ok: true,
      partialFailure: false,
      rateLimited: false,
      status: 200,
    });

    const fetch404 = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    const res404 = await loadPlayerActivities(fetch404, "missing");
    expect(fetch404).toHaveBeenCalledTimes(1);
    expect(res404.ok).toBe(false);
    expect(res404.status).toBe(404);

    const fetch429 = jest.fn(async (url) => {
      if (url.endsWith("/stats")) return { ok: false, status: 429, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ last_online: 1700000100 }) };
    });
    const res429 = await loadPlayerActivities(fetch429, "Alice");
    expect(fetch429).toHaveBeenCalledTimes(2);
    expect(res429.ok).toBe(false);
    expect(res429.rateLimited).toBe(true);
    expect(res429.status).toBe(429);

    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fetchNetErr = jest.fn(async () => { throw new Error("offline"); });
      const resErr = await loadPlayerActivities(fetchNetErr, "Alice");
      expect(resErr.ok).toBe(false);
      expect(resErr.activities).toEqual([]);
      expect(resErr.status).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
