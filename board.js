// Board rendering, player info bars, and move arrow overlay logic

function getBoardEl() {
  return typeof document !== "undefined" ? document.getElementById("board") : null;
}

function getSvgEl() {
  return typeof document !== "undefined" ? document.getElementById("svgOverlay") : null;
}

// Map piece object from chess.js to unicode glyph
function pieceToUnicode(piece) {
  const map = {
    p: { w: "♙", b: "♟" },
    r: { w: "♖", b: "♜" },
    n: { w: "♘", b: "♞" },
    b: { w: "♗", b: "♝" },
    q: { w: "♕", b: "♛" },
    k: { w: "♔", b: "♚" },
  };
  return piece && map[piece.type] ? map[piece.type][piece.color] : "";
}

const PIECE_NAMES = {
  p: "pawn",
  r: "rook",
  n: "knight",
  b: "bishop",
  q: "queen",
  k: "king",
};

function fileRankToSquare(file, rank) {
  // file=1..8 => a..h
  return String.fromCharCode(96 + file) + rank;
}

function isValidSquare(square) {
  return typeof square === "string" && /^[a-h][1-8]$/.test(square);
}

// Current board orientation: "w" means white at bottom (default), "b" means black at bottom.
let boardOrientation = "w";

function getBoardOrientation() {
  return boardOrientation;
}

function setBoardOrientation(orientation) {
  if (orientation === "w" || orientation === "b") {
    boardOrientation = orientation;
  }
  return boardOrientation;
}

// Convert an algebraic square (e.g. "e4") into 0-100 percentage coordinates
// on an 8x8 grid, independent of DOM layout measurements.
function squareToPercentCoords(square, orientationOverride) {
  if (!isValidSquare(square)) return null;
  const file = square.charCodeAt(0) - 97; // 0 (a) .. 7 (h)
  const rank = parseInt(square.slice(1), 10); // 1..8
  const orient = orientationOverride === "w" || orientationOverride === "b"
    ? orientationOverride
    : boardOrientation;
  const col = orient === "b" ? 7 - file : file;
  const row = orient === "b" ? rank - 1 : 8 - rank;
  return {
    x: (col + 0.5) * 12.5,
    y: (row + 0.5) * 12.5,
  };
}

// Kept for backwards compatibility.
function squareCenter(square) {
  return squareToPercentCoords(square);
}

// Unicode glyphs for captured piece display, separated by color so captured
// white and black pieces remain visually distinct across fonts/platforms.
const CAPTURED_GLYPHS = {
  w: {
    p: "♙",
    r: "♖",
    n: "♘",
    b: "♗",
    q: "♕",
  },
  b: {
    p: "♟",
    r: "♜",
    n: "♞",
    b: "♝",
    q: "♛",
  },
};

function buildCapturedInline(capturedCounts, capturedPieceColor, advantagePoints) {
  const wrap = document.createElement("span");
  wrap.className = "captured-inline";
  const glyphs = document.createElement("span");
  glyphs.className = "captured-glyphs";
  const order = typeof PIECE_ORDER !== "undefined" ? PIECE_ORDER : ["p", "n", "b", "r", "q"];
  for (const pt of order) {
    const count = (capturedCounts && capturedCounts[pt]) || 0;
    for (let i = 0; i < count; i++) {
      const span = document.createElement("span");
      span.className = "cap-piece cap-piece-" + capturedPieceColor;
      span.textContent = CAPTURED_GLYPHS[capturedPieceColor][pt];
      glyphs.appendChild(span);
    }
  }
  wrap.appendChild(glyphs);
  if (advantagePoints > 0) {
    const d = document.createElement("span");
    d.className = "captured-delta";
    d.textContent = "+" + advantagePoints;
    wrap.appendChild(d);
  }
  return wrap;
}

function clearPlayerBars() {
  if (typeof document === "undefined") return;
  const topBar = document.getElementById("topPlayerBar");
  const bottomBar = document.getElementById("bottomPlayerBar");
  if (topBar) topBar.innerHTML = "";
  if (bottomBar) bottomBar.innerHTML = "";
}

// Render orientation-aware top (opponent) and bottom (player) bars with names, ratings,
// captured pieces, material delta, and remaining clock.
function renderPlayerBars(chessInstance, opts) {
  if (typeof document === "undefined") return;
  const topBar = document.getElementById("topPlayerBar");
  const bottomBar = document.getElementById("bottomPlayerBar");
  if (!topBar && !bottomBar) return;

  const options = opts || {};
  const playerInfo = options.playerInfo || {};
  const { capturedByWhite, capturedByBlack, delta } = getCapturedPieces(
    chessInstance,
    options.initialBoard
  );

  function populateBar(barEl, sideColor) {
    if (!barEl) return;
    barEl.innerHTML = "";
    const info = playerInfo[sideColor] || {};
    const main = document.createElement("div");
    main.className = "player-bar-main";

    const pieceIcon = document.createElement("span");
    pieceIcon.setAttribute("aria-hidden", "true");
    pieceIcon.textContent = sideColor === "w" ? "♔" : "♚";
    main.appendChild(pieceIcon);

    const nameSpan = document.createElement("span");
    nameSpan.className = "player-name";
    nameSpan.textContent = info.name || (sideColor === "w" ? "White" : "Black");
    main.appendChild(nameSpan);

    if (Number.isFinite(info.rating)) {
      const ratingSpan = document.createElement("span");
      ratingSpan.className = "player-rating";
      ratingSpan.textContent = `(${info.rating})`;
      main.appendChild(ratingSpan);
    }

    // White captures black pieces ("b" glyphs) and has advantage when delta > 0.
    // Black captures white pieces ("w" glyphs) and has advantage when delta < 0.
    const takenCounts = sideColor === "w" ? capturedByWhite : capturedByBlack;
    const takenColor = sideColor === "w" ? "b" : "w";
    const adv = sideColor === "w" ? (delta > 0 ? delta : 0) : (delta < 0 ? Math.abs(delta) : 0);
    main.appendChild(buildCapturedInline(takenCounts, takenColor, adv));

    barEl.appendChild(main);

    if (!info.hideClock) {
      if (Number.isFinite(info.clockSec)) {
        const clk = document.createElement("span");
        clk.className = "player-clock";
        if (Number.isFinite(info.lowClockThreshold) && info.clockSec <= info.lowClockThreshold) {
          clk.classList.add("player-clock-low");
        }
        clk.textContent = fmtSeconds(info.clockSec);
        clk.title = "Remaining clock";
        barEl.appendChild(clk);
      } else if (info.showUnknownClock) {
        const clk = document.createElement("span");
        clk.className = "player-clock";
        clk.textContent = "--:--";
        clk.title = "Clock unknown";
        barEl.appendChild(clk);
      }
    }
  }

  const topColor = boardOrientation === "b" ? "w" : "b";
  const bottomColor = boardOrientation === "b" ? "b" : "w";
  populateBar(topBar, topColor);
  populateBar(bottomBar, bottomColor);
}

// Draw board position from a chess.js instance (or 8x8 board array).
// orientation: "w" = white at bottom (default), "b" = black at bottom.
function drawBoard(chessInstance, orientation, opts) {
  if (orientation === "w" || orientation === "b") boardOrientation = orientation;
  const boardEl = getBoardEl();
  const svg = getSvgEl();
  if (!boardEl) return;

  const board = typeof chessInstance.board === "function"
    ? chessInstance.board()
    : chessInstance;
  boardEl.innerHTML = "";

  const ranks = boardOrientation === "b"
    ? [1, 2, 3, 4, 5, 6, 7, 8]
    : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = boardOrientation === "b"
    ? [8, 7, 6, 5, 4, 3, 2, 1]
    : [1, 2, 3, 4, 5, 6, 7, 8];

  for (const rank of ranks) {
    const tr = document.createElement("tr");
    for (const file of files) {
      const td = document.createElement("td");
      // Standard chessboard coloring: a1 (1+1=2) is dark, h1 (8+1=9) is light.
      const isLight = (file + rank) % 2 === 1;
      td.className = isLight ? "light" : "dark";
      const sqName = fileRankToSquare(file, rank);
      const piece = board[8 - rank][file - 1];
      if (piece) {
        const span = document.createElement("span");
        span.className = "piece " + (piece.color === "w" ? "piece-white" : "piece-black");
        span.setAttribute("aria-hidden", "true");
        span.textContent = pieceToUnicode(piece);
        td.appendChild(span);
        const colorName = piece.color === "w" ? "White" : "Black";
        const pieceName = PIECE_NAMES[piece.type] || "piece";
        td.setAttribute("aria-label", `${colorName} ${pieceName} on ${sqName}`);
      } else {
        td.setAttribute("aria-label", sqName);
      }
      td.dataset.square = sqName;
      tr.appendChild(td);
    }
    boardEl.appendChild(tr);
  }

  if (svg) {
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.innerHTML = "";
  }
  renderPlayerBars(board, opts);
}

// Highlight the from/to squares of a move
function highlightSquares(fromSquare, toSquare) {
  const boardEl = getBoardEl();
  if (!boardEl) return;
  boardEl.querySelectorAll("td.highlight-from, td.highlight-to").forEach((td) => {
    td.classList.remove("highlight-from", "highlight-to");
  });
  if (isValidSquare(fromSquare)) {
    const fromTd = boardEl.querySelector('td[data-square="' + fromSquare + '"]');
    if (fromTd) fromTd.classList.add("highlight-from");
  }
  if (isValidSquare(toSquare)) {
    const toTd = boardEl.querySelector('td[data-square="' + toSquare + '"]');
    if (toTd) toTd.classList.add("highlight-to");
  }
}

// Draw arrow from fromSquare to toSquare (in board coordinates).
// Optional opts: { color, append, opacity, width, className }
function drawArrow(fromSquare, toSquare, opts) {
  const options = opts || {};
  const append = Boolean(options.append);
  const color = typeof options.color === "string" && options.color ? options.color : "#ff8c00";
  const opacity = Number.isFinite(options.opacity) ? String(options.opacity) : "0.9";
  const width = Number.isFinite(options.width) ? String(options.width) : "2.2";
  const className = typeof options.className === "string" ? options.className.trim() : "";

  const svg = getSvgEl();
  if (svg && !append) svg.innerHTML = "";
  const c1 = squareToPercentCoords(fromSquare);
  const c2 = squareToPercentCoords(toSquare);
  if (!append) highlightSquares(fromSquare, toSquare);
  if (!svg || !c1 || !c2) return;

  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const startPad = 3;
  const endPad = 4.2;
  const startX = c1.x + ux * startPad;
  const startY = c1.y + uy * startPad;
  const endX = c2.x - ux * endPad;
  const endY = c2.y - uy * endPad;

  const ns = "http://www.w3.org/2000/svg";
  const svgNode = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    }
    return node;
  };

  const markerId = color === "#ff8c00" ? "arrowhead" : `arrowhead-${color.replace(/[^a-zA-Z0-9]/g, "")}`;
  const hasMarker = append && typeof svg.querySelector === "function" && svg.querySelector(`#${markerId}`);
  if (!hasMarker) {
    const defs = svgNode("defs");
    const marker = svgNode("marker", {
      id: markerId,
      markerWidth: 3,
      markerHeight: 3,
      refX: 1.5,
      refY: 1.5,
      orient: "auto",
      markerUnits: "strokeWidth",
    });
    marker.appendChild(svgNode("path", { d: "M0,0 L3,1.5 L0,3 z", fill: color }));
    defs.appendChild(marker);
    svg.appendChild(defs);
  }

  let container = svg;
  if (append) {
    container = svgNode("g", className ? { class: className } : null);
    svg.appendChild(container);
  }

  container.appendChild(svgNode("line", {
    x1: startX,
    y1: startY,
    x2: endX,
    y2: endY,
    stroke: color,
    "stroke-width": width,
    "stroke-linecap": "round",
    "marker-end": `url(#${markerId})`,
    opacity,
  }));

  const circAttrs = {
    cx: c1.x,
    cy: c1.y,
    r: 3.6,
    fill: color === "#ff8c00" ? "rgba(255,140,0,0.25)" : color,
    stroke: "none",
  };
  if (color !== "#ff8c00") circAttrs.opacity = "0.25";
  container.appendChild(svgNode("circle", circAttrs));
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    pieceToUnicode,
    fileRankToSquare,
    isValidSquare,
    getBoardOrientation,
    setBoardOrientation,
    squareToPercentCoords,
    squareCenter,
    clearPlayerBars,
    renderPlayerBars,
    drawBoard,
    highlightSquares,
    drawArrow,
  };
}
