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
});
