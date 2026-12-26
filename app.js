// Main application logic for Move-Time Visualizer (index.html)

let currentGame = null;
let flatMoves = [];
let precomputedGame = null; // { initialFen, boards, plies, desyncedAt }
let initialTimeSeconds = null;
let allLoadedGames = [];
let filteredGameList = [];
let selectedMoveIndex = -1;
let userColor = "w";
let displayOrientation = "w";

let sessionArchives = null; // oldest -> newest
let sessionArchivesLoaded = 0;
let sessionUsername = "";
let sessionGeneration = 0;
let pendingDeepLinkGameId = "";

const MIN_GAMES_TO_LOAD = 6;
const MAX_ARCHIVES_TO_LOAD = 4; // current month + up to 3 previous months
const MAX_DEEP_LINK_EXTRA_ARCHIVES = 8; // search up to 12 total archives on initial deep-link load

const archiveFetch = createCachedArchiveFetch((u) => fetch(u));

function formatGameSelectDate(endTime) {
  if (!endTime) return "";
  const d = new Date(endTime * 1000);
  const month = d.getMonth() + 1;
  const day = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  return `${month}/${day} ${hours}:${minutes}`;
}

function isShowAfterMoveEnabled() {
  const cb = typeof document !== "undefined" ? el("showAfterMoveCheckbox") : null;
  return cb ? Boolean(cb.checked) : false;
}

function getMaxStepIndex() {
  if (flatMoves.length === 0) return -1;
  // In "after move" mode, index `flatMoves.length - 1` already shows the final position.
  // In "before move" mode, allow one extra index (`flatMoves.length`) so users can reach the final checkmate/end position.
  return isShowAfterMoveEnabled() ? flatMoves.length - 1 : flatMoves.length;
}

function getMinStepIndex() {
  if (flatMoves.length === 0) return -1;
  // In "after move" mode, index -1 represents the starting board before move 1.
  // In "before move" mode, index 0 already shows the starting board before move 1.
  return isShowAfterMoveEnabled() ? -1 : 0;
}

// Precompute N+1 board snapshots and move coordinates once per selected game so stepping moves is O(1).
// When a move lacks %clk, that side's clock is marked null (unknown) rather than reusing stale time.
// Stops advancing moves if FEN loading fails or a variant/illegal move cannot be applied.
function precomputeGamePositions(ChessCtor, pgn, moves, initTimeSec) {
  if (typeof ChessCtor !== "function") return null;
  const chess = new ChessCtor();
  const fen = getPgnTag(pgn || "", "FEN");
  if (fen && !chess.load(fen)) {
    return null;
  }

  const initialFen = chess.fen();
  const boards = [chess.board()];
  const plies = [];

  let clockW = initTimeSec == null ? null : initTimeSec;
  let clockB = initTimeSec == null ? null : initTimeSec;
  let desyncedAt = -1;

  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    const fenBefore = chess.fen();
    const clockBefore = { w: clockW, b: clockB };

    let moveObj = null;
    if (desyncedAt === -1 && mv && mv.san) {
      moveObj = chess.move(mv.san, { sloppy: true });
      if (!moveObj) {
        const clean = mv.san.replace(/[+#?!]+/g, "");
        moveObj = chess.move(clean, { sloppy: true });
      }
      if (!moveObj) {
        desyncedAt = i;
      }
    }

    if (mv) {
      if (mv.color === "w") {
        clockW = mv.clkAfter != null ? mv.clkAfter : null;
      } else if (mv.color === "b") {
        clockB = mv.clkAfter != null ? mv.clkAfter : null;
      }
    }

    const fenAfter = chess.fen();
    const boardAfter = moveObj ? chess.board() : boards[boards.length - 1];
    boards.push(boardAfter);
    const clockAfter = { w: clockW, b: clockB };

    plies.push({
      fenBefore,
      fenAfter,
      boardBefore: boards[i],
      boardAfter: boards[i + 1],
      from: moveObj ? moveObj.from : null,
      to: moveObj ? moveObj.to : null,
      clockBefore,
      clockAfter,
    });
  }

  return { initialFen, initialBoard: boards[0], boards, plies, desyncedAt };
}

function buildPlayerInfoForClocks(clocks) {
  const perspective = getGamePerspective(currentGame, sessionUsername || (el("username") && el("username").value));
  const isDaily = Boolean(currentGame && currentGame.time_class === "daily");
  const isBullet = Boolean(currentGame && currentGame.time_class === "bullet");
  const lowThreshold = isBullet ? 10 : 30;
  const hasAnyClock = flatMoves.some((m) => m.clkAfter != null);
  return {
    w: {
      name: perspective.white,
      rating: perspective.whiteRating,
      clockSec: clocks ? clocks.w : null,
      hideClock: isDaily,
      showUnknownClock: !isDaily && hasAnyClock,
      lowClockThreshold: lowThreshold,
    },
    b: {
      name: perspective.black,
      rating: perspective.blackRating,
      clockSec: clocks ? clocks.b : null,
      hideClock: isDaily,
      showUnknownClock: !isDaily && hasAnyClock,
      lowClockThreshold: lowThreshold,
    },
  };
}

// Render moves list once per game using roving tabindex (active row 0, others -1) so
// keyboard users don't have to Tab through 100+ rows to reach board controls.
function renderMovesList(moves) {
  const container = el("movesList");
  if (!container) return;
  container.innerHTML = "";
  if (!moves || moves.length === 0) {
    container.removeAttribute("role");
    container.textContent = "No move data found.";
    return;
  }
  container.setAttribute("role", "listbox");
  container.setAttribute("aria-label", "Moves and durations");

  const maxDur = moves.reduce((m, x) => (x.duration != null && x.duration > m) ? x.duration : m, 0);
  const frag = document.createDocumentFragment();
  const focusIdx = selectedMoveIndex >= 0 && selectedMoveIndex < moves.length ? selectedMoveIndex : 0;

  moves.forEach((mv, idx) => {
    const row = document.createElement("div");
    row.className = "move-row";
    const isUserMove = mv.color === userColor;
    row.classList.add(isUserMove ? "move-row-user" : "move-row-opponent");
    const isSelected = idx === selectedMoveIndex;
    if (isSelected) row.classList.add("active");
    row.dataset.plyIndex = mv.index;
    row.dataset.moveListIndex = idx;

    const num = document.createElement("div");
    num.className = "move-number small";
    const moveNo = mv.moveNumber || Math.floor(idx / 2) + 1;
    num.textContent = moveNo + (mv.color === "w" ? "." : "…");

    const san = document.createElement("div");
    san.className = "move-san";
    san.textContent = mv.san;

    const barWrap = document.createElement("div");
    barWrap.className = "bar-wrap";
    if (mv.duration == null || isNaN(mv.duration)) {
      const emptyBar = document.createElement("div");
      emptyBar.className = "bar-empty";
      barWrap.appendChild(emptyBar);
    } else {
      const widthPercent = durationToBarPercent(mv.duration, maxDur, {
        minPercent: 2,
        maxPercent: 100,
        fallbackPercent: 15,
      });
      const bar = document.createElement("div");
      bar.className = "bar";
      bar.style.width = widthPercent + "%";
      barWrap.appendChild(bar);
    }

    const t = document.createElement("div");
    t.className = "move-time small";
    t.textContent = mv.duration == null ? "-" : fmtSeconds(mv.duration);

    row.appendChild(num);
    row.appendChild(san);
    row.appendChild(barWrap);
    row.appendChild(t);

    row.setAttribute("role", "option");
    row.setAttribute("tabindex", idx === focusIdx ? "0" : "-1");
    row.setAttribute("aria-selected", isSelected ? "true" : "false");
    row.addEventListener("click", () => setSelectedMoveIndex(idx));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setSelectedMoveIndex(idx);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = Math.min(moves.length - 1, idx + 1);
        setSelectedMoveIndex(nextIdx, { focusRow: true });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prevIdx = Math.max(0, idx - 1);
        setSelectedMoveIndex(prevIdx, { focusRow: true });
      }
    });
    frag.appendChild(row);
  });

  container.appendChild(frag);
}

function updateActiveMoveRow(opts) {
  const container = el("movesList");
  if (!container) return;
  const rows = container.querySelectorAll(".move-row");
  if (!rows.length) return;
  const focusIdx = selectedMoveIndex >= rows.length
    ? rows.length - 1
    : (selectedMoveIndex >= 0 ? selectedMoveIndex : 0);
  let activeRow = null;
  rows.forEach((row, idx) => {
    const isActive = idx === selectedMoveIndex;
    row.classList.toggle("active", isActive);
    row.setAttribute("aria-selected", isActive ? "true" : "false");
    row.setAttribute("tabindex", idx === focusIdx ? "0" : "-1");
    if (isActive) activeRow = row;
  });
  const scrollTargetRow = activeRow || rows[focusIdx] || null;
  if (scrollTargetRow) {
    scrollMoveRowIntoListView(container, scrollTargetRow);
  }
  if (activeRow && opts && opts.focusRow && typeof activeRow.focus === "function") {
    activeRow.focus();
  }
}

function canFrameCurrentGame() {
  return (
    flatMoves.length > 0 &&
    (!precomputedGame || precomputedGame.desyncedAt < 0) &&
    (typeof Chess === "undefined" || Boolean(precomputedGame))
  );
}

function isMobileViewerViewport() {
  if (
    typeof window === "undefined" ||
    !Number.isFinite(window.innerWidth) ||
    !Number.isFinite(window.innerHeight)
  ) {
    return false;
  }
  return window.innerWidth <= 900 || (window.innerWidth <= 1024 && window.innerHeight <= 520);
}

function getPreferredScrollBehavior() {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mql && mql.matches) return "auto";
  }
  return "smooth";
}

function frameViewerStageOnMobile() {
  if (!isMobileViewerViewport() || typeof window.scrollTo !== "function") {
    return;
  }
  const stage = el("viewerStage");
  if (!stage || typeof stage.getBoundingClientRect !== "function") return;
  const stageRect = stage.getBoundingClientRect();
  if (!stageRect || !(stageRect.height > 0)) return;

  const vh = window.innerHeight;
  const margin = 8;
  const currentScrollY = Number.isFinite(window.scrollY)
    ? window.scrollY
    : (window.pageYOffset || 0);

  if (stageRect.top >= 0 && stageRect.bottom <= vh) {
    return;
  }

  const behavior = getPreferredScrollBehavior();
  const selectEl = el("gamesSelect");
  const selectRect = selectEl && typeof selectEl.getBoundingClientRect === "function"
    ? selectEl.getBoundingClientRect()
    : null;
  if (
    selectRect &&
    selectRect.height > 0 &&
    stageRect.bottom - selectRect.top + margin * 2 <= vh
  ) {
    const targetY = Math.max(0, currentScrollY + selectRect.top - margin);
    window.scrollTo({ top: targetY, behavior });
    return;
  }

  const targetY = Math.max(0, currentScrollY + stageRect.top - margin);
  window.scrollTo({ top: targetY, behavior });
}

function renderGameStatsCard() {
  const card = el("gameStatsCard");
  if (!card) return;
  card.innerHTML = "";

  if (!currentGame || !flatMoves || flatMoves.length === 0) {
    card.style.display = "none";
    return;
  }

  const isDaily = currentGame.time_class === "daily";
  const troubleThresholdSec = currentGame.time_class === "bullet" ? 10 : 30;
  const stats = computeGameTimeStats(flatMoves, { isDaily, troubleThresholdSec });
  if (stats.w.timedMoveCount === 0 && stats.b.timedMoveCount === 0) {
    card.style.display = "none";
    return;
  }

  const perspective = getGamePerspective(currentGame, sessionUsername || (el("username") && el("username").value));
  const colorOrder = userColor === "b" ? ["b", "w"] : ["w", "b"];

  for (const color of colorOrder) {
    const sideStats = stats[color];
    const sideDiv = document.createElement("div");
    sideDiv.className = "stats-side";
    if (color === userColor) sideDiv.classList.add("stats-side-user");

    const title = document.createElement("div");
    title.className = "stats-side-title";
    const name = color === "w" ? perspective.white : perspective.black;
    const emoji = getColorPieceEmoji(color);
    const estBadge = sideStats.isEstimated ? " (est.)" : "";
    title.textContent = `${emoji} ${name}${estBadge}`;
    sideDiv.appendChild(title);

    const metrics = document.createElement("div");
    metrics.className = "stats-metrics";

    if (sideStats.totalTime != null) {
      const totalSpan = document.createElement("span");
      const partialNote = sideStats.isIncomplete
        ? ` (${sideStats.timedMoveCount}/${sideStats.moveCount} timed)`
        : "";
      totalSpan.textContent = `Total: ${fmtSeconds(sideStats.totalTime)}${partialNote}`;
      metrics.appendChild(totalSpan);
    }

    if (sideStats.avgTime != null) {
      const avgSpan = document.createElement("span");
      avgSpan.textContent = `Avg: ${fmtSeconds(sideStats.avgTime)}/mv`;
      metrics.appendChild(avgSpan);
    }

    if (sideStats.longestMove) {
      const longestWrap = document.createElement("span");
      longestWrap.textContent = "Longest: ";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "longest-move-btn";
      const mv = sideStats.longestMove;
      const moveNo = mv.moveNumber || Math.floor(mv.index / 2) + 1;
      const prefix = mv.color === "w" ? `${moveNo}.` : `${moveNo}…`;
      btn.textContent = `${prefix} ${mv.san} (${fmtSeconds(mv.duration)})`;
      btn.addEventListener("click", () => {
        setSelectedMoveIndex(mv.index);
        frameViewerStageOnMobile();
      });
      longestWrap.appendChild(btn);
      metrics.appendChild(longestWrap);
    }

    if (sideStats.timeTroubleMoves > 0) {
      const troubleSpan = document.createElement("span");
      troubleSpan.className = "stats-trouble";
      const mvWord = sideStats.timeTroubleMoves === 1 ? "move" : "moves";
      troubleSpan.textContent = `⏱ ${sideStats.timeTroubleMoves} ${mvWord} ≤${troubleThresholdSec}s`;
      metrics.appendChild(troubleSpan);
    }

    sideDiv.appendChild(metrics);
    card.appendChild(sideDiv);
  }

  card.style.display = "grid";
}

function updateMoveNavigation() {
  const hasMoves = flatMoves.length > 0;
  const minIdx = getMinStepIndex();
  const maxIdx = getMaxStepIndex();
  const firstBtn = el("firstMoveBtn");
  const prevBtn = el("prevMoveBtn");
  const nextBtn = el("nextMoveBtn");
  const lastBtn = el("lastMoveBtn");

  const activeBefore = typeof document !== "undefined" ? document.activeElement : null;
  const atStart = !hasMoves || selectedMoveIndex <= minIdx;
  const atEnd = !hasMoves || selectedMoveIndex >= maxIdx;

  if (firstBtn) firstBtn.disabled = atStart;
  if (prevBtn) prevBtn.disabled = atStart;
  if (nextBtn) nextBtn.disabled = atEnd;
  if (lastBtn) lastBtn.disabled = atEnd;

  // Keep keyboard focus from dropping to <body> when a focused navigation button becomes disabled at a boundary.
  if (activeBefore && activeBefore.disabled) {
    if ((activeBefore === prevBtn || activeBefore === firstBtn) && nextBtn && !nextBtn.disabled) {
      nextBtn.focus();
    } else if ((activeBefore === nextBtn || activeBefore === lastBtn) && prevBtn && !prevBtn.disabled) {
      prevBtn.focus();
    }
  }
}

function scrollMoveRowIntoListView(container, row) {
  if (!container || !row) return;
  const containerHeight = container.clientHeight || 0;
  if (containerHeight <= 0) return;
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const currentScrollTop = container.scrollTop || 0;
  const rowTop = rowRect.top - containerRect.top + currentScrollTop;
  const rowBottom = rowTop + rowRect.height;
  const pad = Math.min(rowRect.height * 0.75, containerHeight * 0.2);
  const viewTop = currentScrollTop;
  const viewBottom = viewTop + containerHeight;

  if (rowTop - pad < viewTop) {
    container.scrollTop = Math.max(0, rowTop - pad);
    return;
  }

  if (rowBottom + pad > viewBottom) {
    container.scrollTop = rowBottom + pad - containerHeight;
  }
}

function drawInitialBoard() {
  const svgEl = el("svgOverlay");
  if (typeof Chess === "undefined") {
    const boardEl = el("board");
    if (boardEl) boardEl.innerHTML = "";
    if (svgEl) svgEl.innerHTML = "";
    clearPlayerBars();
    return;
  }
  const initBoard = precomputedGame ? precomputedGame.initialBoard : new Chess().board();
  const initClocks = { w: initialTimeSeconds, b: initialTimeSeconds };
  drawBoard(initBoard, displayOrientation, {
    initialBoard: initBoard,
    playerInfo: currentGame ? buildPlayerInfoForClocks(initClocks) : {},
  });
  highlightSquares(null, null);
  if (svgEl) svgEl.innerHTML = "";
}

function renderBoardForCurrentSelection() {
  const svgEl = el("svgOverlay");
  if (!currentGame || !precomputedGame || flatMoves.length === 0) {
    drawInitialBoard();
    return;
  }

  const showAfter = isShowAfterMoveEnabled();

  if (selectedMoveIndex < 0) {
    drawInitialBoard();
    return;
  }

  // Final position step in "before move" mode (`selectedMoveIndex === flatMoves.length`)
  if (!showAfter && selectedMoveIndex >= precomputedGame.plies.length) {
    const lastPly = precomputedGame.plies[precomputedGame.plies.length - 1];
    drawBoard(lastPly.boardAfter, displayOrientation, {
      initialBoard: precomputedGame.initialBoard,
      playerInfo: buildPlayerInfoForClocks(lastPly.clockAfter),
    });
    if (lastPly.from && lastPly.to) {
      drawArrow(lastPly.from, lastPly.to);
    } else {
      highlightSquares(null, null);
      if (svgEl) svgEl.innerHTML = "";
    }
    return;
  }

  const plyData = precomputedGame.plies[selectedMoveIndex];
  if (!plyData) {
    drawInitialBoard();
    return;
  }

  const boardState = showAfter ? plyData.boardAfter : plyData.boardBefore;
  const clocks = showAfter ? plyData.clockAfter : plyData.clockBefore;

  drawBoard(boardState, displayOrientation, {
    initialBoard: precomputedGame.initialBoard,
    playerInfo: buildPlayerInfoForClocks(clocks),
  });

  if (plyData.from && plyData.to) {
    drawArrow(plyData.from, plyData.to);
  } else {
    highlightSquares(null, null);
    if (svgEl) svgEl.innerHTML = "";
  }
}

function renderSelectedMove(opts) {
  updateActiveMoveRow(opts);
  updateMoveNavigation();
  renderBoardForCurrentSelection();
}

function setSelectedMoveIndex(index, opts) {
  if (flatMoves.length === 0) {
    selectedMoveIndex = -1;
    renderSelectedMove(opts);
    return;
  }
  const minIdx = getMinStepIndex();
  const maxIdx = getMaxStepIndex();
  selectedMoveIndex = Math.max(minIdx, Math.min(index, maxIdx));
  renderSelectedMove(opts);
}

function updateLoadMoreButton() {
  const btn = el("loadMoreBtn");
  if (!btn) return;
  const hasMore = Boolean(sessionArchives && sessionArchivesLoaded < sessionArchives.length);
  btn.style.display = hasMore ? "" : "none";
  btn.disabled = false;
  btn.textContent = "Load older games";
}

function updateOpenGameLink() {
  const link = el("openGameLink");
  if (!link) return;
  const url = currentGame ? getGameUrl(currentGame) : null;
  if (url) {
    link.href = url;
    link.style.display = "";
  } else {
    link.removeAttribute("href");
    link.style.display = "none";
  }
}

function clearCurrentGameDisplay() {
  currentGame = null;
  flatMoves = [];
  precomputedGame = null;
  initialTimeSeconds = null;
  selectedMoveIndex = -1;
  displayOrientation = "w";
  renderMovesList(flatMoves);
  renderGameStatsCard();
  updateOpenGameLink();
  updateMoveNavigation();
  drawInitialBoard();
}

function resetGamesSelect(placeholderText, disabled) {
  filteredGameList = [];
  const select = el("gamesSelect");
  if (!select) return;
  select.innerHTML = "";
  const opt = document.createElement("option");
  opt.value = "";
  opt.textContent = placeholderText;
  select.appendChild(opt);
  select.disabled = Boolean(disabled);
}

function updateArchiveStatusText() {
  if (!sessionArchives) return;
  const archiveWord = sessionArchivesLoaded === 1 ? "archive" : "archives";
  setStatusMessage(
    el("status"),
    `Loaded ${allLoadedGames.length} games from ${sessionArchivesLoaded} recent ${archiveWord}.`,
    false
  );
}

function applyFiltersAndPopulateSelect(opts) {
  const options = opts || {};
  const preserveCurrent = Boolean(options.preserveCurrent && currentGame);
  const allowDeepLinkSelect = Boolean(options.allowDeepLinkSelect && pendingDeepLinkGameId);
  const timeClassEl = el("timeClassFilter");
  const hideBotsEl = el("hideBotsCheckbox");
  const timeClassVal = timeClassEl ? timeClassEl.value : "all";
  const hideBots = hideBotsEl ? Boolean(hideBotsEl.checked) : false;

  filteredGameList = allLoadedGames.filter((g) => {
    if (timeClassVal !== "all" && g.time_class !== timeClassVal) return false;
    if (hideBots && isBotGame(g)) return false;
    return true;
  });

  // Relax filters only when an archive load explicitly located the pending deep-linked game.
  if (allowDeepLinkSelect) {
    const inFiltered = filteredGameList.some((g) => matchesGameId(g, pendingDeepLinkGameId));
    if (!inFiltered && allLoadedGames.some((g) => matchesGameId(g, pendingDeepLinkGameId))) {
      if (timeClassEl) timeClassEl.value = "all";
      if (hideBotsEl) hideBotsEl.checked = false;
      filteredGameList = allLoadedGames.slice();
    }
  }

  const select = el("gamesSelect");
  select.innerHTML = "";
  select.disabled = false;

  if (filteredGameList.length === 0) {
    resetGamesSelect(
      allLoadedGames.length === 0
        ? "No games found in recent archives"
        : "No games match the current filter",
      false
    );
    clearCurrentGameDisplay();
    return;
  }

  const frag = document.createDocumentFragment();
  filteredGameList.forEach((g, i) => {
    const opt = document.createElement("option");
    const perspective = getGamePerspective(g, sessionUsername);
    const when = formatGameSelectDate(g.end_time);
    const typeLabel = getGameTypeLabel(g);
    const colorEmoji = getColorPieceEmoji(perspective.myColor);
    const outcomeEmoji = getOutcomeEmoji(g, perspective.myColor);
    opt.value = String(i);
    const labelParts = [`${colorEmoji} ${perspective.opponent}`, typeLabel, outcomeEmoji];
    if (when) labelParts.unshift(when);
    opt.textContent = labelParts.join(" — ");
    frag.appendChild(opt);
  });
  select.appendChild(frag);

  let targetIdx = 0;
  let preserveUrlGameParam = false;

  if (allowDeepLinkSelect) {
    const deepIdx = filteredGameList.findIndex((g) => matchesGameId(g, pendingDeepLinkGameId));
    if (deepIdx >= 0) {
      targetIdx = deepIdx;
      pendingDeepLinkGameId = "";
    } else {
      // Requested game was not found yet; preserve `?game=...` in URL so user can click "Load older games".
      preserveUrlGameParam = true;
    }
  } else if (preserveCurrent) {
    const curId = getGameId(currentGame);
    const existingIdx = filteredGameList.findIndex((g) => g === currentGame || (curId && matchesGameId(g, curId)));
    if (existingIdx >= 0) targetIdx = existingIdx;
  }

  select.value = String(targetIdx);
  if (!preserveCurrent || filteredGameList[targetIdx] !== currentGame) {
    onGameSelectChange({ preserveUrlGameParam });
  }
}

async function loadArchivesForUser(username) {
  const cleanUser = (username || "").trim();
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;

  setStatusMessage(el("status"), "Loading archives...", false);
  if (el("loadMoreBtn")) el("loadMoreBtn").style.display = "none";

  sessionArchives = null;
  sessionArchivesLoaded = 0;
  sessionUsername = cleanUser;
  allLoadedGames = [];
  resetGamesSelect("Loading games...", true);
  clearCurrentGameDisplay();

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
    if (archives.length === 0) throw new Error("No archives found for user.");

    const { games: loadedGames, archivesLoaded, droppedLatestArchive, failedArchives, rateLimited } =
      await loadRecentGamesFromArchives(archiveFetch, archives, {
        minGames: MIN_GAMES_TO_LOAD,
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

    if (droppedLatestArchive) {
      archives.pop();
    }
    if (rateLimited && loadedGames.length === 0) {
      throw new Error(formatChessApiError(429, cleanUser, "archives"));
    }
    if (archives.length === 0) {
      throw new Error("No archives found for user.");
    }
    if (failedArchives.length > 0 && loadedGames.length === 0 && archivesLoaded === failedArchives.length) {
      const firstStatus = failedArchives[0].status;
      throw new Error(
        firstStatus
          ? formatChessApiError(firstStatus, null, "archives")
          : "Network error while loading archives."
      );
    }

    sessionArchives = archives;
    sessionArchivesLoaded = archivesLoaded;
    allLoadedGames = loadedGames.slice().sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

    let deepLinkSearchError = null;
    if (pendingDeepLinkGameId) {
      let extraSearched = 0;
      while (
        !allLoadedGames.some((g) => matchesGameId(g, pendingDeepLinkGameId)) &&
        sessionArchivesLoaded < sessionArchives.length &&
        extraSearched < MAX_DEEP_LINK_EXTRA_ARCHIVES
      ) {
        setStatusMessage(el("status"), "Searching older archives for linked game...", false);
        const nextUrl = sessionArchives[sessionArchives.length - 1 - sessionArchivesLoaded];
        try {
          const extraRes = await archiveFetch(nextUrl);
          if (generation !== sessionGeneration) return;
          if (!extraRes || !extraRes.ok) {
            deepLinkSearchError = formatChessApiError(
              extraRes ? extraRes.status : 0,
              null,
              "archive"
            );
            break;
          }
          const extraData = await extraRes.json();
          if (generation !== sessionGeneration) return;
          const extraGames = extraData && Array.isArray(extraData.games) ? extraData.games : [];
          allLoadedGames = allLoadedGames.concat(extraGames);
          sessionArchivesLoaded++;
          extraSearched++;
        } catch (err) {
          if (generation !== sessionGeneration) return;
          deepLinkSearchError = err instanceof Error ? err.message : String(err);
          break;
        }
      }
    }

    allLoadedGames.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    const deepLinkStillMissing = Boolean(
      pendingDeepLinkGameId && !allLoadedGames.some((g) => matchesGameId(g, pendingDeepLinkGameId))
    );

    updateArchiveStatusText();
    updateLoadMoreButton();
    applyFiltersAndPopulateSelect({ preserveCurrent: false, allowDeepLinkSelect: true });

    if (deepLinkSearchError) {
      setStatusMessage(
        el("status"),
        `Stopped searching for linked game: ${deepLinkSearchError}`,
        true
      );
    } else if (deepLinkStillMissing) {
      const moreHint = sessionArchivesLoaded < sessionArchives.length
        ? ' Click "Load older games" to keep searching.'
        : "";
      setStatusMessage(
        el("status"),
        `Linked game not found in the ${sessionArchivesLoaded} most recent archives.${moreHint}`,
        false
      );
    } else if (rateLimited) {
      setStatusMessage(
        el("status"),
        `Loaded ${allLoadedGames.length} games before hitting Chess.com rate limit (429).`,
        true
      );
    } else if (canFrameCurrentGame()) {
      frameViewerStageOnMobile();
    }
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    resetGamesSelect("Unable to load games", false);
    clearCurrentGameDisplay();
    setStatusMessage(el("status"), "Error: " + msg, true);
    if (el("movesList")) el("movesList").textContent = "Error: " + msg;
  } finally {
    if (generation === sessionGeneration && loadBtn) {
      loadBtn.disabled = false;
    }
  }
}

async function loadOlderArchive() {
  if (!sessionArchives || sessionArchivesLoaded >= sessionArchives.length) return;
  const generation = sessionGeneration;
  const btn = el("loadMoreBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Loading...";
  }
  setStatusMessage(el("status"), "Loading older archive...", false);

  try {
    const nextUrl = sessionArchives[sessionArchives.length - 1 - sessionArchivesLoaded];
    const res = await archiveFetch(nextUrl);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error(formatChessApiError(res.status, null, "archive"));
    const monthData = await res.json();
    if (generation !== sessionGeneration) return;
    const monthGames = monthData && Array.isArray(monthData.games) ? monthData.games : [];

    allLoadedGames = allLoadedGames
      .concat(monthGames)
      .sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    sessionArchivesLoaded++;

    const foundPending = Boolean(
      pendingDeepLinkGameId && monthGames.some((g) => matchesGameId(g, pendingDeepLinkGameId))
    );
    updateArchiveStatusText();
    updateLoadMoreButton();
    applyFiltersAndPopulateSelect({
      preserveCurrent: !foundPending,
      allowDeepLinkSelect: foundPending,
    });
    if (foundPending && canFrameCurrentGame()) {
      frameViewerStageOnMobile();
    }
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    setStatusMessage(el("status"), "Error: " + msg, true);
    updateLoadMoreButton();
  }
}

function onGameSelectChange(opts) {
  const options = opts || {};
  const select = el("gamesSelect");
  if (!select || select.value === "") return;
  const idx = parseInt(select.value, 10);
  if (isNaN(idx) || idx < 0 || idx >= filteredGameList.length) return;
  const game = filteredGameList[idx];
  if (!game) return;

  if (options.isManual) {
    pendingDeepLinkGameId = "";
  }

  currentGame = game;
  const currentUserInput = sessionUsername || (el("username") ? el("username").value : "");
  const perspective = getGamePerspective(game, currentUserInput);
  userColor = perspective.myColor === "b" ? "b" : "w";
  displayOrientation = userColor;

  const pgn = game.pgn || "";
  const parsedMoves = parseMovesWithClocks(pgn);
  const timeControl = getPgnTag(pgn, "TimeControl") || game.time_control || null;
  const { initial, increment } = parseTimeControl(timeControl);
  initialTimeSeconds = initial;

  flatMoves = computeDurations(parsedMoves, initialTimeSeconds, increment, {
    isDaily: game.time_class === "daily",
  });

  precomputedGame = typeof Chess !== "undefined"
    ? precomputeGamePositions(Chess, pgn, flatMoves, initialTimeSeconds)
    : null;

  if (!options.preserveUrlGameParam) {
    updateUrlParams({
      user: currentUserInput.trim() || null,
      game: getGameId(game),
    });
  }
  updateOpenGameLink();
  renderMovesList(flatMoves);
  renderGameStatsCard();

  setSelectedMoveIndex(flatMoves.length > 0 ? 0 : -1);
  if (flatMoves.length === 0) {
    setStatusMessage(el("status"), "Game loaded, but no move data was found.", false);
  } else if (precomputedGame && precomputedGame.desyncedAt >= 0) {
    setStatusMessage(
      el("status"),
      `Board replay stopped at ply ${precomputedGame.desyncedAt + 1} (unsupported variant or move notation).`,
      false
    );
  } else if (typeof Chess !== "undefined" && !precomputedGame) {
    setStatusMessage(el("status"), "Board replay unavailable (invalid starting FEN).", false);
  } else {
    if (!options.preserveUrlGameParam) {
      updateArchiveStatusText();
    }
    if (options.isManual && canFrameCurrentGame()) {
      frameViewerStageOnMobile();
    }
  }
}

function stepSelectedMove(direction) {
  if (flatMoves.length === 0) return;
  setSelectedMoveIndex(selectedMoveIndex + direction);
}

function flipBoardOrientation() {
  displayOrientation = displayOrientation === "w" ? "b" : "w";
  renderBoardForCurrentSelection();
}

function isTextEditableTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName ? target.tagName.toUpperCase() : "";
  if (tag === "SELECT" || tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = String(target.type || "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "reset"].includes(type);
  }
  return false;
}

function initMoveVisualizerPage() {
  if (typeof document === "undefined" || !el("loadGamesBtn")) return;

  el("loadGamesBtn").addEventListener("click", () => {
    const username = el("username").value.trim();
    if (!username) {
      setStatusMessage(el("status"), "Please enter a Chess.com username.", true);
      el("username").focus();
      return;
    }
    pendingDeepLinkGameId = "";
    updateUrlParams({ user: username, game: null });
    loadArchivesForUser(username);
  });

  el("gamesSelect").addEventListener("change", () => onGameSelectChange({ isManual: true }));
  el("timeClassFilter").addEventListener("change", () => applyFiltersAndPopulateSelect({ preserveCurrent: true }));
  el("hideBotsCheckbox").addEventListener("change", () => applyFiltersAndPopulateSelect({ preserveCurrent: true }));
  el("loadMoreBtn").addEventListener("click", loadOlderArchive);

  el("firstMoveBtn").addEventListener("click", () => setSelectedMoveIndex(getMinStepIndex()));
  el("prevMoveBtn").addEventListener("click", () => stepSelectedMove(-1));
  el("nextMoveBtn").addEventListener("click", () => stepSelectedMove(1));
  el("lastMoveBtn").addEventListener("click", () => setSelectedMoveIndex(getMaxStepIndex()));
  el("flipBoardBtn").addEventListener("click", flipBoardOrientation);
  el("showAfterMoveCheckbox").addEventListener("change", () => {
    if (flatMoves.length > 0) {
      setSelectedMoveIndex(Math.max(getMinStepIndex(), Math.min(selectedMoveIndex, getMaxStepIndex())));
    } else {
      renderBoardForCurrentSelection();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (isTextEditableTarget(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepSelectedMove(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepSelectedMove(1);
    } else if (e.key === "Home" && tag !== "A" && tag !== "BUTTON") {
      e.preventDefault();
      setSelectedMoveIndex(getMinStepIndex());
    } else if (e.key === "End" && tag !== "A" && tag !== "BUTTON") {
      e.preventDefault();
      setSelectedMoveIndex(getMaxStepIndex());
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      flipBoardOrientation();
    }
  });

  el("username").addEventListener("keydown", (e) => {
    if (e.key === "Enter") el("loadGamesBtn").click();
  });

  updateMoveNavigation();
  pendingDeepLinkGameId = getGameIdFromUrl();
  const usernameFromUrl = getUsernameFromUrl();
  syncNavLinks(usernameFromUrl);
  if (usernameFromUrl) {
    el("username").value = usernameFromUrl;
    loadArchivesForUser(usernameFromUrl);
  } else {
    drawInitialBoard();
    el("username").focus();
  }
}

initMoveVisualizerPage();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    formatGameSelectDate,
    precomputeGamePositions,
    isTextEditableTarget,
    isShowAfterMoveEnabled,
  };
}
