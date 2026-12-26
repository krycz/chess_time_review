// Daily Game Timeline (daily_game_timeline.html)

const MIN_GAMES_TO_LOAD = 20;
const MIN_ARCHIVES_TO_LOAD = 3; // always load at least the last 3 months
const MAX_ARCHIVES_TO_LOAD = 6;
const DRAG_CLICK_THRESHOLD_PX = 4;

// ── Session & load-more state ──────────────────────────────────────────────
let sessionArchives = null; // full list of archive URLs, oldest -> newest
let sessionGames = []; // all games loaded so far, across all archives
let sessionArchivesLoaded = 0; // how many of the most-recent archives are loaded
let sessionUsername = "";
let sessionGeneration = 0;

const archiveFetch = typeof createCachedArchiveFetch === "function"
  ? createCachedArchiveFetch(typeof fetch === "function" ? fetch : null)
  : (url) => fetch(url);

// Compute the move-progress curve for a *daily* game: an array of [timeFraction,
// moveFraction] points (each in [0, 1]) where moveFraction tracks completed
// half-moves (plies) as a fraction of total half-moves, over the game's elapsed time.
// Returns null when there isn't enough reliable data.
function getDailyMoveProgressPoints(game) {
  const pgn = (game && game.pgn) || "";
  if (!pgn) return null;
  const parsedMoves = parseMovesWithClocks(pgn);
  const totalMoves = parsedMoves.reduce(
    (n, m) => n + (m.white && m.white.san ? 1 : 0) + (m.black && m.black.san ? 1 : 0),
    0
  );
  if (totalMoves === 0) return null;

  const timeControl = getPgnTag(pgn, "TimeControl") || game.time_control || null;
  const { initial, increment } = parseTimeControl(timeControl);
  const flatMoves = computeDurations(parsedMoves, initial, increment, { isDaily: true });
  if (flatMoves.length === 0) return null;

  // Skip the overlay if more than 20% of moves lack usable duration data.
  const missingCount = flatMoves.filter((m) => !Number.isFinite(m.duration)).length;
  if (missingCount / flatMoves.length > 0.2) return null;

  const durations = flatMoves.map((m) => (Number.isFinite(m.duration) ? Math.max(0, m.duration) : 0));
  const totalDuration = durations.reduce((a, b) => a + b, 0);
  if (totalDuration <= 0) return null;

  const points = [[0, 0]];
  let cumDur = 0;
  durations.forEach((d, i) => {
    cumDur += d;
    points.push([cumDur / totalDuration, (i + 1) / flatMoves.length]);
  });
  return points;
}

// Pack non-overlapping dated daily games into compact horizontal rows.
function packTimelineRows(games, username) {
  const daily = (games || []).filter((g) => g && g.time_class === "daily" && !isBotGame(g));
  const dated = daily.filter((g) => Number.isFinite(getGameEndTime(g)));

  const withTimes = dated
    .map((g) => {
      const end = getGameEndTime(g);
      const start = getGameStartTime(g, 86400);
      return { game: g, start, end };
    })
    .filter((d) => Number.isFinite(d.start) && Number.isFinite(d.end) && d.start < d.end);

  const sorted = [...withTimes].sort((a, b) => a.start - b.start);
  const rowEndTimes = [];
  const rowData = [];

  sorted.forEach((d) => {
    const { game, start, end } = d;
    const outcome = getOutcomeClass(game, username);
    const perspective = getGamePerspective(game, username);
    const opponent = perspective.myColor ? perspective.opponent : getGamePlayerName(game.white, "?");
    const durSec = end - start;
    const gameUrl = getGameUrl(game);
    const reviewUrl = buildGameReviewUrl(game, username);
    const progressPoints = getDailyMoveProgressPoints(game);

    let rowIndex = rowEndTimes.findIndex((rowEnd) => rowEnd <= start);
    if (rowIndex === -1) {
      rowIndex = rowEndTimes.length;
      rowEndTimes.push(end);
    } else {
      rowEndTimes[rowIndex] = end;
    }

    const effectiveColor = perspective.myColor || "b";
    const mySide = effectiveColor === "w" ? game.white : game.black;
    const oppSide = effectiveColor === "w" ? game.black : game.white;
    const myResult = (mySide && mySide.result) || "";
    const oppResult = (oppSide && oppSide.result) || "";

    rowData.push({
      game,
      start,
      end,
      outcome,
      opponent,
      durSec,
      gameUrl,
      reviewUrl,
      progressPoints,
      rowIndex,
      myResult,
      oppResult,
    });
  });

  const rowsByIndex = new Map();
  rowData.forEach((item) => {
    if (!rowsByIndex.has(item.rowIndex)) rowsByIndex.set(item.rowIndex, []);
    rowsByIndex.get(item.rowIndex).push(item);
  });

  const packedRows = Array.from(rowsByIndex.entries())
    .sort(([a], [b]) => a - b)
    .map(([, items]) => items);

  return { withTimes, packedRows };
}

// Build the SVG overlay element showing move progress over time for a game bar.
function buildProgressOverlay(points) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "game-bar-progress");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("aria-hidden", "true");

  const polyline = document.createElementNS(svgNS, "polyline");
  const ptsStr = points
    .map(([tFrac, moveFrac]) => `${(tFrac * 100).toFixed(2)},${(100 - moveFrac * 100).toFixed(2)}`)
    .join(" ");
  polyline.setAttribute("points", ptsStr);
  polyline.setAttribute("class", "game-bar-progress-line");
  svg.appendChild(polyline);
  return svg;
}

// ── Gantt rendering ────────────────────────────────────────────────────────
function buildTimeline(games, username) {
  const chart = el("timelineChart");
  const emptyMsg = el("timeline-empty");
  const { withTimes, packedRows } = packTimelineRows(games, username);

  if (withTimes.length === 0) {
    chart.style.display = "none";
    emptyMsg.style.display = "";
    return;
  }

  emptyMsg.style.display = "none";
  chart.style.display = "";
  chart.innerHTML = "";

  const dataMin = Math.min(...withTimes.map((d) => d.start));
  const dataMax = Math.max(...withTimes.map((d) => d.end));
  const dataPad = Math.max((dataMax - dataMin) * 0.04, 3600 * 6);

  const initialViewStart = dataMin - dataPad;
  const initialViewEnd = dataMax + dataPad;
  let viewStart = initialViewStart;
  let viewEnd = initialViewEnd;
  let suppressNextBarClick = false;

  function viewSpan() {
    return viewEnd - viewStart || 1;
  }

  function toPct(ts) {
    return ((ts - viewStart) / viewSpan()) * 100;
  }

  // Nav bar (prev / zoom out / zoom in / reset / next)
  const navBar = document.createElement("div");
  navBar.className = "timeline-nav";
  function addNavButton(text, title, onClick) {
    const btn = document.createElement("button");
    btn.className = "tl-nav-btn";
    btn.type = "button";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.textContent = text;
    btn.addEventListener("click", onClick);
    navBar.appendChild(btn);
    return btn;
  }
  chart.appendChild(navBar);

  // Scrollable / keyboard-focusable viewport
  const viewport = document.createElement("div");
  viewport.className = "timeline-viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", "Daily games timeline (use arrow keys to pan, + or - to zoom)");
  chart.appendChild(viewport);

  const axisEl = document.createElement("div");
  axisEl.className = "timeline-axis";
  viewport.appendChild(axisEl);

  const rowsEl = document.createElement("div");
  rowsEl.className = "timeline-rows";
  viewport.appendChild(rowsEl);

  const tooltip = el("gameTooltip");

  function showTooltipAt({ start, end, durSec, outcome, opponent, myResult, oppResult }, x, y) {
    const startLocal = new Date(start * 1000).toLocaleString();
    const endLocal = new Date(end * 1000).toLocaleString();
    const durStr = fmtSeconds(durSec);
    const outcomeLabel =
      outcome === "win" ? "Win ✅" :
      outcome === "loss" ? "Loss ❌" :
      outcome === "draw" ? "Draw 🤝" : "Unknown ❔";
    const resultMethod = getGameResultMethod(myResult, oppResult, outcome);
    tooltip.textContent = [
      `vs ${opponent}`,
      `Started: ${startLocal}`,
      `Ended:   ${endLocal}`,
      `Duration: ${durStr}`,
      outcomeLabel,
      resultMethod,
      "Click: review moves · Shift+click: Chess.com",
    ].filter(Boolean).join("\n");
    positionTooltip(tooltip, x, y, 14, 14);
  }

  function render() {
    const span = viewSpan();
    axisEl.innerHTML = "";

    const TARGET_TICKS = 9;
    const rawInterval = span / TARGET_TICKS;
    const CANDIDATES = [
      3600, 7200, 14400, 21600, 43200,
      86400, 172800, 259200, 604800, 1209600, 2592000,
    ];
    let tickInterval = CANDIDATES[CANDIDATES.length - 1];
    for (const c of CANDIDATES) {
      if (c >= rawInterval) {
        tickInterval = c;
        break;
      }
    }

    const firstTickRaw = Math.ceil(viewStart / tickInterval) * tickInterval;
    const midnightOffset = new Date(firstTickRaw * 1000);
    midnightOffset.setHours(0, 0, 0, 0);
    const midnightTs = midnightOffset.getTime() / 1000;
    const firstTick = midnightTs + Math.ceil((firstTickRaw - midnightTs) / tickInterval) * tickInterval;

    for (let t = firstTick; t <= viewEnd + tickInterval; t += tickInterval) {
      const pct = toPct(t);
      if (pct < -5 || pct > 105) continue;

      const d = new Date(t * 1000);
      let label;
      if (tickInterval < 86400) {
        const hh = String(d.getHours()).padStart(2, "0");
        const mm = String(d.getMinutes()).padStart(2, "0");
        const mon = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        label = d.getHours() === 0 && d.getMinutes() === 0 ? mon : `${hh}:${mm}`;
      } else {
        label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      }

      const tickEl = document.createElement("div");
      tickEl.className = "axis-tick";
      tickEl.style.left = pct + "%";
      tickEl.textContent = label;
      axisEl.appendChild(tickEl);

      const tickLine = document.createElement("div");
      tickLine.className = "axis-tick-line";
      tickLine.style.left = pct + "%";
      axisEl.appendChild(tickLine);
    }

    rowsEl.innerHTML = "";

    packedRows.forEach((items) => {
      const hasVisibleItem = items.some(({ start, end }) => {
        const leftPct = toPct(start);
        const rightPct = toPct(end);
        return rightPct >= -1 && leftPct <= 101;
      });
      if (!hasVisibleItem) return;

      const row = document.createElement("div");
      row.className = "timeline-row";

      for (let t = firstTick; t <= viewEnd + tickInterval; t += tickInterval) {
        const pct = toPct(t);
        if (pct < -1 || pct > 101) continue;
        const gl = document.createElement("div");
        gl.className = "grid-line";
        gl.style.left = pct + "%";
        row.appendChild(gl);
      }

      items.forEach((item) => {
        const { start, end, outcome, opponent, durSec, gameUrl, reviewUrl, progressPoints, myResult, oppResult } = item;
        const leftPct = toPct(start);
        const rightPct = toPct(end);
        const widthPct = Math.max(0.3, rightPct - leftPct);

        if (rightPct < -1 || leftPct > 101) return;

        const bar = document.createElement("a");
        bar.className = `game-bar game-bar-${outcome}`;
        bar.style.left = leftPct + "%";
        bar.style.width = widthPct + "%";
        bar.draggable = false;
        bar.href = reviewUrl || gameUrl || "#";
        bar.setAttribute("aria-label", `vs ${opponent} (${outcome}), duration ${fmtSeconds(durSec)}`);

        bar.addEventListener("click", (e) => {
          if (suppressNextBarClick) {
            e.preventDefault();
            e.stopPropagation();
            suppressNextBarClick = false;
            return;
          }
          if (e.shiftKey && gameUrl) {
            e.preventDefault();
            window.open(gameUrl, "_blank", "noopener,noreferrer");
          }
        });

        if (progressPoints && progressPoints.length > 1) {
          bar.appendChild(buildProgressOverlay(progressPoints));
        }

        const barLabel = document.createElement("span");
        barLabel.className = "game-bar-label";
        barLabel.textContent = `vs ${opponent}`;
        bar.appendChild(barLabel);

        bar.addEventListener("mouseenter", (e) =>
          showTooltipAt({ start, end, durSec, outcome, opponent, myResult, oppResult }, e.clientX, e.clientY)
        );
        bar.addEventListener("mousemove", (e) => {
          positionTooltip(tooltip, e.clientX, e.clientY, 14, 14);
        });
        bar.addEventListener("focus", () => {
          const r = bar.getBoundingClientRect();
          showTooltipAt({ start, end, durSec, outcome, opponent, myResult, oppResult }, r.right, r.top);
        });
        bar.addEventListener("blur", () => {
          tooltip.style.display = "none";
        });
        bar.addEventListener("mouseleave", () => {
          if (document.activeElement !== bar) tooltip.style.display = "none";
        });

        row.appendChild(bar);
      });

      rowsEl.appendChild(row);
    });
  }

  function clampView() {
    const minSpan = 3600 * 2; // 2 hours minimum zoom
    const maxSpan = (dataMax - dataMin + 2 * dataPad) * 2;
    if (viewEnd - viewStart < minSpan) {
      const mid = (viewStart + viewEnd) / 2;
      viewStart = mid - minSpan / 2;
      viewEnd = mid + minSpan / 2;
    }
    if (viewEnd - viewStart > maxSpan) {
      const mid = (viewStart + viewEnd) / 2;
      viewStart = mid - maxSpan / 2;
      viewEnd = mid + maxSpan / 2;
    }
  }

  function zoom(factor, pivotTs) {
    const pivot = pivotTs !== undefined ? pivotTs : (viewStart + viewEnd) / 2;
    viewStart = pivot - (pivot - viewStart) * factor;
    viewEnd = pivot + (viewEnd - pivot) * factor;
    clampView();
    render();
  }

  function pan(fraction) {
    const delta = viewSpan() * fraction;
    viewStart += delta;
    viewEnd += delta;
    render();
  }

  function resetView() {
    viewStart = initialViewStart;
    viewEnd = initialViewEnd;
    render();
  }

  addNavButton("←", "Pan left", () => pan(-0.3));
  addNavButton("−", "Zoom out", () => zoom(1.6));
  addNavButton("+", "Zoom in", () => zoom(0.6));
  addNavButton("Reset", "Reset zoom", resetView);
  addNavButton("→", "Pan right", () => pan(+0.3));

  viewport.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      pan(-0.2);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      pan(+0.2);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoom(0.7);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoom(1.4);
    } else if (e.key === "0") {
      e.preventDefault();
      resetView();
    }
  });

  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const frac = (e.clientX - rect.left) / (rect.width || 1);
      const pivotTs = viewStart + frac * viewSpan();
      const factor = e.deltaY > 0 ? 1.25 : 0.8;
      zoom(factor, pivotTs);
    },
    { passive: false }
  );

  // Drag to pan (suppressing accidental link click when pointer actually dragged)
  let dragStartX = null;
  let dragStartViewStart = null;
  let dragStartViewEnd = null;
  let didDrag = false;

  viewport.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    dragStartX = e.clientX;
    dragStartViewStart = viewStart;
    dragStartViewEnd = viewEnd;
    didDrag = false;
    suppressNextBarClick = false;
    viewport.style.cursor = "grabbing";
  });

  function onWindowMouseMove(e) {
    if (dragStartX === null) return;
    const dx = e.clientX - dragStartX;
    if (Math.abs(dx) > DRAG_CLICK_THRESHOLD_PX) {
      didDrag = true;
    }
    const rect = viewport.getBoundingClientRect();
    const span = dragStartViewEnd - dragStartViewStart;
    const delta = -(dx / (rect.width || 1)) * span;
    viewStart = dragStartViewStart + delta;
    viewEnd = dragStartViewEnd + delta;
    render();
  }

  function onWindowMouseUp() {
    if (dragStartX === null) return;
    if (didDrag) {
      suppressNextBarClick = true;
      setTimeout(() => {
        suppressNextBarClick = false;
      }, 0);
    }
    dragStartX = null;
    didDrag = false;
    viewport.style.cursor = "";
  }

  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);

  if (typeof MutationObserver !== "undefined") {
    const cleanupObserver = new MutationObserver(() => {
      if (!chart.contains(viewport)) {
        window.removeEventListener("mousemove", onWindowMouseMove);
        window.removeEventListener("mouseup", onWindowMouseUp);
        cleanupObserver.disconnect();
      }
    });
    cleanupObserver.observe(chart, { childList: true });
  }

  // Touch pan
  let touchStartX = null;
  let touchViewStart = null;
  let touchViewEnd = null;

  viewport.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchViewStart = viewStart;
      touchViewEnd = viewEnd;
    },
    { passive: true }
  );

  viewport.addEventListener(
    "touchmove",
    (e) => {
      if (touchStartX === null || e.touches.length !== 1) return;
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const dx = e.touches[0].clientX - touchStartX;
      const span = touchViewEnd - touchViewStart;
      const delta = -(dx / (rect.width || 1)) * span;
      viewStart = touchViewStart + delta;
      viewEnd = touchViewEnd + delta;
      render();
    },
    { passive: false }
  );

  viewport.addEventListener(
    "touchend",
    () => {
      touchStartX = null;
    },
    { passive: true }
  );

  render();
}

// ── Load games ─────────────────────────────────────────────────────────────
function updateLoadMoreButton() {
  const btn = el("loadMoreBtn");
  if (!btn) return;
  const hasMoreArchives = Boolean(sessionArchives && sessionArchivesLoaded < sessionArchives.length);
  btn.style.display = hasMoreArchives ? "" : "none";
  btn.disabled = false;
  btn.textContent = "Load additional month";
}

function updateStatusText(archivesLoaded) {
  const archiveWord = archivesLoaded === 1 ? "archive" : "archives";
  const dailyCount = sessionGames.filter((g) => g.time_class === "daily" && !isBotGame(g)).length;
  setStatusMessage(
    el("status"),
    `Loaded ${sessionGames.length} games (${dailyCount} daily) from ${archivesLoaded} recent ${archiveWord}.`,
    false
  );
}

async function loadArchivesForUser(username) {
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;

  setStatusMessage(el("status"), "Loading archives...", false);
  el("timelineChart").style.display = "none";
  el("timeline-empty").style.display = "none";
  el("loadMoreBtn").style.display = "none";
  sessionArchives = null;
  sessionGames = [];
  sessionArchivesLoaded = 0;
  sessionUsername = username;

  try {
    const url = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`;
    const res = await fetch(url);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, username, "archives"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;

    const rawArchives = Array.isArray(data.archives) ? data.archives : [];
    const archives = ensureCurrentMonthArchive(rawArchives, username);
    const hasSyntheticCurrentMonth = archives.length > rawArchives.length;
    if (!archives || archives.length === 0) throw new Error("No archives found for user.");

    const { games: loadedGames, archivesLoaded, droppedLatestArchive } = await loadRecentGamesFromArchives(
      archiveFetch,
      archives,
      {
        minGames: MIN_GAMES_TO_LOAD,
        minArchives: MIN_ARCHIVES_TO_LOAD,
        maxArchives: MAX_ARCHIVES_TO_LOAD,
        hasSyntheticCurrentMonth,
        onArchiveLoadStart: (archiveIndex) => {
          if (generation !== sessionGeneration) return;
          setStatusMessage(
            el("status"),
            archiveIndex === 0 ? "Loading latest archive..." : "Loading previous archive...",
            false
          );
        },
      }
    );
    if (generation !== sessionGeneration) return;

    if (droppedLatestArchive) {
      archives.pop();
    }
    if (archives.length === 0) {
      throw new Error("No archives found for user.");
    }

    sessionArchives = archives;
    sessionGames = loadedGames;
    sessionArchivesLoaded = archivesLoaded;

    updateStatusText(archivesLoaded);
    updateLoadMoreButton();
    buildTimeline(sessionGames, username);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    setStatusMessage(el("status"), "Error: " + msg, true);
  } finally {
    if (generation === sessionGeneration && loadBtn) {
      loadBtn.disabled = false;
    }
  }
}

async function loadAdditionalMonth() {
  if (!sessionArchives || sessionArchivesLoaded >= sessionArchives.length) return;
  const generation = sessionGeneration;
  const btn = el("loadMoreBtn");
  btn.disabled = true;
  btn.textContent = "Loading...";
  setStatusMessage(el("status"), "Loading previous archive...", false);

  try {
    const nextIndex = sessionArchives.length - 1 - sessionArchivesLoaded;
    const archiveUrl = sessionArchives[nextIndex];
    const res = await archiveFetch(archiveUrl);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, null, "archive"));
    const monthData = await res.json();
    if (generation !== sessionGeneration) return;
    const monthGames = monthData && Array.isArray(monthData.games) ? monthData.games : [];

    sessionGames = sessionGames.concat(monthGames);
    sessionArchivesLoaded++;

    updateStatusText(sessionArchivesLoaded);
    updateLoadMoreButton();
    buildTimeline(sessionGames, sessionUsername);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    setStatusMessage(el("status"), "Error: " + msg, true);
    updateLoadMoreButton();
  }
}

function initDailyTimelinePage() {
  if (typeof document === "undefined" || !el("loadGamesBtn")) return;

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

  el("loadMoreBtn").addEventListener("click", () => {
    loadAdditionalMonth();
  });

  el("username").addEventListener("keydown", (e) => {
    if (e.key === "Enter") el("loadGamesBtn").click();
  });

  const usernameFromUrl = getUsernameFromUrl();
  syncNavLinks(usernameFromUrl);
  if (usernameFromUrl) {
    el("username").value = usernameFromUrl;
    loadArchivesForUser(usernameFromUrl);
  } else {
    el("username").focus();
  }
}

initDailyTimelinePage();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getDailyMoveProgressPoints,
    packTimelineRows,
    buildTimeline,
    loadArchivesForUser,
    loadAdditionalMonth,
  };
}
