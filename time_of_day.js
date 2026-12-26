// Time of Day Timeline (time_of_day.html)

const MIN_ARCHIVES_TO_LOAD = 2;
const MAX_ARCHIVES_TO_LOAD = 2;
const DAY_SECONDS = 86400;
const MOVE_MARK_SECONDS = 300; // visual width of a daily-game move

let sessionArchives = null; // oldest -> newest
let sessionGames = [];
let sessionArchivesLoaded = 0;
let sessionUsername = "";
let sessionGeneration = 0;
let sessionOngoingError = null;

const archiveFetch = createCachedArchiveFetch((u) => fetch(u));

// Timestamps (Unix seconds) of the user's moves in a daily game, reconstructed
// by accumulating per-move durations from the game start (see computeDurations).
// Chess.com freezes daily clocks during vacation, so cumulative (initial - clk)
// omits vacation pauses (shifting post-vacation timestamps earlier); if total
// durations overshoot end - start, scale proportionally instead of stacking on end.
function getMyDailyMoveTimes(game, username, start, end) {
  const pgn = (game && game.pgn) || "";
  if (!pgn || start == null) return [];
  const cleanUser = (username || "").trim().toLowerCase();
  const whiteName = getGamePlayerName(game.white, "").toLowerCase();
  const blackName = getGamePlayerName(game.black, "").toLowerCase();
  let myColor = null;
  if (cleanUser && whiteName === cleanUser) myColor = "w";
  else if (cleanUser && blackName === cleanUser) myColor = "b";
  if (!myColor) return [];

  const { initial, increment } = parseTimeControl(getPgnTag(pgn, "TimeControl") || game.time_control || null);
  const ongoing = isOngoingGame(game);
  const moves = computeDurations(
    parseMovesWithClocks(pgn),
    initial,
    increment,
    ongoing ? { isOngoingDaily: true } : { isDaily: true }
  );
  const validMoves = [];
  let totalMoveDur = 0;
  for (const m of moves) {
    if (!Number.isFinite(m.duration)) break;
    validMoves.push(m);
    totalMoveDur += Math.max(0, m.duration);
  }
  const scale =
    end != null && end > start && totalMoveDur > end - start
      ? (end - start) / totalMoveDur
      : 1;
  const times = [];
  let t = start;
  for (const m of validMoves) {
    t += Math.max(0, m.duration) * scale;
    if (m.color === myColor) times.push(Math.min(t, end || t));
  }
  return times;
}

function startOfLocalDay(ts) {
  const d = new Date(ts * 1000);
  d.setHours(0, 0, 0, 0);
  return d;
}

function localTimeSeconds(ts) {
  const d = new Date(ts * 1000);
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

// Returns Map<dayKey, {date, intervals: [{from, to, kind, label, ts, moveTs, game}]}> where from/to
// are local wall-clock seconds. Intervals crossing midnight or an offset change are split.
function buildDayIntervals(games, username) {
  const days = new Map();
  function add(startTs, endTs, kind, label, moveTs, game) {
    let cur = startTs;
    while (cur < endTs) {
      const dayStart = startOfLocalDay(cur);
      const next = new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1);
      const dayEnd = Math.floor(next.getTime() / 1000);
      let segEnd = Math.min(endTs, dayEnd);
      const offset = new Date(cur * 1000).getTimezoneOffset();
      let probe = cur;
      while (probe < segEnd - 1) {
        const nextProbe = Math.min(probe + 3600, segEnd - 1);
        if (new Date(nextProbe * 1000).getTimezoneOffset() !== offset) {
          let low = probe;
          let high = nextProbe;
          while (high - low > 1) {
            const mid = Math.floor((low + high) / 2);
            if (new Date(mid * 1000).getTimezoneOffset() === offset) low = mid;
            else high = mid;
          }
          segEnd = high;
          break;
        }
        probe = nextProbe;
      }
      const key =
        dayStart.getFullYear() +
        "-" +
        String(dayStart.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(dayStart.getDate()).padStart(2, "0");
      if (!days.has(key)) days.set(key, { date: dayStart, intervals: [] });
      const from = localTimeSeconds(cur);
      days.get(key).intervals.push({ from, to: from + segEnd - cur, kind, label, ts: cur, moveTs, game });
      cur = segEnd;
    }
  }
  for (const g of games) {
    if (isBotGame(g)) continue;
    const ongoing = isOngoingGame(g);
    const end = ongoing
      ? (Number.isFinite(g.last_activity) ? g.last_activity : null)
      : getGameEndTime(g);
    if (g.time_class === "daily") {
      const start = getGameStartTime(g);
      for (const t of getMyDailyMoveTimes(g, username, start, end)) {
        add(t - MOVE_MARK_SECONDS / 2, t + MOVE_MARK_SECONDS / 2, "move", "Daily move", t, g);
      }
    } else {
      const start = getGameStartTime(g);
      if (start == null || end == null || start >= end) continue;
      add(start, end, "game", g.time_class || "live", null, g);
    }
  }
  return days;
}

// Format seconds since local midnight as HH:MM; preserves 24:00 for intervals ending at midnight.
function fmtTod(secs, isEnd) {
  const m = Math.round(secs / 60);
  if (isEnd && m >= 24 * 60) return "24:00";
  const clamped = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
  return String(Math.floor(clamped / 60)).padStart(2, "0") + ":" + String(clamped % 60).padStart(2, "0");
}

function buildMarkerDescription(iv, username) {
  const ongoing = Boolean(iv.game && isOngoingGame(iv.game));
  const base = iv.kind === "move"
    ? `Daily move ~${fmtTod(localTimeSeconds(iv.moveTs), false)}`
    : `${iv.label}: ${fmtTod(iv.from, false)}–${fmtTod(iv.to, true)}`;
  if (!iv.game) return base;
  const perspective = getGamePerspective(iv.game, username);
  if (!perspective.myColor) return base;
  const outcome = ongoing ? "ongoing" : getOutcomeClass(iv.game, username);
  const outcomeText = outcome !== "unknown" ? `, ${outcome}` : "";
  return `${base} (vs ${perspective.opponent}${outcomeText})`;
}

function renderChart(games, username) {
  const chart = el("todChart");
  const empty = el("tod-empty");
  const tip = el("todTooltip");
  if (tip) tip.style.display = "none";

  const days = buildDayIntervals(games, username);
  if (days.size === 0) {
    chart.innerHTML = "";
    chart.style.display = "none";
    empty.style.display = "";
    return;
  }
  empty.style.display = "none";
  chart.style.display = "";
  chart.innerHTML = "";

  const axis = document.createElement("div");
  axis.className = "tod-row tod-axis";
  axis.innerHTML = '<div class="tod-label"></div><div class="tod-track"></div>';
  for (let h = 0; h <= 24; h += 3) {
    const tick = document.createElement("span");
    tick.className = "tod-tick";
    if (h === 0) tick.classList.add("tod-tick-start");
    if (h === 24) tick.classList.add("tod-tick-end");
    tick.style.left = (h / 24 * 100) + "%";
    tick.textContent = String(h).padStart(2, "0") + ":00";
    axis.lastChild.appendChild(tick);
  }
  chart.appendChild(axis);

  const keys = Array.from(days.keys()).sort().reverse();
  for (const key of keys) {
    const { date, intervals } = days.get(key);
    const row = document.createElement("div");
    row.className = "tod-row";
    const label = document.createElement("div");
    label.className = "tod-label";
    label.textContent = date.toLocaleDateString(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    const track = document.createElement("div");
    track.className = "tod-track";
    for (const iv of intervals) {
      const ongoing = Boolean(iv.game && isOngoingGame(iv.game));
      const reviewUrl = !ongoing && iv.game ? buildGameReviewUrl(iv.game, username) : null;
      const externalUrl = ongoing && iv.game ? getGameUrl(iv.game) : null;
      const linkUrl = reviewUrl || externalUrl;
      const b = document.createElement(linkUrl ? "a" : "div");
      b.className = iv.kind === "move"
        ? (ongoing ? "tod-move tod-move-ongoing" : "tod-move")
        : "tod-block";
      b.style.left = (iv.from / DAY_SECONDS * 100) + "%";
      b.style.width = ((iv.to - iv.from) / DAY_SECONDS * 100) + "%";

      const text = buildMarkerDescription(iv, username);
      if (reviewUrl) {
        b.href = reviewUrl;
        b.setAttribute("aria-label", `${label.textContent}: ${text} — review move times`);
      } else if (externalUrl) {
        b.href = externalUrl;
        b.target = "_blank";
        b.rel = "noopener noreferrer";
        b.setAttribute("aria-label", `${label.textContent}: ${text} — open on Chess.com`);
      } else {
        b.tabIndex = 0;
        b.setAttribute("role", "img");
        b.setAttribute("aria-label", `${label.textContent}: ${text}`);
      }

      const tipText = reviewUrl
        ? `${text}\nClick to review move times`
        : externalUrl
          ? `${text}\nClick to open on Chess.com`
          : text;

      b.addEventListener("focus", () => {
        const rect = b.getBoundingClientRect();
        tip.textContent = tipText;
        positionTooltip(tip, rect.left, rect.bottom, 12, 12);
      });
      b.addEventListener("blur", () => {
        tip.style.display = "none";
      });
      b.addEventListener("mousemove", (e) => {
        tip.textContent = tipText;
        positionTooltip(tip, e.clientX, e.clientY, 12, 12);
      });
      b.addEventListener("mouseleave", () => {
        if (document.activeElement !== b) tip.style.display = "none";
      });
      track.appendChild(b);
    }
    row.appendChild(label);
    row.appendChild(track);
    chart.appendChild(row);
  }
}

function updateLoadMoreButton() {
  const btn = el("loadMoreBtn");
  btn.style.display = sessionArchives && sessionArchivesLoaded < sessionArchives.length ? "" : "none";
  btn.disabled = false;
  btn.textContent = "Load additional days";
}

function updateStatusText() {
  const archiveWord = sessionArchivesLoaded === 1 ? "monthly archive" : "monthly archives";
  const ongoingCount = sessionGames.filter((g) => isOngoingGame(g) && !isBotGame(g)).length;
  const ongoingNote =
    sessionOngoingError === "rate_limited"
      ? " (ongoing daily games skipped: rate limited)"
      : sessionOngoingError
        ? " (ongoing daily games unavailable)"
        : "";
  if (ongoingCount > 0) {
    if (sessionArchivesLoaded > 0) {
      setStatusMessage(
        el("status"),
        `Loaded ${sessionGames.length} games (${ongoingCount} ongoing daily) from ${sessionArchivesLoaded} ${archiveWord}${ongoingNote}.`,
        false
      );
    } else {
      const gameWord = ongoingCount === 1 ? "game" : "games";
      setStatusMessage(
        el("status"),
        `Loaded ${ongoingCount} ongoing daily ${gameWord}.`,
        false
      );
    }
    return;
  }
  setStatusMessage(
    el("status"),
    `Loaded ${sessionGames.length} games from ${sessionArchivesLoaded} ${archiveWord}${ongoingNote}.`,
    false
  );
}

async function loadArchivesForUser(username) {
  const cleanUser = (username || "").trim();
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;

  setStatusMessage(el("status"), "Loading archives...", false);
  el("todChart").innerHTML = "";
  el("todChart").style.display = "none";
  el("tod-empty").style.display = "none";
  el("loadMoreBtn").style.display = "none";
  const tip = el("todTooltip");
  if (tip) tip.style.display = "none";

  sessionArchives = null;
  sessionGames = [];
  sessionArchivesLoaded = 0;
  sessionOngoingError = null;
  sessionUsername = cleanUser;

  try {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(cleanUser.toLowerCase())}/games/archives`);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, cleanUser, "archives"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;

    const rawArchives = data.archives || [];
    const archives = ensureCurrentMonthArchive(rawArchives, cleanUser);
    const hasSyntheticCurrentMonth = archives.length > rawArchives.length;

    let archiveGames = [];
    let archivesLoaded = 0;
    let droppedLatestArchive = false;
    let failedArchives = [];
    let rateLimited = false;

    if (archives && archives.length > 0) {
      const loaded = await loadRecentGamesFromArchives(archiveFetch, archives, {
        minGames: 0,
        minArchives: MIN_ARCHIVES_TO_LOAD,
        maxArchives: MAX_ARCHIVES_TO_LOAD,
        hasSyntheticCurrentMonth,
      });
      if (generation !== sessionGeneration) return;
      archiveGames = loaded.games;
      archivesLoaded = loaded.archivesLoaded;
      droppedLatestArchive = loaded.droppedLatestArchive;
      failedArchives = loaded.failedArchives;
      rateLimited = loaded.rateLimited;

      if (droppedLatestArchive) {
        archives.pop();
      }
    }

    let ongoingGames = [];
    let ongoingRes = null;
    if (!rateLimited) {
      setStatusMessage(el("status"), "Loading ongoing daily games...", false);
      ongoingRes = await loadOngoingDailyGames(fetch, cleanUser);
      if (generation !== sessionGeneration) return;
      ongoingGames = ongoingRes.games;
    }

    const mergedGames = mergeGamesWithOngoing(archiveGames, ongoingGames);

    if (rateLimited && mergedGames.length === 0) {
      throw new Error(formatChessApiError(429, cleanUser, "archives"));
    }
    if (ongoingRes && !ongoingRes.ok && mergedGames.length === 0 && archivesLoaded === 0) {
      throw new Error(
        ongoingRes.status
          ? formatChessApiError(ongoingRes.status, cleanUser, "current games")
          : "Network error while loading ongoing daily games."
      );
    }
    if ((!archives || archives.length === 0) && mergedGames.length === 0) {
      throw new Error("No archives found for user.");
    }
    if (failedArchives && failedArchives.length > 0 && mergedGames.length === 0 && archivesLoaded === failedArchives.length) {
      const firstStatus = failedArchives[0].status;
      throw new Error(
        firstStatus
          ? formatChessApiError(firstStatus, null, "archives")
          : "Network error while loading archives."
      );
    }

    sessionArchives = archives || [];
    sessionGames = mergedGames;
    sessionArchivesLoaded = archivesLoaded;
    sessionOngoingError = rateLimited
      ? "rate_limited"
      : ongoingRes && !ongoingRes.ok
        ? (ongoingRes.rateLimited ? "rate_limited" : "unavailable")
        : null;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, cleanUser);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    setStatusMessage(el("status"), "Error: " + (err instanceof Error ? err.message : String(err)), true);
  } finally {
    if (generation === sessionGeneration && loadBtn) {
      loadBtn.disabled = false;
    }
  }
}

async function loadAdditionalDays() {
  if (!sessionArchives || sessionArchivesLoaded >= sessionArchives.length) return;
  const generation = sessionGeneration;
  const btn = el("loadMoreBtn");
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const url = sessionArchives[sessionArchives.length - 1 - sessionArchivesLoaded];
    const res = await archiveFetch(url);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, null, "archive"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;
    const monthGames = data && Array.isArray(data.games) ? data.games : [];
    const existingArchived = sessionGames.filter((g) => !isOngoingGame(g));
    const existingOngoing = sessionGames.filter((g) => isOngoingGame(g));
    sessionGames = mergeGamesWithOngoing(existingArchived.concat(monthGames), existingOngoing);
    sessionArchivesLoaded++;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, sessionUsername);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    setStatusMessage(el("status"), "Error: " + (err instanceof Error ? err.message : String(err)), true);
    updateLoadMoreButton();
  }
}

el("loadGamesBtn").addEventListener("click", () => {
  const username = el("username").value.trim();
  if (!username) {
    setStatusMessage(el("status"), "Please enter a Chess.com username.", true);
    el("username").focus();
    return;
  }
  updateUsernameInUrl(username);
  loadArchivesForUser(username);
});
el("loadMoreBtn").addEventListener("click", loadAdditionalDays);
el("username").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("loadGamesBtn").click();
});

(function () {
  const u = getUsernameFromUrl();
  syncNavLinks(u);
  if (u) {
    el("username").value = u;
    loadArchivesForUser(u);
  } else {
    el("username").focus();
  }
})();
