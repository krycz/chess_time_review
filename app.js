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
let clockCurveUi = null;

const MIN_GAMES_TO_LOAD = 6;
const MAX_ARCHIVES_TO_LOAD = 4; // current month + up to 3 previous months
const MAX_DEEP_LINK_EXTRA_ARCHIVES = 8; // search up to 12 total archives on initial deep-link load

const archiveFetch = createCachedArchiveFetch((u) => fetch(u));

function emitChessTimeEvent(name, detail) {
  if (typeof window === "undefined") return;
  if (!window.__chessTimeLastEvents || typeof window.__chessTimeLastEvents !== "object") {
    window.__chessTimeLastEvents = {};
  }
  window.__chessTimeLastEvents[name] = detail;
  if (typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function emitTimelineRender(card, plot, svgWidth, hasClockCurve) {
  emitChessTimeEvent("chesstime:timelinerender", {
    card,
    plot,
    svgWidth,
    totalPlies: hasClockCurve || (currentGame && flatMoves.length > 0) ? flatMoves.length : 0,
    hasClockCurve,
  });
}

function emitMoveChange() {
  const showAfter = isShowAfterMoveEnabled();
  emitChessTimeEvent("chesstime:movechange", {
    selectedMoveIndex,
    stateIndex: getSelectedCurveStateIndex(selectedMoveIndex, flatMoves.length, showAfter),
    showAfter,
    displayOrientation,
  });
}

function emitGameChange(pgn) {
  emitChessTimeEvent("chesstime:gamechange", {
    game: currentGame,
    gameId: currentGame ? getGameId(currentGame) : null,
    pgn: pgn || "",
    flatMoves,
    precomputedGame,
    userColor,
    displayOrientation,
    username: sessionUsername,
  });
}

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

function getSelectedCurveStateIndex(moveIdx, totalMoves, showAfter) {
  const maxPlies = Math.max(0, Number.isFinite(totalMoves) ? totalMoves : 0);
  const raw = showAfter ? moveIdx + 1 : moveIdx;
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(maxPlies, raw));
}

function curveStateIndexToMoveIndex(stateIdx, totalMoves, showAfter) {
  const maxPlies = Math.max(0, Number.isFinite(totalMoves) ? totalMoves : 0);
  const s = Number.isFinite(stateIdx) ? stateIdx : 0;
  if (showAfter) {
    return Math.max(-1, Math.min(maxPlies - 1, s - 1));
  }
  return Math.max(0, Math.min(maxPlies, s));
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
  const lowThreshold = getTroubleThresholdSec(currentGame);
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

function updateClockCurveSelection() {
  if (!clockCurveUi) return;
  const {
    curveData,
    plot,
    playheadLine,
    userDot,
    oppDot,
    readoutEl,
    svg,
    userReadoutLabel,
    oppReadoutLabel,
  } = clockCurveUi;

  const stateIdx = getSelectedCurveStateIndex(
    selectedMoveIndex,
    flatMoves.length,
    isShowAfterMoveEnabled()
  );
  const state = curveData.states[stateIdx] || curveData.states[0];
  const plotWidth = Math.max(1, plot.right - plot.left);
  const plotHeight = Math.max(1, plot.bottom - plot.top);
  const x = plot.left + (state.stateIndex / Math.max(1, curveData.totalPlies)) * plotWidth;
  const xStr = x.toFixed(2);

  playheadLine.setAttribute("x1", xStr);
  playheadLine.setAttribute("x2", xStr);

  if (Number.isFinite(state.userSec)) {
    const uy = plot.bottom - (Math.max(0, Math.min(curveData.yMax, state.userSec)) / curveData.yMax) * plotHeight;
    userDot.setAttribute("cx", xStr);
    userDot.setAttribute("cy", uy.toFixed(2));
    userDot.style.display = "";
  } else {
    userDot.style.display = "none";
  }

  if (Number.isFinite(state.oppSec)) {
    const oy = plot.bottom - (Math.max(0, Math.min(curveData.yMax, state.oppSec)) / curveData.yMax) * plotHeight;
    oppDot.setAttribute("cx", xStr);
    oppDot.setAttribute("cy", oy.toFixed(2));
    oppDot.style.display = "";
  } else {
    oppDot.style.display = "none";
  }

  let posLabel = "Start";
  if (state.stateIndex > 0) {
    const movePrefix = state.colorMoved === "w" ? `${state.moveNumber}.` : `${state.moveNumber}…`;
    const sanPart = state.san ? ` ${state.san}` : "";
    posLabel = `After ${movePrefix}${sanPart}`;
  }
  const uStr = Number.isFinite(state.userSec) ? fmtSeconds(state.userSec) : "--:--";
  const oStr = Number.isFinite(state.oppSec) ? fmtSeconds(state.oppSec) : "--:--";
  let deltaStr = "";
  if (Number.isFinite(state.userSec) && Number.isFinite(state.oppSec)) {
    const roundedLead = Math.round(state.userSec) - Math.round(state.oppSec);
    if (roundedLead !== 0) {
      const sign = roundedLead > 0 ? "+" : "-";
      deltaStr = ` (${sign}${fmtSeconds(Math.abs(roundedLead))})`;
    }
  }
  const readoutText = `${posLabel} — ${userReadoutLabel} ${uStr} · ${oppReadoutLabel} ${oStr}${deltaStr}`;
  readoutEl.textContent = readoutText;
  svg.setAttribute("aria-valuenow", String(state.stateIndex));
  svg.setAttribute("aria-valuetext", readoutText);
}

function renderClockCurveCard() {
  if (clockCurveUi && typeof clockCurveUi.cleanup === "function") {
    clockCurveUi.cleanup();
  }
  clockCurveUi = null;

  const card = el("clockCurveCard");
  if (!card) return;
  card.innerHTML = "";

  if (!currentGame || !flatMoves || flatMoves.length === 0) {
    card.style.display = "none";
    emitTimelineRender(card, null, 0, false);
    return;
  }

  const isDaily = currentGame.time_class === "daily";
  const troubleThresholdSec = getTroubleThresholdSec(currentGame);
  const curveData = buildClockCurveData(flatMoves, initialTimeSeconds, {
    userColor,
    isDaily,
    troubleThresholdSec,
  });

  if (!curveData) {
    card.style.display = "none";
    emitTimelineRender(card, null, 0, false);
    return;
  }

  const perspective = getGamePerspective(currentGame, sessionUsername || (el("username") && el("username").value));
  const userName = userColor === "b" ? perspective.black : perspective.white;
  const oppName = userColor === "b" ? perspective.white : perspective.black;
  const userDisplay = perspective.myColor ? userName : (userName || "White");
  const oppDisplay = perspective.myColor ? oppName : (oppName || "Black");
  const userReadoutLabel = perspective.myColor ? "You" : (userColor === "b" ? "Black" : "White");
  const oppReadoutLabel = perspective.myColor ? "Opp" : (userColor === "b" ? "White" : "Black");

  const header = document.createElement("div");
  header.className = "clock-curve-header";

  const titleGroup = document.createElement("div");
  titleGroup.className = "clock-curve-title-group";

  const titleEl = document.createElement("span");
  titleEl.className = "clock-curve-title";
  titleEl.textContent = "Clock timeline";
  titleGroup.appendChild(titleEl);

  const legend = document.createElement("div");
  legend.className = "clock-curve-legend";

  const userLegItem = document.createElement("span");
  userLegItem.className = "clock-curve-legend-item";
  const userSwatch = document.createElement("span");
  userSwatch.className = "clock-curve-swatch-user";
  userSwatch.setAttribute("aria-hidden", "true");
  const userLegText = document.createElement("span");
  userLegText.textContent = userDisplay;
  userLegItem.appendChild(userSwatch);
  userLegItem.appendChild(userLegText);

  const oppLegItem = document.createElement("span");
  oppLegItem.className = "clock-curve-legend-item";
  const oppSwatch = document.createElement("span");
  oppSwatch.className = "clock-curve-swatch-opp";
  oppSwatch.setAttribute("aria-hidden", "true");
  const oppLegText = document.createElement("span");
  oppLegText.textContent = oppDisplay;
  oppLegItem.appendChild(oppSwatch);
  oppLegItem.appendChild(oppLegText);

  legend.appendChild(userLegItem);
  legend.appendChild(oppLegItem);
  titleGroup.appendChild(legend);
  header.appendChild(titleGroup);

  const readoutEl = document.createElement("span");
  readoutEl.className = "clock-curve-readout";
  header.appendChild(readoutEl);
  card.appendChild(header);

  const SVG_NS = "http://www.w3.org/2000/svg";
  const SVG_HEIGHT = 104;
  const yMaxLabel = fmtSeconds(curveData.yMax);
  const leftMargin = Math.max(42, Math.min(88, 14 + yMaxLabel.length * 6));

  function createSvgNode(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  const svg = createSvgNode("svg", {
    class: "clock-curve-svg",
    viewBox: `0 0 600 ${SVG_HEIGHT}`,
    tabindex: "0",
    role: "slider",
    "aria-orientation": "horizontal",
    "aria-label": "Game clock progression",
    "aria-valuemin": "0",
    "aria-valuemax": String(curveData.totalPlies),
  });
  card.appendChild(svg);
  card.style.display = "";

  function measureSvgWidth() {
    if (typeof svg.clientWidth === "number" && svg.clientWidth > 0) {
      return Math.max(180, Math.round(svg.clientWidth));
    }
    if (typeof svg.getBoundingClientRect === "function") {
      const rect = svg.getBoundingClientRect();
      if (rect && rect.width > 0) {
        return Math.max(180, Math.round(rect.width));
      }
    }
    return 600;
  }

  let activeScrubCleanup = null;
  let resizeObserver = null;

  clockCurveUi = {
    svg,
    svgWidth: 600,
    playheadLine: null,
    userDot: null,
    oppDot: null,
    readoutEl,
    curveData,
    plot: { left: leftMargin, right: 588, top: 10, bottom: SVG_HEIGHT - 20 },
    userReadoutLabel,
    oppReadoutLabel,
    cleanup() {
      if (activeScrubCleanup) {
        activeScrubCleanup();
        activeScrubCleanup = null;
      }
      if (resizeObserver && typeof resizeObserver.disconnect === "function") {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (typeof document !== "undefined" && document.body && document.body.classList) {
        document.body.classList.remove("clock-curve-scrubbing");
      }
    },
  };

  function drawCurveGeometry(svgWidth) {
    const plot = {
      left: leftMargin,
      right: Math.max(leftMargin + 40, svgWidth - 12),
      top: 10,
      bottom: SVG_HEIGHT - 20,
    };
    const plotWidth = plot.right - plot.left;
    const plotHeight = plot.bottom - plot.top;

    function xOf(stateIndex) {
      return plot.left + (stateIndex / Math.max(1, curveData.totalPlies)) * plotWidth;
    }

    function yOf(sec) {
      const clamped = Math.max(0, Math.min(curveData.yMax, sec));
      return plot.bottom - (clamped / curveData.yMax) * plotHeight;
    }

    svg.innerHTML = "";
    svg.setAttribute("viewBox", `0 0 ${svgWidth} ${SVG_HEIGHT}`);

    // Y-axis gridlines and tick labels
    const yTicks = [
      { sec: curveData.yMax, label: yMaxLabel },
      { sec: curveData.yMax / 2, label: fmtSeconds(curveData.yMax / 2) },
      { sec: 0, label: "0:00" },
    ];
    for (const tick of yTicks) {
      const yStr = yOf(tick.sec).toFixed(2);
      svg.appendChild(createSvgNode("line", {
        class: "clock-curve-grid-line",
        x1: plot.left,
        x2: plot.right,
        y1: yStr,
        y2: yStr,
        "vector-effect": "non-scaling-stroke",
      }));
      const labelEl = createSvgNode("text", {
        class: "clock-curve-axis-label",
        x: plot.left - 4,
        y: yStr,
        "text-anchor": "end",
        "dominant-baseline": "middle",
      });
      labelEl.textContent = tick.label;
      svg.appendChild(labelEl);
    }

    // X-axis move labels
    const xLabelY = plot.bottom + 14;
    const startLabel = createSvgNode("text", {
      class: "clock-curve-axis-label",
      x: plot.left,
      y: xLabelY,
      "text-anchor": "start",
    });
    startLabel.textContent = "Start";
    svg.appendChild(startLabel);

    if (curveData.totalPlies >= 4) {
      const midStateIdx = Math.round(curveData.totalPlies / 2);
      const midState = curveData.states[midStateIdx];
      const midMoveNo = (midState && midState.moveNumber) || Math.ceil(midStateIdx / 2);
      const midLabel = createSvgNode("text", {
        class: "clock-curve-axis-label",
        x: xOf(midStateIdx).toFixed(2),
        y: xLabelY,
        "text-anchor": "middle",
      });
      midLabel.textContent = `Move ${midMoveNo}`;
      svg.appendChild(midLabel);
    }

    const endState = curveData.states[curveData.totalPlies];
    const endMoveNo = (endState && endState.moveNumber) || Math.ceil(curveData.totalPlies / 2);
    const endLabel = createSvgNode("text", {
      class: "clock-curve-axis-label",
      x: plot.right,
      y: xLabelY,
      "text-anchor": "end",
    });
    endLabel.textContent = `Move ${endMoveNo}`;
    svg.appendChild(endLabel);

    // Time-trouble threshold line
    if (curveData.showTroubleLine) {
      const troubleY = yOf(curveData.troubleThresholdSec);
      const troubleYStr = troubleY.toFixed(2);
      svg.appendChild(createSvgNode("line", {
        class: "clock-curve-trouble-line",
        x1: plot.left,
        x2: plot.right,
        y1: troubleYStr,
        y2: troubleYStr,
        "vector-effect": "non-scaling-stroke",
      }));
      const troubleLabel = createSvgNode("text", {
        class: "clock-curve-trouble-label",
        x: plot.right - 2,
        y: (troubleY - 3).toFixed(2),
        "text-anchor": "end",
      });
      troubleLabel.textContent = `≤${curveData.troubleThresholdSec}s`;
      svg.appendChild(troubleLabel);
    }

    // Sawtooth-free lead bands
    for (const band of curveData.leadBands) {
      if (!band.points || band.points.length < 2) continue;
      const upper = band.points.map((p, idx) =>
        `${idx === 0 ? "M" : "L"}${xOf(p.stateIndex).toFixed(2)} ${yOf(p.userSec).toFixed(2)}`
      );
      const lower = band.points.slice().reverse().map((p) =>
        `L${xOf(p.stateIndex).toFixed(2)} ${yOf(p.oppSec).toFixed(2)}`
      );
      svg.appendChild(createSvgNode("path", {
        class: band.kind === "ahead" ? "clock-curve-band-ahead" : "clock-curve-band-behind",
        d: `${upper.join(" ")} ${lower.join(" ")} Z`,
      }));
    }

    // Opponent and user clock polylines
    function appendLineSegments(segments, className) {
      for (const seg of segments) {
        if (!seg || seg.length === 0) continue;
        let d;
        if (seg.length === 1) {
          const x = xOf(seg[0].stateIndex).toFixed(2);
          const y = yOf(seg[0].sec).toFixed(2);
          d = `M${x} ${y} L${(Number(x) + 0.01).toFixed(2)} ${y}`;
        } else {
          d = seg.map((pt, idx) =>
            `${idx === 0 ? "M" : "L"}${xOf(pt.stateIndex).toFixed(2)} ${yOf(pt.sec).toFixed(2)}`
          ).join(" ");
        }
        svg.appendChild(createSvgNode("path", {
          class: className,
          d,
          "vector-effect": "non-scaling-stroke",
        }));
      }
    }

    appendLineSegments(curveData.oppSegments, "clock-curve-line-opp");
    appendLineSegments(curveData.userSegments, "clock-curve-line-user");

    // Longest-think markers
    function appendLongestMarker(marker, className, sideLabel) {
      if (!marker) return;
      const circle = createSvgNode("circle", {
        class: className,
        cx: xOf(marker.stateIndex).toFixed(2),
        cy: yOf(marker.sec).toFixed(2),
        r: "3.5",
        "vector-effect": "non-scaling-stroke",
      });
      const title = createSvgNode("title");
      const prefix = marker.color === "w" ? `${marker.moveNumber}.` : `${marker.moveNumber}…`;
      title.textContent = `Longest think (${sideLabel}): ${prefix} ${marker.san} (${fmtSeconds(marker.duration)})`;
      circle.appendChild(title);
      svg.appendChild(circle);
    }

    appendLongestMarker(curveData.longestOpp, "clock-curve-longest-opp", oppDisplay);
    appendLongestMarker(curveData.longestUser, "clock-curve-longest-user", userDisplay);

    // Active playhead and dots
    const playheadLine = createSvgNode("line", {
      class: "clock-curve-playhead",
      x1: plot.left,
      x2: plot.left,
      y1: plot.top,
      y2: plot.bottom,
      "vector-effect": "non-scaling-stroke",
    });
    const oppDot = createSvgNode("circle", {
      class: "clock-curve-dot-opp",
      cx: plot.left,
      cy: plot.top,
      r: "3.75",
      "vector-effect": "non-scaling-stroke",
    });
    const userDot = createSvgNode("circle", {
      class: "clock-curve-dot-user",
      cx: plot.left,
      cy: plot.top,
      r: "4",
      "vector-effect": "non-scaling-stroke",
    });

    svg.appendChild(playheadLine);
    svg.appendChild(oppDot);
    svg.appendChild(userDot);

    clockCurveUi.svgWidth = svgWidth;
    clockCurveUi.plot = plot;
    clockCurveUi.playheadLine = playheadLine;
    clockCurveUi.oppDot = oppDot;
    clockCurveUi.userDot = userDot;

    updateClockCurveSelection();
    emitTimelineRender(card, plot, svgWidth, true);
  }

  drawCurveGeometry(measureSvgWidth());

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver((entries) => {
      if (!clockCurveUi || clockCurveUi.svg !== svg) return;
      const entryWidth = entries && entries[0] && entries[0].contentRect
        ? Math.round(entries[0].contentRect.width)
        : measureSvgWidth();
      const nextWidth = Math.max(180, entryWidth || 600);
      if (nextWidth !== clockCurveUi.svgWidth) {
        drawCurveGeometry(nextWidth);
      }
    });
    resizeObserver.observe(svg);
  }

  function clientXToStateIndex(clientX) {
    if (typeof svg.getBoundingClientRect !== "function") return 0;
    const rect = svg.getBoundingClientRect();
    if (!rect || !(rect.width > 0)) return 0;
    const activeWidth = clockCurveUi ? clockCurveUi.svgWidth : 600;
    const activePlot = clockCurveUi ? clockCurveUi.plot : { left: leftMargin, right: 588 };
    const viewX = ((clientX - rect.left) / rect.width) * activeWidth;
    const clampedX = Math.max(activePlot.left, Math.min(activePlot.right, viewX));
    const frac = (clampedX - activePlot.left) / Math.max(1, activePlot.right - activePlot.left);
    return Math.max(0, Math.min(curveData.totalPlies, Math.round(frac * curveData.totalPlies)));
  }

  function jumpToClientX(clientX) {
    if (!Number.isFinite(clientX)) return;
    const stateIdx = clientXToStateIndex(clientX);
    const targetMoveIdx = curveStateIndexToMoveIndex(
      stateIdx,
      flatMoves.length,
      isShowAfterMoveEnabled()
    );
    if (targetMoveIdx !== selectedMoveIndex) {
      setSelectedMoveIndex(targetMoveIdx);
    }
  }

  svg.addEventListener("click", (e) => {
    if (!e || !Number.isFinite(e.clientX)) return;
    jumpToClientX(e.clientX);
  });

  svg.addEventListener("keydown", (e) => {
    if (!e || e.metaKey || e.ctrlKey || e.altKey) return;
    const stop = () => {
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopPropagation === "function") e.stopPropagation();
    };
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      stop();
      stepSelectedMove(-1);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      stop();
      stepSelectedMove(1);
    } else if (e.key === "PageDown") {
      stop();
      stepSelectedMove(-10);
    } else if (e.key === "PageUp") {
      stop();
      stepSelectedMove(10);
    } else if (e.key === "Home") {
      stop();
      setSelectedMoveIndex(getMinStepIndex());
    } else if (e.key === "End") {
      stop();
      setSelectedMoveIndex(getMaxStepIndex());
    }
  });

  svg.addEventListener("pointerdown", (e) => {
    if (!e || e.pointerType !== "mouse") return;
    if (e.button !== undefined && e.button !== 0) return;
    if (!Number.isFinite(e.clientX)) return;

    if (activeScrubCleanup) {
      activeScrubCleanup();
      activeScrubCleanup = null;
    }

    if (typeof document !== "undefined" && document.body && document.body.classList) {
      document.body.classList.add("clock-curve-scrubbing");
    }

    jumpToClientX(e.clientX);

    const eventTarget =
      typeof window !== "undefined" && typeof window.addEventListener === "function"
        ? window
        : (typeof document !== "undefined" && typeof document.addEventListener === "function" ? document : null);
    if (!eventTarget) return;

    let rafId = null;
    let pendingClientX = null;

    const endScrub = (endEv) => {
      if (endEv && endEv.pointerId != null && e.pointerId != null && endEv.pointerId !== e.pointerId) {
        return;
      }
      if (endEv && endEv.type === "pointerup") {
        const finalX = Number.isFinite(endEv.clientX) ? endEv.clientX : pendingClientX;
        if (Number.isFinite(finalX)) {
          jumpToClientX(finalX);
        }
      }
      if (rafId != null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
      pendingClientX = null;
      if (typeof document !== "undefined" && document.body && document.body.classList) {
        document.body.classList.remove("clock-curve-scrubbing");
      }
      if (typeof eventTarget.removeEventListener === "function") {
        eventTarget.removeEventListener("pointermove", onPointerMove);
        eventTarget.removeEventListener("pointerup", endScrub);
        eventTarget.removeEventListener("pointercancel", endScrub);
        if (eventTarget === window) {
          eventTarget.removeEventListener("blur", onWindowBlur);
        }
      }
      if (activeScrubCleanup === endScrub) {
        activeScrubCleanup = null;
      }
    };

    const onPointerMove = (moveEv) => {
      if (!moveEv || !Number.isFinite(moveEv.clientX)) return;
      if (moveEv.pointerId != null && e.pointerId != null && moveEv.pointerId !== e.pointerId) return;
      if (moveEv.buttons === 0) {
        endScrub({ type: "pointerup", clientX: moveEv.clientX, pointerId: moveEv.pointerId });
        return;
      }
      if (typeof requestAnimationFrame === "function") {
        pendingClientX = moveEv.clientX;
        if (rafId == null) {
          rafId = requestAnimationFrame(() => {
            rafId = null;
            if (pendingClientX != null) {
              const cx = pendingClientX;
              pendingClientX = null;
              jumpToClientX(cx);
            }
          });
        }
      } else {
        jumpToClientX(moveEv.clientX);
      }
    };

    const onWindowBlur = () => {
      endScrub({ type: "pointercancel" });
    };

    activeScrubCleanup = endScrub;
    eventTarget.addEventListener("pointermove", onPointerMove);
    eventTarget.addEventListener("pointerup", endScrub);
    eventTarget.addEventListener("pointercancel", endScrub);
    if (eventTarget === window) {
      eventTarget.addEventListener("blur", onWindowBlur);
    }
  });
}

function renderGameStatsCard() {
  const card = el("gameStatsCard");
  if (!card) return;
  card.innerHTML = "";

  if (!currentGame || !flatMoves || flatMoves.length === 0) {
    card.style.display = "none";
    emitChessTimeEvent("chesstime:statsrender", { card, hasStats: false });
    return;
  }

  const isDaily = currentGame.time_class === "daily";
  const troubleThresholdSec = getTroubleThresholdSec(currentGame);
  const stats = computeGameTimeStats(flatMoves, { isDaily, troubleThresholdSec });
  if (stats.w.timedMoveCount === 0 && stats.b.timedMoveCount === 0) {
    card.style.display = "none";
    emitChessTimeEvent("chesstime:statsrender", { card, hasStats: false });
    return;
  }

  const perspective = getGamePerspective(currentGame, sessionUsername || (el("username") && el("username").value));
  const colorOrder = userColor === "b" ? ["b", "w"] : ["w", "b"];

  for (const color of colorOrder) {
    const sideStats = stats[color];
    const sideDiv = document.createElement("div");
    sideDiv.className = "stats-side";
    if (typeof sideDiv.setAttribute === "function") {
      sideDiv.setAttribute("data-color", color);
    }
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
  emitChessTimeEvent("chesstime:statsrender", { card, hasStats: true });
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
  updateClockCurveSelection();
  emitMoveChange();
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
  emitGameChange("");
  renderMovesList(flatMoves);
  renderClockCurveCard();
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
  selectedMoveIndex = flatMoves.length > 0 ? 0 : -1;
  updateOpenGameLink();
  renderMovesList(flatMoves);
  emitGameChange(pgn);
  renderClockCurveCard();
  renderGameStatsCard();

  setSelectedMoveIndex(selectedMoveIndex);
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
  emitMoveChange();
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
  emitChessTimeEvent("chesstime:init", {
    selectMoveIndex: (idx, opts) => setSelectedMoveIndex(idx, opts),
    selectStateIndex: (sIdx) => {
      const target = curveStateIndexToMoveIndex(sIdx, flatMoves.length, isShowAfterMoveEnabled());
      setSelectedMoveIndex(target);
    },
  });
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
    getSelectedCurveStateIndex,
    curveStateIndexToMoveIndex,
  };
}
