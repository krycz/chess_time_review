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
let sessionOngoingError = null;
let activeTimelineCleanup = null;

const archiveFetch = createCachedArchiveFetch((u) => fetch(u));

function teardownTimeline() {
  if (typeof activeTimelineCleanup === "function") {
    activeTimelineCleanup();
    activeTimelineCleanup = null;
  }
  if (typeof document !== "undefined") {
    const tooltip = el("gameTooltip");
    if (tooltip) tooltip.style.display = "none";
  }
}

// Compute the move-progress curve for a *daily* game: an array of [timeFraction,
// moveFraction] points (each in [0, 1]) where moveFraction tracks completed
// half-moves (plies) as a fraction of total half-moves, over the game's elapsed time.
// Returns null when there isn't enough reliable data.
function getDailyMoveProgressPoints(game, opts) {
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
  const ongoing = isOngoingGame(game);
  const flatMoves = computeDurations(
    parsedMoves,
    initial,
    increment,
    ongoing ? { isOngoingDaily: true } : { isDaily: true }
  );
  if (flatMoves.length === 0) return null;

  // Skip the overlay if more than 20% of moves lack usable duration data.
  const missingCount = flatMoves.filter((m) => !Number.isFinite(m.duration)).length;
  if (missingCount / flatMoves.length > 0.2) return null;

  const durations = flatMoves.map((m) => (Number.isFinite(m.duration) ? Math.max(0, m.duration) : 0));
  const totalDuration = durations.reduce((a, b) => a + b, 0);
  if (totalDuration <= 0) return null;

  let activeFrac = 1;
  if (ongoing && opts && Number.isFinite(opts.start) && Number.isFinite(opts.end) && opts.end > opts.start) {
    const barDuration = opts.end - opts.start;
    const lastActivity = Number.isFinite(game.last_activity) ? game.last_activity : null;
    const movesSpan = lastActivity != null
      ? Math.max(0, Math.min(opts.end, lastActivity) - opts.start)
      : Math.min(barDuration, totalDuration);
    activeFrac = Math.min(1, Math.max(0, movesSpan / barDuration));
    if (activeFrac <= 0) return null;
  }

  const points = [[0, 0]];
  let cumDur = 0;
  durations.forEach((d, i) => {
    cumDur += d;
    points.push([(cumDur / totalDuration) * activeFrac, (i + 1) / flatMoves.length]);
  });
  if (activeFrac < 1) {
    points.push([1, 1]);
  }
  return points;
}

// Generate DST-safe local wall-clock ticks covering [viewStart, viewEnd] (Unix seconds).
function generateTimelineTicks(viewStart, viewEnd) {
  const span = Math.max(1, viewEnd - viewStart);
  const TARGET_TICKS = 9;
  const rawInterval = span / TARGET_TICKS;

  const SUB_DAY_HOURS = [1, 2, 4, 6, 12];
  const DAY_STEPS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365];

  const ticks = [];

  if (rawInterval < 86400) {
    let stepHours = 12;
    for (const h of SUB_DAY_HOURS) {
      if (h * 3600 >= rawInterval) {
        stepHours = h;
        break;
      }
    }
    const cursor = new Date(viewStart * 1000);
    cursor.setMinutes(0, 0, 0);
    cursor.setHours(Math.floor(cursor.getHours() / stepHours) * stepHours);

    let guard = 0;
    while (cursor.getTime() / 1000 <= viewEnd + stepHours * 3600 && guard < 120) {
      guard++;
      const ts = Math.floor(cursor.getTime() / 1000);
      if (ts >= viewStart - stepHours * 3600 && ts <= viewEnd + stepHours * 3600) {
        const hh = String(cursor.getHours()).padStart(2, "0");
        const mm = String(cursor.getMinutes()).padStart(2, "0");
        const mon = cursor.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const label = cursor.getHours() === 0 && cursor.getMinutes() === 0 ? mon : `${hh}:${mm}`;
        ticks.push({ ts, label });
      }
      const prevTs = cursor.getTime();
      cursor.setHours(cursor.getHours() + stepHours);
      if (cursor.getTime() <= prevTs) {
        cursor.setTime(prevTs + stepHours * 3600 * 1000);
      }
    }
    return ticks;
  }

  let stepDays = DAY_STEPS[DAY_STEPS.length - 1];
  for (const d of DAY_STEPS) {
    if (d * 86400 >= rawInterval) {
      stepDays = d;
      break;
    }
  }

  const cursor = new Date(viewStart * 1000);
  cursor.setHours(0, 0, 0, 0);
  // Step back one interval so the first visible tick near viewStart isn't skipped.
  cursor.setDate(cursor.getDate() - stepDays);

  let guard = 0;
  const showYear = span >= 86400 * 300;
  while (cursor.getTime() / 1000 <= viewEnd + stepDays * 86400 && guard < 120) {
    guard++;
    const ts = Math.floor(cursor.getTime() / 1000);
    if (ts >= viewStart - stepDays * 86400 && ts <= viewEnd + stepDays * 86400) {
      const label = cursor.toLocaleDateString(
        undefined,
        showYear ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" }
      );
      ticks.push({ ts, label });
    }
    cursor.setDate(cursor.getDate() + stepDays);
    cursor.setHours(0, 0, 0, 0);
  }
  return ticks;
}

// Pack non-overlapping dated daily games (finished and ongoing) into compact horizontal rows.
function packTimelineRows(games, username, opts) {
  const nowSec = opts && Number.isFinite(opts.nowSec) ? opts.nowSec : Math.floor(Date.now() / 1000);
  const daily = (games || []).filter((g) => g && g.time_class === "daily" && !isBotGame(g));

  const withTimes = daily
    .map((g) => {
      const ongoing = isOngoingGame(g);
      if (ongoing) {
        const start = getGameStartTime(g);
        if (!Number.isFinite(start)) return null;
        const lastActivity = Number.isFinite(g.last_activity) ? g.last_activity : null;
        const end = Math.max(nowSec, lastActivity || 0, start + 1);
        return { game: g, start, end, isOngoing: true, lastActivity };
      }
      const end = getGameEndTime(g);
      if (!Number.isFinite(end)) return null;
      const start = getGameStartTime(g, 86400);
      return { game: g, start, end, isOngoing: false, lastActivity: null };
    })
    .filter((d) => d && Number.isFinite(d.start) && Number.isFinite(d.end) && d.start < d.end);

  const sorted = [...withTimes].sort((a, b) => a.start - b.start);
  const rowEndTimes = [];
  const rowData = [];

  sorted.forEach((d) => {
    const { game, start, end, isOngoing, lastActivity } = d;
    const perspective = getGamePerspective(game, username);
    const outcome = isOngoing ? "ongoing" : getOutcomeClass(game, username);
    const opponent = perspective.opponent;
    const durSec = end - start;
    const gameUrl = getGameUrl(game);
    const reviewUrl = isOngoing ? null : buildGameReviewUrl(game, username);
    const progressPoints = getDailyMoveProgressPoints(game, isOngoing ? { start, end } : undefined);

    let rowIndex = rowEndTimes.findIndex((rowEnd) => rowEnd <= start);
    if (rowIndex === -1) {
      rowIndex = rowEndTimes.length;
      rowEndTimes.push(end);
    } else {
      rowEndTimes[rowIndex] = end;
    }

    rowData.push({
      game,
      start,
      end,
      outcome,
      opponent,
      isMatchedUser: Boolean(perspective.myColor),
      myColor: perspective.myColor,
      isOngoing,
      lastActivity,
      turn: typeof game.turn === "string" ? game.turn : null,
      moveBy: Number.isFinite(game.move_by) ? game.move_by : null,
      durSec,
      gameUrl,
      reviewUrl,
      progressPoints,
      rowIndex,
      myResult: perspective.myResult,
      oppResult: perspective.oppResult,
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
  teardownTimeline();

  const chart = el("timelineChart");
  const emptyMsg = el("timeline-empty");
  const { withTimes, packedRows } = packTimelineRows(games, username);

  if (withTimes.length === 0) {
    chart.innerHTML = "";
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
  const maxSpan = (dataMax - dataMin + 2 * dataPad) * 2;
  const minPanBound = initialViewStart - maxSpan * 0.25;
  const maxPanBound = initialViewEnd + maxSpan * 0.25;

  let viewStart = initialViewStart;
  let viewEnd = initialViewEnd;
  let suppressNextClick = false;
  let rafId = null;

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

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "timeline-body";
  viewport.appendChild(bodyWrap);

  // Single grid-line layer behind all rows (O(ticks) instead of O(rows * ticks))
  const gridLayerEl = document.createElement("div");
  gridLayerEl.className = "timeline-grid";
  gridLayerEl.setAttribute("aria-hidden", "true");
  bodyWrap.appendChild(gridLayerEl);

  const rowsEl = document.createElement("div");
  rowsEl.className = "timeline-rows";
  bodyWrap.appendChild(rowsEl);

  const tooltip = el("gameTooltip");

  function hideTooltip() {
    if (tooltip) tooltip.style.display = "none";
  }

  function showTooltipAt(item, x, y) {
    const {
      start, end, durSec, outcome, opponent, isMatchedUser,
      myResult, oppResult, isOngoing, lastActivity, turn, moveBy, myColor,
    } = item;
    const startLocal = new Date(start * 1000).toLocaleString();
    const durStr = fmtSeconds(durSec);
    const header = isMatchedUser ? `vs ${opponent}` : opponent;

    if (isOngoing) {
      const turnColor = turn === "white" ? "w" : turn === "black" ? "b" : null;
      let turnLine = null;
      if (turnColor) {
        const mover = myColor
          ? (turnColor === myColor ? "Your move" : `${opponent}'s move`)
          : `${turn[0].toUpperCase()}${turn.slice(1)} to move`;
        const vacSuffix = moveBy === 0 ? " (on vacation)" : "";
        turnLine = `Turn: ${mover}${vacSuffix}`;
      }
      tooltip.textContent = [
        header,
        `Started:   ${startLocal}`,
        Number.isFinite(lastActivity) ? `Last move: ${new Date(lastActivity * 1000).toLocaleString()}` : null,
        `Elapsed:   ${durStr}`,
        "In progress ⏳",
        turnLine,
        item.gameUrl ? "Click: open on Chess.com" : null,
      ].filter(Boolean).join("\n");
      positionTooltip(tooltip, x, y, 14, 14);
      return;
    }

    const endLocal = new Date(end * 1000).toLocaleString();
    const outcomeLabel =
      outcome === "win" ? "Win ✅" :
      outcome === "loss" ? "Loss ❌" :
      outcome === "draw" ? "Draw 🤝" : "Unknown ❔";
    const resultMethod = getGameResultMethod(myResult, oppResult, outcome);
    tooltip.textContent = [
      header,
      `Started: ${startLocal}`,
      `Ended:   ${endLocal}`,
      `Duration: ${durStr}`,
      outcomeLabel,
      resultMethod,
      item.reviewUrl ? "Click: review moves · Shift+click: Chess.com" : "Click: open on Chess.com",
    ].filter(Boolean).join("\n");
    positionTooltip(tooltip, x, y, 14, 14);
  }

  // Pre-create row and game-bar DOM nodes once so pan/zoom updates geometry in place without
  // destroying focused links or recreating SVG polylines on every frame.
  const renderedRows = packedRows.map((items) => {
    const rowEl = document.createElement("div");
    rowEl.className = "timeline-row";

    const barEntries = items.map((item) => {
      const { outcome, opponent, isMatchedUser, isOngoing, durSec, gameUrl, reviewUrl, progressPoints } = item;
      const bar = document.createElement("a");
      bar.className = `game-bar game-bar-${outcome}`;
      bar.draggable = false;
      const targetHref = reviewUrl || gameUrl;
      if (targetHref) {
        bar.href = targetHref;
        if (!reviewUrl && gameUrl) {
          bar.target = "_blank";
          bar.rel = "noopener noreferrer";
        }
      }
      const labelText = isMatchedUser ? `vs ${opponent}` : opponent;
      bar.setAttribute(
        "aria-label",
        isOngoing
          ? `${labelText} (ongoing), elapsed ${fmtSeconds(durSec)}${gameUrl ? " — open on Chess.com" : ""}`
          : `${labelText} (${outcome}), duration ${fmtSeconds(durSec)}`
      );

      bar.addEventListener("click", (e) => {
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
      barLabel.textContent = labelText;
      bar.appendChild(barLabel);

      bar.addEventListener("mouseenter", (e) => showTooltipAt(item, e.clientX, e.clientY));
      bar.addEventListener("mousemove", (e) => positionTooltip(tooltip, e.clientX, e.clientY, 14, 14));
      bar.addEventListener("focus", () => {
        const r = bar.getBoundingClientRect();
        const maxW = typeof window !== "undefined" && Number.isFinite(window.innerWidth)
          ? window.innerWidth
          : r.right;
        const anchorX = Math.max(0, Math.min(r.right, maxW));
        showTooltipAt(item, anchorX, r.top);
      });
      bar.addEventListener("blur", hideTooltip);
      bar.addEventListener("mouseleave", () => {
        if (document.activeElement !== bar) hideTooltip();
      });

      rowEl.appendChild(bar);
      return { item, bar };
    });

    rowsEl.appendChild(rowEl);
    return { rowEl, barEntries };
  });

  function render() {
    rafId = null;

    // 1. Axis ticks & single shared vertical grid layer
    const ticks = generateTimelineTicks(viewStart, viewEnd);
    axisEl.innerHTML = "";
    gridLayerEl.innerHTML = "";

    const axisFrag = document.createDocumentFragment();
    const gridFrag = document.createDocumentFragment();

    for (const { ts, label } of ticks) {
      const pct = toPct(ts);
      if (pct < -5 || pct > 105) continue;

      const tickEl = document.createElement("div");
      tickEl.className = "axis-tick";
      tickEl.style.left = pct + "%";
      tickEl.textContent = label;
      axisFrag.appendChild(tickEl);

      const tickLine = document.createElement("div");
      tickLine.className = "axis-tick-line";
      tickLine.style.left = pct + "%";
      axisFrag.appendChild(tickLine);

      if (pct >= -1 && pct <= 101) {
        const gl = document.createElement("div");
        gl.className = "grid-line";
        gl.style.left = pct + "%";
        gridFrag.appendChild(gl);
      }
    }
    axisEl.appendChild(axisFrag);
    gridLayerEl.appendChild(gridFrag);

    // 2. Update cached row & bar geometry in place (preserves focus & avoids SVG churn)
    for (const { rowEl, barEntries } of renderedRows) {
      let rowVisible = false;
      for (const { item, bar } of barEntries) {
        const leftPct = toPct(item.start);
        const rightPct = toPct(item.end);
        const isVisible = rightPct >= -1 && leftPct <= 101;
        if (!isVisible) {
          bar.style.display = "none";
          continue;
        }
        rowVisible = true;
        const widthPct = Math.max(0.3, rightPct - leftPct);
        bar.style.display = "";
        bar.style.left = leftPct + "%";
        bar.style.width = widthPct + "%";
      }
      rowEl.style.display = rowVisible ? "" : "none";
    }
  }

  function scheduleRender() {
    if (typeof requestAnimationFrame !== "function") {
      render();
      return;
    }
    if (rafId == null) {
      rafId = requestAnimationFrame(render);
    }
  }

  function clampView() {
    const minSpan = 3600 * 2; // 2 hours minimum zoom
    let span = viewEnd - viewStart;
    if (span < minSpan) {
      const mid = (viewStart + viewEnd) / 2;
      viewStart = mid - minSpan / 2;
      viewEnd = mid + minSpan / 2;
      span = minSpan;
    }
    if (span > maxSpan) {
      const mid = (viewStart + viewEnd) / 2;
      viewStart = mid - maxSpan / 2;
      viewEnd = mid + maxSpan / 2;
      span = maxSpan;
    }
    if (viewStart < minPanBound) {
      viewStart = minPanBound;
      viewEnd = Math.min(maxPanBound, viewStart + span);
    }
    if (viewEnd > maxPanBound) {
      viewEnd = maxPanBound;
      viewStart = Math.max(minPanBound, viewEnd - span);
    }
  }

  function zoom(factor, pivotTs) {
    hideTooltip();
    const pivot = pivotTs !== undefined ? pivotTs : (viewStart + viewEnd) / 2;
    viewStart = pivot - (pivot - viewStart) * factor;
    viewEnd = pivot + (viewEnd - pivot) * factor;
    clampView();
    scheduleRender();
  }

  function pan(fraction) {
    hideTooltip();
    const delta = viewSpan() * fraction;
    viewStart += delta;
    viewEnd += delta;
    clampView();
    scheduleRender();
  }

  function resetView() {
    hideTooltip();
    viewStart = initialViewStart;
    viewEnd = initialViewEnd;
    scheduleRender();
  }

  addNavButton("←", "Pan left", () => pan(-0.3));
  addNavButton("−", "Zoom out", () => zoom(1.6));
  addNavButton("+", "Zoom in", () => zoom(0.6));
  addNavButton("Reset", "Reset zoom", resetView);
  addNavButton("→", "Pan right", () => pan(+0.3));

  viewport.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideTooltip();
      return;
    }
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

  // Cancel clicks on bars in the capture phase immediately after a real drag.
  viewport.addEventListener(
    "click",
    (e) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
      }
    },
    true
  );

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

  // Drag to pan — ignores <= DRAG_CLICK_THRESHOLD_PX jitter so clicking links works reliably.
  let dragStartX = null;
  let dragStartViewStart = null;
  let dragStartViewEnd = null;
  let dragViewportWidth = 1;
  let didDrag = false;

  viewport.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    dragStartX = e.clientX;
    dragStartViewStart = viewStart;
    dragStartViewEnd = viewEnd;
    dragViewportWidth = viewport.getBoundingClientRect().width || 1;
    didDrag = false;
    suppressNextClick = false;
  });

  function endMouseDrag() {
    if (dragStartX === null) return;
    if (didDrag) {
      suppressNextClick = true;
    }
    dragStartX = null;
    didDrag = false;
    viewport.style.cursor = "";
  }

  function onWindowMouseMove(e) {
    if (dragStartX === null) return;
    if (typeof e.buttons === "number" && e.buttons === 0) {
      endMouseDrag();
      return;
    }
    const dx = e.clientX - dragStartX;
    if (!didDrag) {
      if (Math.abs(dx) <= DRAG_CLICK_THRESHOLD_PX) return;
      didDrag = true;
      viewport.style.cursor = "grabbing";
      hideTooltip();
    }
    const span = dragStartViewEnd - dragStartViewStart;
    const delta = -(dx / dragViewportWidth) * span;
    viewStart = dragStartViewStart + delta;
    viewEnd = dragStartViewEnd + delta;
    clampView();
    scheduleRender();
  }

  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", endMouseDrag);
  window.addEventListener("blur", endMouseDrag);

  // Touch pan — respects drag threshold so tapping bars on touch devices opens cleanly.
  let touchStartX = null;
  let touchViewStart = null;
  let touchViewEnd = null;
  let touchViewportWidth = 1;
  let touchDidDrag = false;

  viewport.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchViewStart = viewStart;
      touchViewEnd = viewEnd;
      touchViewportWidth = viewport.getBoundingClientRect().width || 1;
      touchDidDrag = false;
      suppressNextClick = false;
    },
    { passive: true }
  );

  viewport.addEventListener(
    "touchmove",
    (e) => {
      if (touchStartX === null || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - touchStartX;
      if (!touchDidDrag) {
        if (Math.abs(dx) <= DRAG_CLICK_THRESHOLD_PX) return;
        touchDidDrag = true;
        hideTooltip();
      }
      e.preventDefault();
      const span = touchViewEnd - touchViewStart;
      const delta = -(dx / touchViewportWidth) * span;
      viewStart = touchViewStart + delta;
      viewEnd = touchViewEnd + delta;
      clampView();
      scheduleRender();
    },
    { passive: false }
  );

  function endTouchDrag() {
    if (touchDidDrag) {
      suppressNextClick = true;
    }
    touchStartX = null;
    touchDidDrag = false;
  }

  viewport.addEventListener("touchend", endTouchDrag, { passive: true });
  viewport.addEventListener("touchcancel", endTouchDrag, { passive: true });

  activeTimelineCleanup = () => {
    window.removeEventListener("mousemove", onWindowMouseMove);
    window.removeEventListener("mouseup", endMouseDrag);
    window.removeEventListener("blur", endMouseDrag);
    if (rafId != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    hideTooltip();
  };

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
  const dailyGames = sessionGames.filter((g) => g.time_class === "daily" && !isBotGame(g));
  const ongoingCount = dailyGames.filter((g) => isOngoingGame(g)).length;
  const ongoingNote =
    sessionOngoingError === "rate_limited"
      ? " (ongoing daily games skipped: rate limited)"
      : sessionOngoingError
        ? " (ongoing daily games unavailable)"
        : "";
  if (ongoingCount > 0) {
    if (archivesLoaded > 0) {
      setStatusMessage(
        el("status"),
        `Loaded ${sessionGames.length} games (${dailyGames.length} daily, ${ongoingCount} ongoing) from ${archivesLoaded} recent ${archiveWord}${ongoingNote}.`,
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
    `Loaded ${sessionGames.length} games (${dailyGames.length} daily) from ${archivesLoaded} recent ${archiveWord}${ongoingNote}.`,
    false
  );
}

async function loadArchivesForUser(username) {
  const cleanUser = (username || "").trim();
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;

  teardownTimeline();
  setStatusMessage(el("status"), "Loading archives...", false);
  el("timelineChart").innerHTML = "";
  el("timelineChart").style.display = "none";
  el("timeline-empty").style.display = "none";
  el("loadMoreBtn").style.display = "none";
  sessionArchives = null;
  sessionGames = [];
  sessionArchivesLoaded = 0;
  sessionOngoingError = null;
  sessionUsername = cleanUser;

  try {
    const url = `https://api.chess.com/pub/player/${encodeURIComponent(cleanUser.toLowerCase())}/games/archives`;
    const res = await fetch(url);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, cleanUser, "archives"));
    const data = await res.json();
    if (generation !== sessionGeneration) return;

    const rawArchives = Array.isArray(data.archives) ? data.archives : [];
    const archives = ensureCurrentMonthArchive(rawArchives, cleanUser);
    const hasSyntheticCurrentMonth = archives.length > rawArchives.length;

    let loadedGames = [];
    let archivesLoaded = 0;
    let droppedLatestArchive = false;
    let failedArchives = [];
    let rateLimited = false;

    if (archives && archives.length > 0) {
      const loaded = await loadRecentGamesFromArchives(archiveFetch, archives, {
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
      });
      if (generation !== sessionGeneration) return;
      loadedGames = loaded.games;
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

    const mergedGames = mergeGamesWithOngoing(loadedGames, ongoingGames);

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

    updateStatusText(archivesLoaded);
    updateLoadMoreButton();
    buildTimeline(sessionGames, cleanUser);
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

    const existingArchived = sessionGames.filter((g) => !isOngoingGame(g));
    const existingOngoing = sessionGames.filter((g) => isOngoingGame(g));
    sessionGames = mergeGamesWithOngoing(existingArchived.concat(monthGames), existingOngoing);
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
    generateTimelineTicks,
    packTimelineRows,
    buildTimeline,
    teardownTimeline,
    loadArchivesForUser,
    loadAdditionalMonth,
  };
}
