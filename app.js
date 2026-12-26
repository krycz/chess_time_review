// Main application logic for Move-Time Visualizer (index.html)

let currentGame = null;
let flatMoves = [];
let precomputedGame = null; // { initialFen, initialBoard, plies: [{ fenBefore, fenAfter, from, to, clockBefore, clockAfter }] }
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

const archiveFetch = typeof createCachedArchiveFetch === "function"
  ? createCachedArchiveFetch(typeof fetch === "function" ? fetch : null)
  : (url) => fetch(url);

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
  return cb ? Boolean(cb.checked) : true;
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

// Precompute board snapshots and move coordinates once per selected game so stepping moves is O(1).
function precomputeGamePositions(ChessCtor, pgn, moves, initTimeSec) {
  if (typeof ChessCtor !== "function") return null;
  const chess = new ChessCtor();
  const fen = getPgnTag(pgn || "", "FEN");
  if (fen) {
    chess.load(fen);
  }
  const initialFen = chess.fen();
  const initialBoard = chess.board();
  const plies = [];

  let clockW = initTimeSec == null ? null : initTimeSec;
  let clockB = initTimeSec == null ? null : initTimeSec;

  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    const fenBefore = chess.fen();
    const boardBefore = chess.board();
    const clockBefore = { w: clockW, b: clockB };

    let moveObj = null;
    if (mv && mv.san) {
      moveObj = chess.move(mv.san, { sloppy: true });
      if (!moveObj) {
        const clean = mv.san.replace(/[+#?!]+/g, "");
        moveObj = chess.move(clean, { sloppy: true });
      }
    }

    if (mv && mv.clkAfter != null) {
      if (mv.color === "w") clockW = mv.clkAfter;
      else clockB = mv.clkAfter;
    }

    const fenAfter = chess.fen();
    const boardAfter = chess.board();
    const clockAfter = { w: clockW, b: clockB };

    plies.push({
      fenBefore,
      fenAfter,
      boardBefore,
      boardAfter,
      from: moveObj ? moveObj.from : null,
      to: moveObj ? moveObj.to : null,
      clockBefore,
      clockAfter,
    });
  }

  return { initialFen, initialBoard, plies };
}

function buildPlayerInfoForClocks(clocks) {
  const perspective = getGamePerspective(currentGame, sessionUsername || (el("username") && el("username").value));
  const isDaily = Boolean(currentGame && currentGame.time_class === "daily");
  const isBullet = Boolean(currentGame && currentGame.time_class === "bullet");
  const lowThreshold = isBullet ? 10 : 30;
  return {
    w: {
      name: perspective.white,
      rating: perspective.whiteRating,
      clockSec: clocks ? clocks.w : null,
      hideClock: isDaily,
      lowClockThreshold: lowThreshold,
    },
    b: {
      name: perspective.black,
      rating: perspective.blackRating,
      clockSec: clocks ? clocks.b : null,
      hideClock: isDaily,
      lowClockThreshold: lowThreshold,
    },
  };
}

// Render moves list once per game; selection changes only toggle `.active` to preserve keyboard focus.
function renderMovesList(moves) {
  const container = el("movesList");
  if (!container) return;
  container.innerHTML = "";
  if (!moves || moves.length === 0) {
    container.textContent = "No move data found.";
    return;
  }
  const maxDur = moves.reduce((m, x) => (x.duration != null && x.duration > m) ? x.duration : m, 0);
  const frag = document.createDocumentFragment();

  moves.forEach((mv, idx) => {
    const row = document.createElement("div");
    row.className = "move-row";
    const isUserMove = mv.color === userColor;
    row.classList.add(isUserMove ? "move-row-user" : "move-row-opponent");
    if (idx === selectedMoveIndex) row.classList.add("active");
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

    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-pressed", idx === selectedMoveIndex ? "true" : "false");
    row.addEventListener("click", () => setSelectedMoveIndex(idx));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setSelectedMoveIndex(idx);
      }
    });
    frag.appendChild(row);
  });

  container.appendChild(frag);
}

function updateActiveMoveRow() {
  const container = el("movesList");
  if (!container) return;
  const rows = container.querySelectorAll(".move-row");
  let activeRow = null;
  rows.forEach((row, idx) => {
    const isActive = idx === selectedMoveIndex;
    row.classList.toggle("active", isActive);
    row.setAttribute("aria-pressed", isActive ? "true" : "false");
    if (isActive) activeRow = row;
  });
  if (activeRow) {
    scrollMoveRowIntoListView(container, activeRow);
  }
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
    title.textContent = `${emoji} ${name}`;
    sideDiv.appendChild(title);

    const metrics = document.createElement("div");
    metrics.className = "stats-metrics";

    if (sideStats.totalTime != null) {
      const totalSpan = document.createElement("span");
      totalSpan.textContent = `Total: ${fmtSeconds(sideStats.totalTime)}`;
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
      btn.addEventListener("click", () => setSelectedMoveIndex(mv.index));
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

  if (firstBtn) firstBtn.disabled = !hasMoves || selectedMoveIndex <= minIdx;
  if (prevBtn) prevBtn.disabled = !hasMoves || selectedMoveIndex <= minIdx;
  if (nextBtn) nextBtn.disabled = !hasMoves || selectedMoveIndex >= maxIdx;
  if (lastBtn) lastBtn.disabled = !hasMoves || selectedMoveIndex >= maxIdx;
}

function scrollMoveRowIntoListView(container, row) {
  if (!container || !row) return;
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const rowTop = rowRect.top - containerRect.top + container.scrollTop;
  const rowBottom = rowTop + rowRect.height;
  const viewTop = container.scrollTop;
  const viewBottom = viewTop + container.clientHeight;

  if (rowTop < viewTop) {
    container.scrollTop = rowTop;
    return;
  }

  if (rowBottom > viewBottom) {
    container.scrollTop = rowBottom - container.clientHeight;
  }
}

function drawInitialBoard() {
  const svgEl = el("svgOverlay");
  if (typeof Chess === "undefined") {
    const boardEl = el("board");
    if (boardEl) boardEl.innerHTML = "";
    if (svgEl) svgEl.innerHTML = "";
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

  // Start position before move 1 (index -1 in "after move" mode)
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
      highlightSquares(lastPly.from, lastPly.to);
    } else {
      highlightSquares(null, null);
    }
    if (svgEl) svgEl.innerHTML = "";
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

function renderSelectedMove() {
  updateActiveMoveRow();
  updateMoveNavigation();
  renderBoardForCurrentSelection();
}

function setSelectedMoveIndex(index) {
  if (flatMoves.length === 0) {
    selectedMoveIndex = -1;
    renderSelectedMove();
    return;
  }
  const minIdx = getMinStepIndex();
  const maxIdx = getMaxStepIndex();
  selectedMoveIndex = Math.max(minIdx, Math.min(index, maxIdx));
  renderSelectedMove();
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
    link.style.display = "none";
  }
}

function applyFiltersAndPopulateSelect(opts) {
  const options = opts || {};
  const preserveCurrent = Boolean(options.preserveCurrent && currentGame);
  const timeClassEl = el("timeClassFilter");
  const hideBotsEl = el("hideBotsCheckbox");
  const timeClassVal = timeClassEl ? timeClassEl.value : "all";
  const hideBots = hideBotsEl ? Boolean(hideBotsEl.checked) : false;

  filteredGameList = allLoadedGames.filter((g) => {
    if (timeClassVal !== "all" && g.time_class !== timeClassVal) return false;
    if (hideBots && isBotGame(g)) return false;
    return true;
  });

  // If deep-linking to a specific game that was hidden by an active filter, relax filters so it appears.
  if (pendingDeepLinkGameId) {
    const inFiltered = filteredGameList.some((g) => matchesGameId(g, pendingDeepLinkGameId));
    if (!inFiltered && allLoadedGames.some((g) => matchesGameId(g, pendingDeepLinkGameId))) {
      if (timeClassEl) timeClassEl.value = "all";
      if (hideBotsEl) hideBotsEl.checked = false;
      filteredGameList = allLoadedGames.slice();
    }
  }

  const select = el("gamesSelect");
  select.innerHTML = "";

  if (filteredGameList.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = allLoadedGames.length === 0
      ? "No games found in recent archives"
      : "No games match the current filter";
    select.appendChild(opt);
    clearCurrentGameDisplay();
    return;
  }

  const maxSelectItems = Math.max(120, filteredGameList.length);
  filteredGameList.slice(0, maxSelectItems).forEach((g, i) => {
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
    select.appendChild(opt);
  });

  let targetIdx = 0;
  if (pendingDeepLinkGameId) {
    const deepIdx = filteredGameList.findIndex((g) => matchesGameId(g, pendingDeepLinkGameId));
    if (deepIdx >= 0) {
      targetIdx = deepIdx;
      pendingDeepLinkGameId = "";
    }
  } else if (preserveCurrent) {
    const curId = getGameId(currentGame);
    const existingIdx = filteredGameList.findIndex((g) => g === currentGame || (curId && matchesGameId(g, curId)));
    if (existingIdx >= 0) targetIdx = existingIdx;
  }

  select.value = String(targetIdx);
  if (!preserveCurrent || filteredGameList[targetIdx] !== currentGame) {
    onGameSelectChange();
  }
}

function clearCurrentGameDisplay() {
  currentGame = null;
  flatMoves = [];
  precomputedGame = null;
  selectedMoveIndex = -1;
  renderMovesList(flatMoves);
  renderGameStatsCard();
  updateOpenGameLink();
  updateMoveNavigation();
  drawInitialBoard();
}

function updateArchiveStatusText() {
  const archiveWord = sessionArchivesLoaded === 1 ? "archive" : "archives";
  setStatusMessage(
    el("status"),
    `Loaded ${allLoadedGames.length} games from ${sessionArchivesLoaded} recent ${archiveWord}.`,
    false
  );
}

async function loadArchivesForUser(username) {
  const generation = ++sessionGeneration;
  const loadBtn = el("loadGamesBtn");
  if (loadBtn) loadBtn.disabled = true;
  setStatusMessage(el("status"), "Loading archives...", false);
  if (el("loadMoreBtn")) el("loadMoreBtn").style.display = "none";

  sessionArchives = null;
  sessionArchivesLoaded = 0;
  sessionUsername = username;
  allLoadedGames = [];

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
    if (archives.length === 0) throw new Error("No archives found for user.");

    const { games: loadedGames, archivesLoaded, droppedLatestArchive } = await loadRecentGamesFromArchives(
      archiveFetch,
      archives,
      {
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
    sessionArchivesLoaded = archivesLoaded;
    allLoadedGames = loadedGames.slice().sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

    // If deep-linking to an older game not in the initial batch, try loading up to 4 more archives to locate it.
    while (
      pendingDeepLinkGameId &&
      !allLoadedGames.some((g) => matchesGameId(g, pendingDeepLinkGameId)) &&
      sessionArchivesLoaded < sessionArchives.length &&
      sessionArchivesLoaded < MAX_ARCHIVES_TO_LOAD + 4
    ) {
      const nextUrl = sessionArchives[sessionArchives.length - 1 - sessionArchivesLoaded];
      const extraRes = await archiveFetch(nextUrl);
      if (generation !== sessionGeneration) return;
      if (extraRes && extraRes.ok) {
        const extraData = await extraRes.json();
        if (generation !== sessionGeneration) return;
        const extraGames = extraData && Array.isArray(extraData.games) ? extraData.games : [];
        allLoadedGames = allLoadedGames.concat(extraGames);
      }
      sessionArchivesLoaded++;
    }

    allLoadedGames.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    updateArchiveStatusText();
    updateLoadMoreButton();
    applyFiltersAndPopulateSelect({ preserveCurrent: false });
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    setStatusMessage(el("status"), "Error: " + msg, true);
    el("movesList").textContent = "Error: " + msg;
    clearCurrentGameDisplay();
    el("movesList").textContent = "Error: " + msg;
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

    updateArchiveStatusText();
    updateLoadMoreButton();
    applyFiltersAndPopulateSelect({ preserveCurrent: true });
  } catch (err) {
    if (generation !== sessionGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    setStatusMessage(el("status"), "Error: " + msg, true);
    updateLoadMoreButton();
  }
}

function onGameSelectChange() {
  const select = el("gamesSelect");
  if (!select || select.value === "") return;
  const idx = parseInt(select.value, 10);
  if (isNaN(idx) || idx < 0 || idx >= filteredGameList.length) return;
  const game = filteredGameList[idx];
  if (!game) return;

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

  updateUrlParams({
    user: currentUserInput.trim() || null,
    game: getGameId(game),
  });
  updateOpenGameLink();
  renderMovesList(flatMoves);
  renderGameStatsCard();

  setSelectedMoveIndex(flatMoves.length > 0 ? 0 : -1);
  if (flatMoves.length === 0) {
    setStatusMessage(el("status"), "Game loaded, but no move data was found.", false);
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

  el("gamesSelect").addEventListener("change", onGameSelectChange);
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
      setSelectedMoveIndex(Math.min(selectedMoveIndex, getMaxStepIndex()));
    } else {
      renderBoardForCurrentSelection();
    }
  });

  document.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepSelectedMove(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepSelectedMove(1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setSelectedMoveIndex(getMinStepIndex());
    } else if (e.key === "End") {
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
  };
}
