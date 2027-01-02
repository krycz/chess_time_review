const fs = require("fs");
const path = require("path");
const vm = require("vm");

const utils = require("./utils.js");
const source = fs.readFileSync(path.join(__dirname, "time_of_day.js"), "utf8");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const elements = {};
  const el = (id) =>
    (elements[id] ||= {
      style: {},
      textContent: "",
      innerHTML: "",
      disabled: false,
      classList: { toggle: jest.fn() },
      addEventListener: jest.fn(),
      focus: jest.fn(),
    });
  const context = vm.createContext({
    ...utils,
    el,
    fetch: jest.fn(),
    createCachedArchiveFetch: (fn) => fn,
    ensureCurrentMonthArchive: (archives) => archives,
    loadRecentGamesFromArchives: jest.fn(),
    document: { querySelectorAll: () => [] },
    window: { location: { search: "" } },
    URLSearchParams,
  });
  vm.runInContext(source, context);
  context.renderChart = jest.fn();
  return { context, elements };
}

function response(data) {
  return { ok: true, status: 200, json: async () => data };
}

function state(context) {
  return JSON.parse(vm.runInContext(
    "JSON.stringify({ sessionArchives, sessionGames, sessionArchivesLoaded, sessionUsername })",
    context
  ));
}

describe("time of day loading sessions", () => {
  test.each(["success", "error"])("ignores an older account load's %s", async (outcome) => {
    const { context, elements } = setup();
    const oldLoad = deferred();
    const oldLoadStarted = deferred();
    context.fetch.mockImplementation(async (url) => response({ archives: [url] }));
    context.loadRecentGamesFromArchives
      .mockImplementationOnce(() => {
        oldLoadStarted.resolve();
        return oldLoad.promise;
      })
      .mockResolvedValueOnce({ games: [{ id: "new" }], archivesLoaded: 1, failedArchives: [], rateLimited: false });

    const oldRequest = context.loadArchivesForUser("old");
    await oldLoadStarted.promise;
    await context.loadArchivesForUser("new");
    const currentState = state(context);
    const currentStatus = elements.status.textContent;

    if (outcome === "success") {
      oldLoad.resolve({ games: [{ id: "old" }], archivesLoaded: 1, failedArchives: [], rateLimited: false });
    } else {
      oldLoad.reject(new Error("old account failed"));
    }
    await oldRequest;

    expect(state(context)).toEqual(currentState);
    expect(currentState.sessionUsername).toBe("new");
    expect(currentState.sessionGames).toEqual([{ id: "new" }]);
    expect(elements.status.textContent).toBe(currentStatus);
    expect(context.renderChart).toHaveBeenCalledTimes(1);
  });

  test.each(["success", "error"])("ignores an older additional archive's %s", async (outcome) => {
    const { context, elements } = setup();
    const oldArchive = deferred();
    const oldArchiveStarted = deferred();
    context.fetch.mockImplementation(async (url) => {
      if (url === "old-archive") {
        return {
          ok: true,
          status: 200,
          json: () => {
            oldArchiveStarted.resolve();
            return oldArchive.promise;
          },
        };
      }
      return response({ archives: ["new-older", "new-latest"] });
    });
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ id: "new" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });
    vm.runInContext(
      'sessionArchives = ["old-archive"]; sessionUsername = "old"; sessionGames = [{ id: "old" }]',
      context
    );

    const oldRequest = context.loadAdditionalDays();
    await oldArchiveStarted.promise;
    await context.loadArchivesForUser("new");
    const currentState = state(context);
    const currentStatus = elements.status.textContent;
    const currentButton = { ...elements.loadMoreBtn };

    if (outcome === "success") oldArchive.resolve({ games: [{ id: "old-extra" }] });
    else oldArchive.reject(new Error("old archive failed"));
    await oldRequest;

    expect(state(context)).toEqual(currentState);
    expect(currentState.sessionGames).toEqual([{ id: "new" }]);
    expect(currentState.sessionArchivesLoaded).toBe(1);
    expect(elements.status.textContent).toBe(currentStatus);
    expect(elements.loadMoreBtn).toEqual(currentButton);
    expect(context.renderChart).toHaveBeenCalledTimes(1);
  });

  test("a reload of the same username invalidates the previous load", async () => {
    const { context } = setup();
    const oldLoad = deferred();
    const oldLoadStarted = deferred();
    context.fetch.mockResolvedValue(response({ archives: ["archive"] }));
    context.loadRecentGamesFromArchives
      .mockImplementationOnce(() => {
        oldLoadStarted.resolve();
        return oldLoad.promise;
      })
      .mockResolvedValueOnce({ games: [{ id: "new" }], archivesLoaded: 1, failedArchives: [], rateLimited: false });

    const oldRequest = context.loadArchivesForUser("user");
    await oldLoadStarted.promise;
    await context.loadArchivesForUser("user");
    oldLoad.resolve({ games: [{ id: "old" }], archivesLoaded: 1, failedArchives: [], rateLimited: false });
    await oldRequest;

    expect(state(context).sessionGames).toEqual([{ id: "new" }]);
    expect(context.renderChart).toHaveBeenCalledTimes(1);
  });

  test("appends an additional archive for the current session", async () => {
    const { context, elements } = setup();
    context.fetch.mockResolvedValue(response({ games: [{ id: "extra" }] }));
    vm.runInContext(
      'sessionArchives = ["archive"]; sessionUsername = "user"; sessionGames = [{ id: "initial" }]',
      context
    );

    await context.loadAdditionalDays();

    expect(state(context).sessionGames).toEqual([{ id: "initial" }, { id: "extra" }]);
    expect(state(context).sessionArchivesLoaded).toBe(1);
    expect(elements.status.textContent).toBe("Loaded 2 games from 1 monthly archive.");
    expect(elements.loadMoreBtn.style.display).toBe("none");
    expect(context.renderChart).toHaveBeenCalledTimes(1);
  });

  test("loads and merges ongoing daily games alongside archives and supports ongoing-only accounts", async () => {
    const { context, elements } = setup();
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) {
        return response({
          games: [
            {
              url: "https://www.chess.com/game/daily/1",
              white: "https://api.chess.com/pub/player/alice",
              black: "https://api.chess.com/pub/player/bob",
              start_time: 1000,
              last_activity: 2000,
            },
            {
              url: "https://www.chess.com/game/daily/2",
              white: "https://api.chess.com/pub/player/alice",
              black: "https://api.chess.com/pub/player/carol",
              start_time: 1500,
              last_activity: 2500,
            },
          ],
        });
      }
      return response({});
    });
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ url: "https://www.chess.com/game/daily/1", end_time: 2100, time_class: "daily" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });

    await context.loadArchivesForUser("alice");

    const cur = state(context);
    expect(cur.sessionGames).toHaveLength(2);
    expect(cur.sessionGames[0].end_time).toBe(2100);
    expect(cur.sessionGames[1].is_ongoing).toBe(true);
    expect(elements.status.textContent).toBe("Loaded 2 games (1 ongoing daily) from 1 monthly archive.");

    // Account with empty archives still loads ongoing daily games
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) return response({ archives: [] });
      if (url.endsWith("/games")) {
        return response({
          games: [
            {
              url: "https://www.chess.com/game/daily/50",
              white: "https://api.chess.com/pub/player/newbie",
              black: "https://api.chess.com/pub/player/opp",
              start_time: 1000,
              last_activity: 2000,
            },
          ],
        });
      }
      return response({});
    });

    await context.loadArchivesForUser("newbie");
    expect(state(context).sessionGames).toHaveLength(1);
    expect(state(context).sessionGames[0].is_ongoing).toBe(true);
    expect(elements.status.textContent).toBe("Loaded 1 ongoing daily game.");
  });

  test("surfaces ongoing fetch failures as a status note with archives and as an error without archives", async () => {
    const { context, elements } = setup();
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      return response({});
    });
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ url: "https://www.chess.com/game/daily/1", end_time: 2100, time_class: "daily" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });

    await context.loadArchivesForUser("alice");
    expect(state(context).sessionGames).toHaveLength(1);
    expect(elements.status.textContent).toBe(
      "Loaded 1 games from 1 monthly archive (ongoing daily games unavailable)."
    );

    // 429 with archives still renders archives with rate-limited note
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) {
        return { ok: false, status: 429, json: async () => ({}) };
      }
      return response({});
    });
    await context.loadArchivesForUser("alice");
    expect(elements.status.textContent).toBe(
      "Loaded 1 games from 1 monthly archive (ongoing daily games skipped: rate limited)."
    );

    // Empty archives + 429 on /games surfaces rate limit error instead of "No archives found"
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) return response({ archives: [] });
      if (url.endsWith("/games")) return { ok: false, status: 429, json: async () => ({}) };
      return response({});
    });
    await context.loadArchivesForUser("newbie");
    expect(elements.status.textContent).toContain("429");
    expect(elements.status.textContent).not.toContain("No archives found");
  });

  test("loads activities, scopes them to the loaded archive window, expands on loadAdditionalDays, and supports activity-only accounts", async () => {
    const { context, elements } = setup();
    const novTs = Math.floor(Date.UTC(2026, 10, 15, 12, 0, 0) / 1000);
    const decTs = Math.floor(Date.UTC(2026, 11, 10, 18, 0, 0) / 1000);
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({
          archives: [
            "https://api.chess.com/pub/player/alice/games/2026/11",
            "https://api.chess.com/pub/player/alice/games/2026/12",
          ],
        });
      }
      if (url.endsWith("/games/2026/11")) {
        return response({ games: [{ id: "nov-game", end_time: novTs }] });
      }
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/alice")) {
        return response({ last_online: decTs, joined: novTs - 86400 * 30, url: "https://www.chess.com/member/alice" });
      }
      if (url.endsWith("/pub/player/alice/stats")) {
        return response({
          tactics: { highest: { rating: 1800, date: decTs }, lowest: { rating: 1200, date: novTs } },
        });
      }
      if (url.endsWith("/pub/player/alice/clubs")) {
        return response({ clubs: [] });
      }
      return response({});
    });
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ id: "dec-game", end_time: decTs }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });

    await context.loadArchivesForUser("alice");
    // Only December archive is loaded (1 of 2), so Nov tactic low & joined are outside the window
    expect(elements.status.textContent).toBe("Loaded 1 games and 2 activities from 1 monthly archive.");
    expect(context.renderChart).toHaveBeenCalledTimes(1);

    // Loading the older November archive expands the window and includes all 4 activities
    await context.loadAdditionalDays();
    expect(elements.status.textContent).toBe("Loaded 2 games and 4 activities from 2 monthly archives.");
    expect(context.renderChart).toHaveBeenCalledTimes(2);

    // Activity-only account (empty archives, no ongoing games, but has profile/stats activities)
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) return response({ archives: [] });
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/puzzler")) {
        return response({ last_online: decTs, url: "https://www.chess.com/member/puzzler" });
      }
      if (url.endsWith("/pub/player/puzzler/stats")) {
        return response({ tactics: { highest: { rating: 1500, date: decTs }, lowest: { rating: 1500, date: decTs } } });
      }
      if (url.endsWith("/pub/player/puzzler/clubs")) return response({ clubs: [] });
      return response({});
    });

    await context.loadArchivesForUser("puzzler");
    expect(elements.status.textContent).toBe("Loaded 2 Chess.com activities.");
    expect(context.renderChart).toHaveBeenCalledTimes(3);
  });

  test("ignores stale activity responses when switching users mid-load", async () => {
    const { context, elements } = setup();
    const oldActivities = deferred();
    const oldStarted = deferred();
    const decTs = Math.floor(Date.UTC(2026, 11, 10, 18, 0, 0) / 1000);
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/x/games/2026/12"] });
      }
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/old")) {
        oldStarted.resolve();
        await oldActivities.promise;
        return response({ last_online: decTs });
      }
      if (url.endsWith("/pub/player/new")) {
        return response({ last_online: decTs });
      }
      return response({});
    });

    const oldReq = context.loadArchivesForUser("old");
    await oldStarted.promise;
    await context.loadArchivesForUser("new");
    const newStatus = elements.status.textContent;
    expect(newStatus).toBe("Loaded 1 Chess.com activity.");

    oldActivities.resolve();
    await oldReq;
    expect(state(context).sessionUsername).toBe("new");
    expect(elements.status.textContent).toBe(newStatus);
    expect(context.renderChart).toHaveBeenCalledTimes(1);
  });

  test("skips profile activity fetches when ongoing daily games hit HTTP 429", async () => {
    const { context, elements } = setup();
    const requestedUrls = [];
    context.fetch.mockImplementation(async (url) => {
      requestedUrls.push(url);
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) return { ok: false, status: 429, json: async () => ({}) };
      return response({});
    });
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ url: "https://www.chess.com/game/daily/1", end_time: 2100, time_class: "daily" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });

    await context.loadArchivesForUser("alice");
    expect(requestedUrls.some((u) => u.endsWith("/stats"))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith("/clubs"))).toBe(false);
    expect(elements.status.textContent).toBe(
      "Loaded 1 games from 1 monthly archive (ongoing daily games skipped: rate limited)."
    );
  });

  test("surfaces activity 429/500 errors on empty accounts and preserves loaded activities when archives fail", async () => {
    const { context, elements } = setup();
    const decTs = Math.floor(Date.UTC(2026, 11, 10, 18, 0, 0) / 1000);
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) return response({ archives: [] });
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/empty429")) return { ok: false, status: 429, json: async () => ({}) };
      return response({});
    });
    await context.loadArchivesForUser("empty429");
    expect(elements.status.textContent).toContain("429");
    expect(elements.status.textContent).not.toContain("No archives found");

    // Failed archives do not discard successfully loaded activities
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [],
      archivesLoaded: 1,
      failedArchives: [{ url: "https://api.chess.com/pub/player/alice/games/2026/12", status: 500 }],
      rateLimited: false,
    });
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/alice")) return response({ last_online: decTs });
      return response({});
    });
    await context.loadArchivesForUser("alice");
    expect(elements.status.textContent).toBe("Loaded 1 Chess.com activity.");
  });

  test("combines ongoing unavailable and activity 429 notes and skips activity fetches when disabled", async () => {
    const { context, elements } = setup();
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ id: "g1", end_time: 2100, time_class: "daily" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) return { ok: false, status: 500, json: async () => ({}) };
      if (url.endsWith("/pub/player/alice")) return { ok: false, status: 429, json: async () => ({}) };
      return response({});
    });
    await context.loadArchivesForUser("alice");
    expect(elements.status.textContent).toBe(
      "Loaded 1 games from 1 monthly archive (ongoing daily games unavailable; profile activities skipped: rate limited)."
    );

    // When both puzzle and other activity filters are false, profile/stats/clubs are not fetched
    const requestedUrls = [];
    context.fetch.mockImplementation(async (url) => {
      requestedUrls.push(url);
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) return response({ games: [] });
      return response({});
    });
    vm.runInContext("activeTypeFilters.puzzle = false; activeTypeFilters.other = false;", context);
    await context.loadArchivesForUser("alice");
    expect(requestedUrls.some((u) => u.endsWith("/pub/player/alice"))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith("/stats"))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith("/clubs"))).toBe(false);
    expect(elements.status.textContent).toBe("Loaded 1 games from 1 monthly archive.");
  });

  test("lazy-loads activities when Puzzle, Other, or All preset is enabled after initial load", async () => {
    const { context, elements } = setup();
    const decTs = Math.floor(Date.UTC(2026, 11, 10, 18, 0, 0) / 1000);
    context.loadRecentGamesFromArchives.mockResolvedValue({
      games: [{ id: "g1", end_time: decTs, time_class: "blitz" }],
      archivesLoaded: 1,
      failedArchives: [],
      rateLimited: false,
    });
    context.fetch.mockImplementation(async (url) => {
      if (url.endsWith("/games/archives")) {
        return response({ archives: ["https://api.chess.com/pub/player/alice/games/2026/12"] });
      }
      if (url.endsWith("/games")) return response({ games: [] });
      if (url.endsWith("/pub/player/alice")) {
        return response({ last_online: decTs, url: "https://www.chess.com/member/alice" });
      }
      if (url.endsWith("/pub/player/alice/stats")) {
        return response({ tactics: { highest: { rating: 1650, date: decTs } } });
      }
      if (url.endsWith("/pub/player/alice/clubs")) {
        return response({ clubs: [] });
      }
      return response({});
    });

    vm.runInContext("activeTypeFilters.puzzle = false; activeTypeFilters.other = false;", context);
    await context.loadArchivesForUser("alice");
    expect(elements.status.textContent).toBe("Loaded 1 games from 1 monthly archive.");
    expect(context.renderChart).toHaveBeenCalledTimes(1);

    // Enabling Puzzle triggers an immediate re-render of games and lazy-loads activities
    vm.runInContext("toggleTypeFilter('puzzle');", context);
    expect(context.renderChart).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setImmediate(resolve));
    expect(context.renderChart).toHaveBeenCalledTimes(3);
    expect(elements.status.textContent).toBe("Loaded 1 games and 1 activity from 1 monthly archive (1 hidden by filters).");
  });
});



