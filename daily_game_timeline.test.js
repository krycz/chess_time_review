const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const utils = require("./utils.js");
Object.assign(global, utils);

const { getDailyMoveProgressPoints, packTimelineRows } = require("./daily_game_timeline.js");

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
});
