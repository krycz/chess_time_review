const fs = require("fs");
const path = require("path");
const { Chess } = require("chess.js");

const utils = require("./utils.js");
Object.assign(global, utils);

const board = require("./board.js");
Object.assign(global, board);

const { formatGameSelectDate, precomputeGamePositions } = require("./app.js");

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

describe("board.js coordinate & piece helpers", () => {
  test("squareToPercentCoords flips coordinates cleanly between white and black orientations", () => {
    expect(board.squareToPercentCoords("a1", "w")).toEqual({ x: 6.25, y: 93.75 });
    expect(board.squareToPercentCoords("h8", "w")).toEqual({ x: 93.75, y: 6.25 });

    expect(board.squareToPercentCoords("a1", "b")).toEqual({ x: 93.75, y: 6.25 });
    expect(board.squareToPercentCoords("h8", "b")).toEqual({ x: 6.25, y: 93.75 });

    expect(board.squareToPercentCoords("z9", "w")).toBeNull();
    expect(board.squareToPercentCoords("", "w")).toBeNull();
  });

  test("pieceToUnicode maps white and black pieces accurately", () => {
    expect(board.pieceToUnicode({ type: "q", color: "w" })).toBe("♕");
    expect(board.pieceToUnicode({ type: "n", color: "b" })).toBe("♞");
    expect(board.pieceToUnicode(null)).toBe("");
  });
});

describe("app.js precomputeGamePositions & date formatting", () => {
  test("precomputes snapshots up through final checkmate position (Fool's Mate)", () => {
    const pgn = `[Event "Live Chess"]
[TimeControl "180"]

1. f3 {[%clk 0:02:58]} e5 {[%clk 0:02:57]} 2. g4 {[%clk 0:02:55]} Qh4# {[%clk 0:02:54]} 0-1`;
    const parsed = utils.parseMovesWithClocks(pgn);
    const flat = utils.computeDurations(parsed, 180, 0);
    const pre = precomputeGamePositions(Chess, pgn, flat, 180);

    expect(pre.plies).toHaveLength(4);
    expect(pre.plies[0].from).toBe("f2");
    expect(pre.plies[0].to).toBe("f3");
    expect(pre.plies[3].from).toBe("d8");
    expect(pre.plies[3].to).toBe("h4");

    const finalChess = new Chess(pre.plies[3].fenAfter);
    expect(finalChess.in_checkmate()).toBe(true);
    expect(pre.plies[3].clockAfter).toEqual({ w: 175, b: 174 });
  });

  test("honors custom starting FEN tags", () => {
    const customFen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    const pgn = `[FEN "${customFen}"]\n\n1. e4 {[%clk 0:01:00]} *`;
    const parsed = utils.parseMovesWithClocks(pgn);
    const flat = utils.computeDurations(parsed, 60, 0);
    const pre = precomputeGamePositions(Chess, pgn, flat, 60);

    expect(pre.initialFen).toBe(customFen);
    expect(pre.plies[0].from).toBe("e2");
    expect(pre.plies[0].to).toBe("e4");
  });

  test("formatGameSelectDate handles missing timestamps", () => {
    expect(formatGameSelectDate(null)).toBe("");
    expect(formatGameSelectDate(1700000000)).toMatch(/^\d{1,2}\/\d{2} \d{2}:\d{2}$/);
  });
});
