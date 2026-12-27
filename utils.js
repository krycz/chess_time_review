// Helper utilities shared across Move-Time Visualizer, Daily Game Timeline, and Time of Day pages.

function el(id) {
  return document.getElementById(id);
}

const DRAW_RESULTS = new Set([
  "agreed",
  "repetition",
  "stalemate",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

const LOSS_RESULTS = new Set([
  "checkmated",
  "resigned",
  "timeout",
  "lose",
  "abandoned",
]);

// Format seconds to "Nd H:MM:SS", "H:MM:SS" or "M:SS" display.
// Durations are always expected to be non-negative; if a negative or
// invalid value sneaks in, it is treated as 0.
function fmtSeconds(s) {
  if (s == null || isNaN(s)) return "-";
  s = Math.round(s);
  if (s < 0) s = 0;

  const SEC_PER_DAY = 86400;
  const days = Math.floor(s / SEC_PER_DAY);
  const rem = s - days * SEC_PER_DAY;
  const hh = Math.floor(rem / 3600);
  const mm = Math.floor((rem % 3600) / 60);
  const ss = rem % 60;

  if (days > 0) {
    return (
      days +
      "d " +
      String(hh).padStart(2, "0") +
      ":" +
      String(mm).padStart(2, "0") +
      ":" +
      String(ss).padStart(2, "0")
    );
  }
  if (hh > 0) {
    return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
  }
  return String(mm).padStart(1, "0") + ":" + String(ss).padStart(2, "0");
}

// Parse clock "D:HH:MM:SS", "H:MM:SS", "MM:SS" or "SS.s" to seconds.
function parseClockToSeconds(s) {
  if (typeof s !== "string") return null;
  const trimmed = s.trim();
  if (!trimmed || trimmed.startsWith("-")) return null;
  const rawParts = trimmed.split(":");
  if (rawParts.length === 0 || rawParts.length > 4) return null;
  if (rawParts.some((part) => part.trim() === "" || part.trim().startsWith("-"))) return null;
  const parts = rawParts.map((p) => Number(p));
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
  if (parts.length === 4) return parts[0] * 86400 + parts[1] * 3600 + parts[2] * 60 + parts[3];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

// Parse a chess.com/PGN TimeControl string into { initial, increment } in seconds.
// Supported formats:
//  - "600"        -> 600s, no increment
//  - "600+5"      -> 600s initial, 5s increment per move (supports fractional increments like "180+0.5")
//  - "1/259200"   -> daily/correspondence: N days per move (converted to seconds), no increment
// Returns { initial: number|null, increment: number }
function parseTimeControl(tc) {
  if (!tc || typeof tc !== "string") return { initial: null, increment: 0 };
  if (tc.indexOf("/") > -1) {
    const [, secondsStr] = tc.split("/");
    const seconds = Number(secondsStr);
    return { initial: Number.isFinite(seconds) && seconds >= 0 ? seconds : null, increment: 0 };
  }
  if (tc.indexOf("+") > -1) {
    const [initStr, incStr] = tc.split("+");
    const initial = Number(initStr);
    const increment = Number(incStr);
    return {
      initial: Number.isFinite(initial) && initial >= 0 ? initial : null,
      increment: Number.isFinite(increment) && increment >= 0 ? increment : 0,
    };
  }
  const initial = Number(tc);
  return { initial: Number.isFinite(initial) && initial >= 0 ? initial : null, increment: 0 };
}

// Extract only the leading PGN header tag section (stops at the first non-tag line / movetext).
function extractPgnHeaderBlock(pgn) {
  if (!pgn || typeof pgn !== "string") return "";
  const lines = pgn.split(/\r?\n/);
  const headerLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (headerLines.length > 0) break;
      continue;
    }
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      headerLines.push(trimmed);
    } else {
      break;
    }
  }
  return headerLines.join("\n");
}

// Extract tag value from PGN header tags only (never scans movetext comments).
function getPgnTag(pgn, tag) {
  if (!pgn || !tag) return null;
  const headerBlock = extractPgnHeaderBlock(pgn);
  if (!headerBlock) return null;
  const escapedTag = String(tag).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("^\\[" + escapedTag + '\\s+"((?:\\\\.|[^"\\\\])*)"\\]$', "m");
  const m = headerBlock.match(re);
  if (!m || !m[1]) return null;
  return m[1].replace(/\\(["\\])/g, "$1");
}

// Parse PGN UTC date + time tags (e.g. Date/StartTime, UTCDate/UTCTime, EndDate/EndTime) to Unix seconds.
// Validates calendar boundaries so invalid dates like 2026.02.31 return null instead of rolling over.
function parsePgnTimestamp(pgn, dateTag, timeTag) {
  const d = getPgnTag(pgn, dateTag);
  const t = getPgnTag(pgn, timeTag);
  if (!d || !t || /\?/.test(d) || /\?/.test(t)) return null;
  const dm = d.trim().match(/^(\d{4})[.-](\d{1,2})[.-](\d{1,2})$/);
  const tm = t.trim().match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d+)?)?$/);
  if (!dm || !tm) return null;

  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  const second = tm[3] !== undefined ? Number(tm[3]) : 0;

  if (
    month < 1 || month > 12 ||
    day < 1 || day > 31 ||
    hour > 23 || minute > 59 || second > 59
  ) {
    return null;
  }

  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(ms / 1000);
}

// Determine a game's start timestamp in Unix seconds (UTC).
// If fallbackDurationSec is provided and start time is absent, falls back to end_time - fallbackDurationSec.
function getGameStartTime(game, fallbackDurationSec) {
  if (!game) return null;
  if (Number.isFinite(game.start_time)) return game.start_time;
  const pgn = game.pgn || "";
  const ts =
    parsePgnTimestamp(pgn, "UTCDate", "StartTime") ||
    parsePgnTimestamp(pgn, "Date", "StartTime") ||
    parsePgnTimestamp(pgn, "UTCDate", "UTCTime") ||
    parsePgnTimestamp(pgn, "Date", "UTCTime");
  if (ts != null) return ts;
  if (Number.isFinite(fallbackDurationSec) && Number.isFinite(game.end_time)) {
    return game.end_time - fallbackDurationSec;
  }
  return null;
}

// Determine a game's end timestamp in Unix seconds (UTC).
function getGameEndTime(game) {
  if (!game) return null;
  if (Number.isFinite(game.end_time)) return game.end_time;
  const pgn = game.pgn || "";
  return parsePgnTimestamp(pgn, "EndDate", "EndTime");
}

// Validate that an external game URL uses http(s) on chess.com (blocks javascript:, data:, and open redirects).
function sanitizeChessComUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== "chess.com" && !host.endsWith(".chess.com")) return null;
    return parsed.href;
  } catch (_e) {
    return null;
  }
}

// Extract the validated Chess.com URL for a game from PGN [Link "..."] or game.url.
function getGameUrl(game) {
  if (!game) return null;
  return sanitizeChessComUrl(getPgnTag(game.pgn || "", "Link")) || sanitizeChessComUrl(game.url);
}

// Extract a stable, URL-friendly identifier from a validated Chess.com game URL.
function extractGameIdFromUrl(url) {
  if (!url) return null;
  const m = url.match(/\/game\/((?:live|daily)\/\d+|\d+)(?:[/?#]|$)/i);
  if (m) return m[1].toLowerCase();
  const tail = url.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop();
  return tail || null;
}

// Extract a stable, URL-friendly identifier for a game (e.g. "live/123456" or "daily/98765").
function getGameId(game) {
  if (!game) return null;
  const url = getGameUrl(game);
  const idFromUrl = extractGameIdFromUrl(url);
  if (idFromUrl) return idFromUrl;
  if (game.uuid) return String(game.uuid);
  if (game.id != null) return String(game.id);
  const endTs = getGameEndTime(game);
  if (Number.isFinite(endTs)) return String(endTs);
  return null;
}

// Match a game against a target ID from `?game=...` (supports "live/123", "123", uuid, or full URL).
function matchesGameId(game, targetId) {
  if (!game || !targetId) return false;
  const cleanTarget = String(targetId).trim().toLowerCase();
  if (!cleanTarget) return false;
  const id = getGameId(game);
  if (id && id.toLowerCase() === cleanTarget) return true;
  if (!cleanTarget.includes("/") && id && id.includes("/") && id.split("/").pop() === cleanTarget) {
    return true;
  }
  const url = getGameUrl(game);
  if (url && url.toLowerCase() === cleanTarget) return true;
  if (game.uuid && String(game.uuid).toLowerCase() === cleanTarget) return true;
  return false;
}

// Extract username from a player object, plain username string, or Chess.com profile API URL.
function getGamePlayerName(player, fallback) {
  const fb = fallback === undefined ? "" : fallback;
  if (!player) return fb;
  if (typeof player === "string") {
    const trimmed = player.trim();
    if (!trimmed) return fb;
    const urlMatch = trimmed.match(/^https?:\/\/api\.chess\.com\/pub\/player\/([^/?#]+)\/?$/i);
    if (urlMatch) {
      try {
        return decodeURIComponent(urlMatch[1]);
      } catch (_e) {
        return urlMatch[1];
      }
    }
    return trimmed;
  }
  return player.username || fb;
}

// Detect whether a game object represents an in-progress (ongoing) daily game.
function isOngoingGame(game) {
  if (!game) return false;
  if (game.is_ongoing === true) return true;
  if (getGameEndTime(game) != null) return false;
  return Number.isFinite(game.last_activity) || Number.isFinite(game.move_by);
}

// Normalize a game object returned by Chess.com's Current Daily Chess endpoint
// (/pub/player/{username}/games) so player fields match the archived game shape.
function normalizeOngoingDailyGame(game) {
  if (!game || typeof game !== "object") return game;
  const pgn = game.pgn || "";

  function normalizeSide(side, colorTag, eloTag) {
    if (side && typeof side === "object") return side;
    const rawTagName = getPgnTag(pgn, colorTag);
    const tagName = rawTagName && rawTagName.trim() !== "?" ? rawTagName.trim() : "";
    const urlName = typeof side === "string" ? getGamePlayerName(side, "") : "";
    const username = tagName || urlName;
    const rawElo = getPgnTag(pgn, eloTag);
    const parsedRating = rawElo != null && /^\d+$/.test(rawElo.trim()) ? Number(rawElo.trim()) : null;
    const normalized = { username, result: "" };
    if (Number.isFinite(parsedRating)) normalized.rating = parsedRating;
    if (typeof side === "string" && /^https?:\/\//i.test(side.trim())) {
      normalized["@id"] = side.trim();
    }
    return normalized;
  }

  return {
    ...game,
    time_class: game.time_class || "daily",
    white: normalizeSide(game.white, "White", "WhiteElo"),
    black: normalizeSide(game.black, "Black", "BlackElo"),
    is_ongoing: true,
  };
}

function getGamePlayerRating(player) {
  if (!player || typeof player !== "object") return null;
  return Number.isFinite(player.rating) ? player.rating : null;
}

function getGamePerspective(game, username) {
  const white = getGamePlayerName(game && game.white, "white");
  const black = getGamePlayerName(game && game.black, "black");
  const whiteRating = getGamePlayerRating(game && game.white);
  const blackRating = getGamePlayerRating(game && game.black);
  const loadedUsername = (username || "").trim().toLowerCase();
  if (loadedUsername && white.toLowerCase() === loadedUsername) {
    return {
      white,
      black,
      whiteRating,
      blackRating,
      myColor: "w",
      opponent: black,
      myRating: whiteRating,
      opponentRating: blackRating,
      mySide: game && game.white,
      oppSide: game && game.black,
      myResult: (game && game.white && game.white.result) || "",
      oppResult: (game && game.black && game.black.result) || "",
    };
  }
  if (loadedUsername && black.toLowerCase() === loadedUsername) {
    return {
      white,
      black,
      whiteRating,
      blackRating,
      myColor: "b",
      opponent: white,
      myRating: blackRating,
      opponentRating: whiteRating,
      mySide: game && game.black,
      oppSide: game && game.white,
      myResult: (game && game.black && game.black.result) || "",
      oppResult: (game && game.white && game.white.result) || "",
    };
  }
  return {
    white,
    black,
    whiteRating,
    blackRating,
    myColor: null,
    opponent: `${white} vs ${black}`,
    myRating: null,
    opponentRating: null,
    mySide: null,
    oppSide: null,
    myResult: "",
    oppResult: "",
  };
}

function getOutcomeForColor(game, myColor) {
  if (!game || (myColor !== "w" && myColor !== "b")) return "unknown";
  const mySide = myColor === "w" ? game.white : game.black;
  const oppSide = myColor === "w" ? game.black : game.white;
  const myResult = (mySide && mySide.result) || "";
  const oppResult = (oppSide && oppSide.result) || "";

  if (myResult === "win" || LOSS_RESULTS.has(oppResult)) return "win";
  if (DRAW_RESULTS.has(myResult) || DRAW_RESULTS.has(oppResult)) return "draw";
  if (LOSS_RESULTS.has(myResult) || oppResult === "win") return "loss";
  return "unknown";
}

function getOutcomeClass(game, username) {
  if (!game) return "unknown";
  const perspective = getGamePerspective(game, username);
  if (!perspective.myColor) return "unknown";
  return getOutcomeForColor(game, perspective.myColor);
}

function getOutcomeEmoji(game, myColor) {
  const outcome = getOutcomeForColor(game, myColor);
  if (outcome === "win") return "✅";
  if (outcome === "draw") return "🤝";
  if (outcome === "loss") return "❌";
  return "❔";
}

function getColorPieceEmoji(myColor) {
  if (myColor === "w") return "♔";
  if (myColor === "b") return "♚";
  return "❔";
}

function isBotGame(game) {
  const players = [game && game.white, game && game.black];
  if (players.some((player) =>
    player && typeof player === "object" && String(player.title || "").toUpperCase() === "BOT"
  )) {
    return true;
  }
  const event = getPgnTag((game && game.pgn) || "", "Event") || "";
  return /^Play vs (?:Coach|Computer|Bot)\b/i.test(event);
}

// Build a short, human-friendly label (with emoji) describing a game's time class
// and time control, e.g. "⚡ 5+0", "⏱️ 15+10", "📅 3d/move", "🚀 1+0".
function getGameTypeLabel(game) {
  const timeClass = (game && game.time_class) || "";
  const tc = (game && game.time_control) || "";
  const emojiMap = Object.assign(Object.create(null), {
    bullet: "🚀",
    blitz: "⚡",
    rapid: "⏱️",
    daily: "📅",
  });
  const emoji = Object.prototype.hasOwnProperty.call(emojiMap, timeClass) ? emojiMap[timeClass] : "♟️";

  if (!tc) return emoji;

  const { initial, increment } = parseTimeControl(tc);
  if (initial == null) return emoji;

  if (timeClass === "daily") {
    const days = initial / 86400;
    const daysStr = Number.isInteger(days) ? days : days.toFixed(1);
    return `${emoji} ${daysStr}d/move`;
  }
  const minutes = initial / 60;
  const minStr = Number.isInteger(minutes) ? minutes : minutes.toFixed(1);
  return `${emoji} ${minStr}+${increment}`;
}

// Describe how a game was won or lost for a player.
// Examples: "Won by checkmate", "Lost on time", "Won by resignation".
function getGameResultMethod(myResult, oppResult, outcome) {
  const resultMethods = Object.assign(Object.create(null), {
    checkmated: "by checkmate",
    resigned: "by resignation",
    timeout: "on time",
    abandoned: "by abandonment",
  });

  const isWin = outcome === "win" || myResult === "win" || LOSS_RESULTS.has(oppResult);
  const isLoss = outcome === "loss" || LOSS_RESULTS.has(myResult) || oppResult === "win";

  if (!isWin && !isLoss) return null;

  const cause =
    (Object.prototype.hasOwnProperty.call(resultMethods, oppResult) && resultMethods[oppResult]) ||
    (Object.prototype.hasOwnProperty.call(resultMethods, myResult) && resultMethods[myResult]) ||
    null;
  const verb = isWin ? "Won" : "Lost";
  return cause ? `${verb} ${cause}` : null;
}

// Strip PGN sideline variations `(...)` and `;` line comments while keeping `{...}` comments intact.
// Inserts whitespace at outer variation boundaries so `1. e4(1. d4 d5)e5` does not glue into `e4e5`.
function stripPgnVariationsAndLineComments(text) {
  let out = "";
  let inBrace = false;
  let parenDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inBrace) {
      out += ch;
      if (ch === "}") inBrace = false;
      continue;
    }
    if (ch === "{") {
      if (parenDepth === 0) {
        inBrace = true;
        out += ch;
      } else {
        const closeIdx = text.indexOf("}", i + 1);
        if (closeIdx === -1) break;
        i = closeIdx;
      }
      continue;
    }
    if (ch === ";") {
      const nlIdx = text.indexOf("\n", i + 1);
      if (nlIdx === -1) break;
      i = nlIdx;
      if (parenDepth === 0) out += "\n";
      continue;
    }
    if (ch === "(") {
      if (parenDepth === 0) out += " ";
      parenDepth++;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
      if (parenDepth === 0) out += " ";
      continue;
    }
    if (parenDepth === 0) {
      out += ch;
    }
  }
  return out;
}

// Parse moves and clocks from PGN into an array of {moveNumber, white: {san, clk}, black: {san, clk}}
function parseMovesWithClocks(pgn) {
  if (!pgn || typeof pgn !== "string") return [];

  // Remove leading PGN tag pairs `[Tag "Value"]` while supporting movetext-only inputs.
  const withoutTags = pgn.replace(/^\s*(?:\[[^\r\n]*\]\s*)*/, "").trim();
  if (!withoutTags) return [];

  const movesText = stripPgnVariationsAndLineComments(withoutTags).trim();
  if (!movesText) return [];

  // Tokenize:
  // - brace comments "{...}" (including clock annotations like "{[%clk 0:05:00]}" or multi-tag comments)
  // - move number tokens "1." or "1..." (even when attached to SAN like "1.e4")
  // - Numeric Annotation Glyphs "$1", "$14" (even when attached to SAN like "e4$1")
  // - SAN / result tokens
  const tokenRe = /\{[^}]*\}|\d+\.+|\$\d+|(?:[^\s{}$]+)/g;
  const tokens = movesText.match(tokenRe) || [];

  const moves = [];
  let currentMove = null;
  let moveNumFromToken = null;
  let expectColor = "w"; // next SAN token is white by default

  for (const token of tokens) {
    // move number like "1." (white) or "1..." (black's turn)
    if (/^\d+\.+$/.test(token)) {
      moveNumFromToken = parseInt(token, 10);
      expectColor = token.indexOf("...") > -1 ? "b" : "w";
      continue;
    }

    // comment block "{...}" — extract [%clk ...] from anywhere inside the comment
    if (token.startsWith("{") && token.endsWith("}")) {
      const clkMatch = token.match(/\[%clk\s+([0-9:.]+)\]/i) || token.match(/\[%clk\s*([0-9:.]+)\]/i);
      if (clkMatch) {
        const clkSec = parseClockToSeconds(clkMatch[1]);
        const last = moves[moves.length - 1];
        if (expectColor === "b") {
          if (last && last.white) last.white.clk = clkSec;
        } else {
          if (last && last.black) last.black.clk = clkSec;
        }
      }
      continue;
    }

    // Numeric Annotation Glyphs ($1, $2, ...) or standalone move assessments (!, ?, ?!, !?) -> ignore
    if (/^\$\d+$/.test(token) || /^[!?]+$/.test(token)) continue;

    // game result token -> stop
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) break;

    if (expectColor === "w") {
      const mnum = moveNumFromToken || moves.length + 1;
      currentMove = { moveNumber: mnum, white: { san: token, clk: null }, black: null };
      moves.push(currentMove);
      expectColor = "b";
    } else {
      if (!currentMove) {
        const mnum = moveNumFromToken || moves.length + 1;
        currentMove = { moveNumber: mnum, white: { san: null, clk: null }, black: null };
        moves.push(currentMove);
      }
      currentMove.black = { san: token, clk: null };
      expectColor = "w";
      currentMove = null;
      moveNumFromToken = null;
    }
  }

  return moves;
}

// Compute per-move durations (in seconds) from parsed move list, an initialTime (seconds)
// and an increment (seconds) added back to the clock after each move, if available.
// If a move lacks a clock annotation, that side's previous clock becomes unknown (null) so the
// next annotated move does not falsely attribute multi-move elapsed time to a single ply.
// Returns flattened array of moves in order (index starting 0) with {index, ply, moveNumber, color, san, clkAfter, duration}
function computeDurations(parsedMoves, initialTime, increment, opts) {
  const inc = increment || 0;
  const options = opts || {};
  const useOngoingDailyRemaining = Boolean(options.isOngoingDaily);
  const useDailyDurationEncoding = Boolean(options.isDaily);
  const result = [];
  const prevClock = {
    w: initialTime == null ? null : initialTime,
    b: initialTime == null ? null : initialTime,
  };
  let plyIndex = 0;

  function recordHalfMove(halfMove, color, moveNumber) {
    if (!halfMove || !halfMove.san) return;
    const after = halfMove.clk;
    let dur = null;
    if (after != null && useOngoingDailyRemaining) {
      if (initialTime != null) {
        dur = initialTime - after;
        if (dur < 0) dur = 0;
      }
    } else if (after != null && useDailyDurationEncoding) {
      dur = after * 10;
    } else if (after != null && prevClock[color] != null) {
      dur = prevClock[color] + inc - after;
      if (dur < 0) dur = 0;
    }
    prevClock[color] = after != null ? after : null;
    result.push({
      index: plyIndex,
      ply: plyIndex + 1,
      moveNumber,
      color,
      san: halfMove.san,
      clkAfter: after,
      duration: dur,
    });
    plyIndex++;
  }

  for (const mv of parsedMoves) {
    const moveNumber = mv.moveNumber || Math.floor(plyIndex / 2) + 1;
    recordHalfMove(mv.white, "w", moveNumber);
    recordHalfMove(mv.black, "b", moveNumber);
  }
  return result;
}

// Compute summary timing statistics per side ("w" and "b") for a game's flatMoves.
function computeGameTimeStats(flatMoves, opts) {
  const options = opts || {};
  const troubleThreshold = Number.isFinite(options.troubleThresholdSec)
    ? options.troubleThresholdSec
    : 30;
  const isDaily = Boolean(options.isDaily);

  function statsForColor(color) {
    const sideMoves = (flatMoves || []).filter((m) => m.color === color);
    const timedMoves = sideMoves.filter((m) => Number.isFinite(m.duration));
    const totalTime = timedMoves.reduce((sum, m) => sum + Math.max(0, m.duration), 0);
    const avgTime = timedMoves.length > 0 ? totalTime / timedMoves.length : null;
    let longestMove = null;
    for (const m of timedMoves) {
      if (!longestMove || m.duration > longestMove.duration) {
        longestMove = m;
      }
    }
    const timeTroubleMoves = isDaily
      ? 0
      : sideMoves.filter((m) => Number.isFinite(m.clkAfter) && m.clkAfter <= troubleThreshold).length;
    return {
      moveCount: sideMoves.length,
      timedMoveCount: timedMoves.length,
      isIncomplete: sideMoves.length > 0 && timedMoves.length < sideMoves.length,
      isEstimated: isDaily,
      totalTime: timedMoves.length > 0 ? totalTime : null,
      avgTime,
      longestMove,
      timeTroubleMoves,
    };
  }

  return {
    w: statsForColor("w"),
    b: statsForColor("b"),
  };
}

// Return the low-clock time-trouble threshold in seconds (10s for bullet, 30s otherwise).
function getTroubleThresholdSec(gameOrTimeClass) {
  const timeClass = typeof gameOrTimeClass === "string"
    ? gameOrTimeClass
    : (gameOrTimeClass && gameOrTimeClass.time_class);
  return timeClass === "bullet" ? 10 : 30;
}

// Build dual-clock burn curves, gap-safe segments, sawtooth-free time-lead bands,
// trouble threshold visibility, and longest-think markers for a game's flatMoves.
function buildClockCurveData(flatMoves, initialTimeSec, opts) {
  const options = opts || {};
  const userColor = options.userColor === "b" ? "b" : "w";
  const oppColor = userColor === "w" ? "b" : "w";
  const isDaily = Boolean(options.isDaily);
  const troubleThresholdSec = Number.isFinite(options.troubleThresholdSec)
    ? options.troubleThresholdSec
    : 30;

  if (isDaily || !Array.isArray(flatMoves) || flatMoves.length === 0) {
    return null;
  }

  let finiteClkCount = 0;
  for (const mv of flatMoves) {
    if (mv && Number.isFinite(mv.clkAfter)) {
      finiteClkCount++;
    }
  }
  if (finiteClkCount < 2) {
    return null;
  }

  const totalPlies = flatMoves.length;
  const initClk = Number.isFinite(initialTimeSec) ? initialTimeSec : null;
  let clockW = initClk;
  let clockB = initClk;

  const states = [];
  const initUserSec = userColor === "w" ? clockW : clockB;
  const initOppSec = oppColor === "w" ? clockW : clockB;
  states.push({
    stateIndex: 0,
    moveIndex: -1,
    w: clockW,
    b: clockB,
    userSec: initUserSec,
    oppSec: initOppSec,
    leadSec: (Number.isFinite(initUserSec) && Number.isFinite(initOppSec))
      ? initUserSec - initOppSec
      : null,
    colorMoved: null,
    san: null,
    moveNumber: 0,
    duration: null,
  });

  let yMax = Math.max(initClk != null ? initClk : 0, 1);

  for (let i = 0; i < totalPlies; i++) {
    const mv = flatMoves[i];
    const clkAfter = mv && Number.isFinite(mv.clkAfter) ? mv.clkAfter : null;
    if (clkAfter != null && clkAfter > yMax) {
      yMax = clkAfter;
    }
    if (mv && mv.color === "w") {
      clockW = clkAfter;
    } else if (mv && mv.color === "b") {
      clockB = clkAfter;
    }
    const userSec = userColor === "w" ? clockW : clockB;
    const oppSec = oppColor === "w" ? clockW : clockB;
    states.push({
      stateIndex: i + 1,
      moveIndex: i,
      w: clockW,
      b: clockB,
      userSec,
      oppSec,
      leadSec: (Number.isFinite(userSec) && Number.isFinite(oppSec))
        ? userSec - oppSec
        : null,
      colorMoved: mv ? (mv.color || null) : null,
      san: mv ? (mv.san || null) : null,
      moveNumber: mv && mv.moveNumber ? mv.moveNumber : Math.floor(i / 2) + 1,
      duration: mv && Number.isFinite(mv.duration) ? mv.duration : null,
    });
  }

  // Gap-safe polyline segments for user and opponent clocks.
  const userSegments = [];
  const oppSegments = [];
  let curUserSeg = [];
  let curOppSeg = [];

  for (const st of states) {
    if (Number.isFinite(st.userSec)) {
      curUserSeg.push({ stateIndex: st.stateIndex, sec: st.userSec });
    } else if (curUserSeg.length > 0) {
      userSegments.push(curUserSeg);
      curUserSeg = [];
    }

    if (Number.isFinite(st.oppSec)) {
      curOppSeg.push({ stateIndex: st.stateIndex, sec: st.oppSec });
    } else if (curOppSeg.length > 0) {
      oppSegments.push(curOppSeg);
      curOppSeg = [];
    }
  }
  if (curUserSeg.length > 0) userSegments.push(curUserSeg);
  if (curOppSeg.length > 0) oppSegments.push(curOppSeg);

  // Sawtooth-free time-lead polygons sampled at full-move pairs (plus s=0 and final white ply if needed).
  const leadRuns = [];
  let curRun = [];
  for (let s = 0; s < states.length; s++) {
    const st = states[s];
    const isSamplePoint =
      s === 0 ||
      st.colorMoved === "b" ||
      (s === totalPlies && st.colorMoved === "w");
    if (!isSamplePoint) continue;

    if (Number.isFinite(st.userSec) && Number.isFinite(st.oppSec)) {
      curRun.push({
        stateIndex: st.stateIndex,
        userSec: st.userSec,
        oppSec: st.oppSec,
        leadSec: st.leadSec,
      });
    } else if (curRun.length > 0) {
      leadRuns.push(curRun);
      curRun = [];
    }
  }
  if (curRun.length > 0) leadRuns.push(curRun);

  const leadBands = [];
  for (const run of leadRuns) {
    if (run.length < 2) continue;
    let activeBand = null;

    const pushSeg = (kind, a, b) => {
      if (activeBand && activeBand.kind === kind) {
        activeBand.points.push({ stateIndex: b.stateIndex, userSec: b.userSec, oppSec: b.oppSec });
      } else {
        if (activeBand && activeBand.points.length >= 2) {
          leadBands.push(activeBand);
        }
        activeBand = {
          kind,
          points: [
            { stateIndex: a.stateIndex, userSec: a.userSec, oppSec: a.oppSec },
            { stateIndex: b.stateIndex, userSec: b.userSec, oppSec: b.oppSec },
          ],
        };
      }
    };

    const closeBand = () => {
      if (activeBand && activeBand.points.length >= 2) {
        leadBands.push(activeBand);
      }
      activeBand = null;
    };

    for (let i = 0; i < run.length - 1; i++) {
      const p0 = run[i];
      const p1 = run[i + 1];
      if ((p0.leadSec > 0 && p1.leadSec < 0) || (p0.leadSec < 0 && p1.leadSec > 0)) {
        const t = p0.leadSec / (p0.leadSec - p1.leadSec);
        const sCross = p0.stateIndex + t * (p1.stateIndex - p0.stateIndex);
        const secCross = p0.userSec + t * (p1.userSec - p0.userSec);
        const cross = { stateIndex: sCross, userSec: secCross, oppSec: secCross };
        pushSeg(p0.leadSec > 0 ? "ahead" : "behind", p0, cross);
        closeBand();
        pushSeg(p1.leadSec > 0 ? "ahead" : "behind", cross, p1);
      } else if (p0.leadSec === 0 && p1.leadSec === 0) {
        closeBand();
      } else {
        const kind = (p0.leadSec > 0 || p1.leadSec > 0) ? "ahead" : "behind";
        pushSeg(kind, p0, p1);
        if (p1.leadSec === 0) {
          closeBand();
        }
      }
    }
    closeBand();
  }

  const ratio = troubleThresholdSec / yMax;
  const showTroubleLine =
    Number.isFinite(troubleThresholdSec) &&
    troubleThresholdSec > 0 &&
    ratio >= 0.04 &&
    ratio <= 0.35;

  let longestUser = null;
  let longestOpp = null;
  for (let s = 1; s < states.length; s++) {
    const st = states[s];
    if (!Number.isFinite(st.duration) || st.duration <= 0) continue;
    if (st.colorMoved === userColor && Number.isFinite(st.userSec)) {
      if (!longestUser || st.duration > longestUser.duration) {
        longestUser = {
          stateIndex: st.stateIndex,
          moveIndex: st.moveIndex,
          sec: st.userSec,
          duration: st.duration,
          san: st.san,
          moveNumber: st.moveNumber,
          color: st.colorMoved,
        };
      }
    } else if (st.colorMoved === oppColor && Number.isFinite(st.oppSec)) {
      if (!longestOpp || st.duration > longestOpp.duration) {
        longestOpp = {
          stateIndex: st.stateIndex,
          moveIndex: st.moveIndex,
          sec: st.oppSec,
          duration: st.duration,
          san: st.san,
          moveNumber: st.moveNumber,
          color: st.colorMoved,
        };
      }
    }
  }

  return {
    totalPlies,
    userSegments,
    oppSegments,
    leadBands,
    yMax,
    troubleThresholdSec,
    showTroubleLine,
    longestUser,
    longestOpp,
    states,
  };
}

// Map a move duration to a percentage width for the timeline bar.
function durationToBarPercent(duration, maxDuration, opts) {
  const options = opts || {};
  const minPercent = Number.isFinite(options.minPercent) ? options.minPercent : 2;
  const maxPercent = Number.isFinite(options.maxPercent) ? options.maxPercent : 100;
  const fallbackPercent = Number.isFinite(options.fallbackPercent) ? options.fallbackPercent : 15;
  const startPercent = Math.min(minPercent, maxPercent);
  const endPercent = Math.max(minPercent, maxPercent);

  if (!Number.isFinite(duration)) return fallbackPercent;

  const safeDuration = Math.max(0, duration);
  const safeMax = Number.isFinite(maxDuration) ? Math.max(0, maxDuration) : 0;
  if (safeMax <= 0) return fallbackPercent;
  if (endPercent === startPercent) return startPercent;

  const ratio = safeDuration / safeMax;
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  return startPercent + clampedRatio * (endPercent - startPercent);
}

// Build standard Chess.com monthly archive URL for a given username and date (defaults to current date).
function getCurrentMonthArchiveUrl(username, date) {
  const d = date instanceof Date ? date : (date ? new Date(date) : new Date());
  if (isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const cleanUsername = (username || "").trim().toLowerCase();
  if (!cleanUsername) return null;
  return `https://api.chess.com/pub/player/${encodeURIComponent(cleanUsername)}/games/${year}/${month}`;
}

// Check if an archive list already contains an archive for the specified year and month.
function hasArchiveForMonth(archiveUrls, year, month) {
  const monthStr = String(month).padStart(2, "0");
  const pattern = new RegExp(`/${year}/${monthStr}(?:/)?$`, "i");
  return (archiveUrls || []).some((url) => typeof url === "string" && pattern.test(url.trim()));
}

// Ensure that the current month's archive URL is present in the archive list.
function ensureCurrentMonthArchive(archiveUrls, username, date) {
  const list = Array.isArray(archiveUrls) ? archiveUrls.slice() : [];
  const d = date instanceof Date ? date : (date ? new Date(date) : new Date());
  if (isNaN(d.getTime())) return list;
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");

  if (hasArchiveForMonth(list, year, month)) {
    return list;
  }

  let currentMonthUrl = getCurrentMonthArchiveUrl(username, d);
  if (!currentMonthUrl && list.length > 0) {
    const lastUrl = list[list.length - 1];
    if (typeof lastUrl === "string") {
      const trimmed = lastUrl.trim();
      const inferred = trimmed.replace(/\/\d{4}\/\d{1,2}\/?$/, `/${year}/${month}`);
      if (inferred !== trimmed) currentMonthUrl = inferred;
    }
  }

  if (currentMonthUrl) {
    list.push(currentMonthUrl);
  }

  return list;
}

// Check whether an archive URL is strictly prior to the current UTC month (plus a 24h rollover grace window)
// and has a valid calendar month 01..12.
function isImmutablePastArchiveUrl(url, nowDate) {
  if (typeof url !== "string") return false;
  const m = url.trim().match(/\/games\/(\d{4})\/(\d{2})\/?$/i);
  if (!m) return false;
  const archiveYear = parseInt(m[1], 10);
  const archiveMonth = parseInt(m[2], 10);
  if (archiveMonth < 1 || archiveMonth > 12) return false;
  const d = nowDate instanceof Date ? nowDate : new Date();
  if (isNaN(d.getTime())) return false;
  const archiveEndUtcMs = Date.UTC(archiveYear, archiveMonth, 1, 0, 0, 0);
  const GRACE_MS = 24 * 60 * 60 * 1000;
  return d.getTime() >= archiveEndUtcMs + GRACE_MS;
}

function getSafeSessionStorage() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch (_e) {
    return null;
  }
}

function isValidArchivePayload(data) {
  return Boolean(data && typeof data === "object" && Array.isArray(data.games));
}

function cloneArchivePayload(data) {
  return { ...data, games: data.games.slice() };
}

// Wrap fetch with per-instance LRU memory + sessionStorage caching for immutable past monthly archives.
function createCachedArchiveFetch(baseFetch, opts) {
  const options = opts || {};
  const fetchFn = typeof baseFetch === "function" ? baseFetch : (u) => fetch(u);
  const storage = options.storage !== undefined ? options.storage : getSafeSessionStorage();
  const nowFn = typeof options.now === "function" ? options.now : () => new Date();
  const maxEntries = Number.isFinite(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : 12;
  const cachePrefix = "chess_time_archive:v1:";
  const memoryCache = new Map();

  function rememberInMemory(key, data) {
    if (memoryCache.has(key)) memoryCache.delete(key);
    memoryCache.set(key, data);
    while (memoryCache.size > maxEntries) {
      const oldestKey = memoryCache.keys().next().value;
      memoryCache.delete(oldestKey);
    }
  }

  function writeStorageWithEviction(key, serialized) {
    if (!storage) return;
    try {
      storage.setItem(cachePrefix + key, serialized);
    } catch (_err) {
      // Evict older archive entries on QuotaExceededError and retry once.
      try {
        const archiveKeys = [];
        for (let i = 0; i < (storage.length || 0); i++) {
          const k = typeof storage.key === "function" ? storage.key(i) : null;
          if (k && k.startsWith(cachePrefix)) archiveKeys.push(k);
        }
        for (const k of archiveKeys) {
          storage.removeItem(k);
        }
        storage.setItem(cachePrefix + key, serialized);
      } catch (_retryErr) {
        // Storage unavailable or payload larger than quota; rely on memoryCache only.
      }
    }
  }

  return async function cachedArchiveFetch(url) {
    const immutable = isImmutablePastArchiveUrl(url, nowFn());
    if (immutable) {
      if (memoryCache.has(url)) {
        const cachedData = memoryCache.get(url);
        rememberInMemory(url, cachedData);
        return { ok: true, status: 200, json: async () => cloneArchivePayload(cachedData) };
      }
      if (storage) {
        try {
          const raw = storage.getItem(cachePrefix + url);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (isValidArchivePayload(parsed)) {
              rememberInMemory(url, parsed);
              return { ok: true, status: 200, json: async () => cloneArchivePayload(parsed) };
            }
          }
        } catch (_e) {
          // Ignore storage read/parse errors and fall back to network
        }
      }
    }

    const res = await fetchFn(url);
    if (immutable && res && res.ok && typeof res.json === "function") {
      const data = await res.json();
      if (isValidArchivePayload(data)) {
        rememberInMemory(url, data);
        writeStorageWithEviction(url, JSON.stringify(data));
        return { ok: true, status: res.status || 200, json: async () => cloneArchivePayload(data) };
      }
      return { ok: true, status: res.status || 200, json: async () => data };
    }
    return res;
  };
}

function formatChessApiError(status, username, resource) {
  if (status === 404 && username) {
    return `User "${username}" was not found on Chess.com.`;
  }
  if (status === 429) {
    return "Chess.com API rate limit reached (429). Please wait a moment and try again.";
  }
  return `Could not fetch ${resource || "archives"}: ${status}`;
}

// Load recent monthly archives newest-first and return enough games for the UI.
// `archiveUrls` is expected oldest->newest (chess.com archives API order).
// When `opts.hasSyntheticCurrentMonth` is true and the newest (synthetic) archive returns an actual
// HTTP 404, that missing archive is excluded from `archivesLoaded` and `droppedLatestArchive` is true.
// Stops immediately on HTTP 429 rate-limit responses and surfaces `rateLimited` / `failedArchives`.
async function loadRecentGamesFromArchives(fetchImpl, archiveUrls, opts) {
  const options = opts || {};
  const minGames = Number.isFinite(options.minGames) ? options.minGames : 6;
  const minArchives = Number.isFinite(options.minArchives) ? options.minArchives : 0;
  const maxArchives = Number.isFinite(options.maxArchives) ? options.maxArchives : 4;
  const hasSyntheticCurrentMonth = Boolean(options.hasSyntheticCurrentMonth);
  const onArchiveLoadStart = typeof options.onArchiveLoadStart === "function"
    ? options.onArchiveLoadStart
    : null;
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : (u) => fetch(u);

  const sliceLimit = hasSyntheticCurrentMonth ? maxArchives + 1 : maxArchives;
  const recentArchives = (archiveUrls || []).slice(-sliceLimit).reverse();
  const games = [];
  const failedArchives = [];
  let archivesLoaded = 0;
  let droppedLatestArchive = false;
  let rateLimited = false;

  for (const [archiveIndex, archiveUrl] of recentArchives.entries()) {
    if (archivesLoaded >= maxArchives) break;
    if (onArchiveLoadStart) onArchiveLoadStart(archivesLoaded);
    let monthGames = [];
    let status = 0;
    let ok = false;
    try {
      const archiveRes = await fetchFn(archiveUrl);
      ok = Boolean(archiveRes && archiveRes.ok);
      status = archiveRes && typeof archiveRes.status === "number" ? archiveRes.status : 0;
      if (ok) {
        const monthData = await archiveRes.json();
        monthGames = monthData && Array.isArray(monthData.games) ? monthData.games : [];
      }
    } catch (err) {
      if (typeof console !== "undefined" && typeof console.warn === "function") {
        console.warn("Failed to load archive " + archiveUrl + ":", err);
      }
      monthGames = [];
    }

    if (archiveIndex === 0 && hasSyntheticCurrentMonth && !ok && status === 404) {
      droppedLatestArchive = true;
      continue;
    }

    if (!ok && status === 429) {
      rateLimited = true;
      failedArchives.push({ url: archiveUrl, status: 429 });
      break;
    }

    if (!ok) {
      failedArchives.push({ url: archiveUrl, status });
    }

    games.push(...monthGames);
    archivesLoaded++;
    if (games.length >= minGames && archivesLoaded >= minArchives) break;
  }

  return { games, archivesLoaded, droppedLatestArchive, failedArchives, rateLimited };
}

// Fetch in-progress daily games from Chess.com's Current Daily Chess endpoint
// (/pub/player/{username}/games). Non-fatal on error so completed archives still render.
async function loadOngoingDailyGames(fetchImpl, username) {
  const cleanUsername = (username || "").trim().toLowerCase();
  if (!cleanUsername) {
    return { games: [], ok: true, status: 200, rateLimited: false };
  }
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : (u) => fetch(u);
  const url = `https://api.chess.com/pub/player/${encodeURIComponent(cleanUsername)}/games`;
  try {
    const res = await fetchFn(url);
    const ok = Boolean(res && res.ok);
    const status = res && typeof res.status === "number" ? res.status : 0;
    if (!ok) {
      return { games: [], ok: false, status, rateLimited: status === 429 };
    }
    const data = await res.json();
    const rawGames = data && Array.isArray(data.games) ? data.games : [];
    const games = rawGames
      .filter((g) => g && typeof g === "object")
      .map((g) => normalizeOngoingDailyGame(g));
    return { games, ok: true, status: status || 200, rateLimited: false };
  } catch (err) {
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn("Failed to load ongoing daily games from " + url + ":", err);
    }
    return { games: [], ok: false, status: 0, rateLimited: false };
  }
}

// Merge archived (completed) games with ongoing daily games, preferring archived copies
// when Chess.com's cache briefly returns a just-finished game in both endpoints.
function mergeGamesWithOngoing(archivedGames, ongoingGames) {
  const archived = Array.isArray(archivedGames) ? archivedGames.slice() : [];
  const ongoing = Array.isArray(ongoingGames) ? ongoingGames : [];
  if (ongoing.length === 0) return archived;

  const seenKeys = new Set();
  function collectKeys(game) {
    const keys = [];
    if (!game || typeof game !== "object") return keys;
    const candidateUrls = [
      sanitizeChessComUrl(getPgnTag(game.pgn || "", "Link")),
      sanitizeChessComUrl(game.url),
    ];
    for (const url of candidateUrls) {
      if (!url) continue;
      keys.push("url:" + url.toLowerCase());
      const urlId = extractGameIdFromUrl(url);
      if (urlId) keys.push("id:" + urlId.toLowerCase());
    }
    const id = getGameId(game);
    if (id) keys.push("id:" + id.toLowerCase());
    if (game.uuid) keys.push("uuid:" + String(game.uuid).toLowerCase());
    return keys;
  }

  for (const g of archived) {
    for (const k of collectKeys(g)) seenKeys.add(k);
  }

  const merged = archived.slice();
  for (const g of ongoing) {
    const keys = collectKeys(g);
    if (keys.length > 0 && keys.some((k) => seenKeys.has(k))) continue;
    for (const k of keys) seenKeys.add(k);
    merged.push(g);
  }
  return merged;
}

const VARIANT_LABELS = Object.assign(Object.create(null), {
  chess960: "Chess960",
  bughouse: "Bughouse",
  kingofthehill: "King of the Hill",
  threecheck: "Three-Check",
  crazyhouse: "Crazyhouse",
  oddschess: "Odds Chess",
});

// Return a readable label for non-standard Chess.com variants, or null for standard chess.
function getVariantLabel(rules) {
  if (!rules || typeof rules !== "string") return null;
  const trimmed = rules.trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  if (key === "chess") return null;
  if (Object.prototype.hasOwnProperty.call(VARIANT_LABELS, key)) {
    return VARIANT_LABELS[key];
  }
  return trimmed;
}

function buildMemberUrl(username, suffix) {
  const cleanUser = (username || "").trim();
  if (!cleanUser) return null;
  return sanitizeChessComUrl(
    `https://www.chess.com/member/${encodeURIComponent(cleanUser)}${suffix || ""}`
  );
}

// Extract timestamped account milestones (last online, joined) from /pub/player/{username}.
function extractActivitiesFromProfile(profile, username) {
  if (!profile || typeof profile !== "object") return [];
  const profileUrl = sanitizeChessComUrl(profile.url) || buildMemberUrl(username, "");
  const out = [];
  if (Number.isFinite(profile.last_online) && profile.last_online > 0) {
    out.push({
      type: "last_online",
      category: "other",
      timestamp: profile.last_online,
      label: "Last online",
      detail: null,
      url: profileUrl,
    });
  }
  if (Number.isFinite(profile.joined) && profile.joined > 0) {
    out.push({
      type: "joined",
      category: "other",
      timestamp: profile.joined,
      label: "Joined Chess.com",
      detail: null,
      url: profileUrl,
    });
  }
  return out;
}

// Extract dated puzzle (tactics) and lesson rating milestones from /pub/player/{username}/stats.
// Puzzle Rush has no timestamp in the public API, so it is intentionally omitted.
function extractActivitiesFromStats(stats, username) {
  if (!stats || typeof stats !== "object") return [];
  const profileUrl = buildMemberUrl(username, "");
  const puzzleUrl = buildMemberUrl(username, "/stats/puzzles");
  const out = [];

  function formatRatingDetail(entry) {
    return entry && Number.isFinite(entry.rating) ? `rating ${entry.rating}` : null;
  }

  function addHighLow(section, cfg) {
    if (!section || typeof section !== "object") return;
    const high = section.highest;
    const low = section.lowest;
    const hasHigh = Boolean(high && typeof high === "object" && Number.isFinite(high.date) && high.date > 0);
    const hasLow = Boolean(low && typeof low === "object" && Number.isFinite(low.date) && low.date > 0);
    if (hasHigh && hasLow && high.date === low.date && formatRatingDetail(high) === formatRatingDetail(low)) {
      out.push({
        type: cfg.type,
        category: cfg.category,
        timestamp: high.date,
        label: cfg.singleLabel,
        detail: formatRatingDetail(high),
        url: cfg.url,
      });
      return;
    }
    if (hasHigh) {
      out.push({
        type: cfg.type,
        category: cfg.category,
        timestamp: high.date,
        label: cfg.highLabel,
        detail: formatRatingDetail(high),
        url: cfg.url,
      });
    }
    if (hasLow) {
      out.push({
        type: cfg.type,
        category: cfg.category,
        timestamp: low.date,
        label: cfg.lowLabel,
        detail: formatRatingDetail(low),
        url: cfg.url,
      });
    }
  }

  addHighLow(stats.tactics, {
    type: "puzzle",
    category: "puzzle",
    singleLabel: "Puzzle activity",
    highLabel: "Puzzle peak",
    lowLabel: "Puzzle low",
    url: puzzleUrl,
  });
  addHighLow(stats.lessons, {
    type: "lessons",
    category: "other",
    singleLabel: "Lessons activity",
    highLabel: "Lessons peak",
    lowLabel: "Lessons low",
    url: profileUrl,
  });

  return out;
}

// Extract club join timestamps from /pub/player/{username}/clubs.
// club.last_activity reflects the club itself rather than the player, so it is ignored.
// Avoid falling back to club["@id"], which is a raw api.chess.com JSON endpoint URL.
function extractActivitiesFromClubs(clubsData) {
  if (!clubsData || !Array.isArray(clubsData.clubs)) return [];
  const out = [];
  for (const club of clubsData.clubs) {
    if (!club || typeof club !== "object") continue;
    if (!Number.isFinite(club.joined) || club.joined <= 0) continue;
    const clubName = typeof club.name === "string" && club.name.trim() ? club.name.trim() : null;
    const clubUrl = sanitizeChessComUrl(club.url);
    out.push({
      type: "club",
      category: "other",
      timestamp: club.joined,
      label: "Joined club",
      detail: clubName,
      url: clubUrl,
    });
  }
  return out;
}

// Fetch profile, stats, and clubs serially (respecting Chess.com PubAPI rate-limit guidance)
// and extract timestamped player activities. Stops immediately on HTTP 429 or profile 404.
async function loadPlayerActivities(fetchImpl, username) {
  const cleanUsername = (username || "").trim().toLowerCase();
  if (!cleanUsername) {
    return { activities: [], ok: true, partialFailure: false, rateLimited: false, status: 200 };
  }
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : (u) => fetch(u);
  const encodedUser = encodeURIComponent(cleanUsername);
  const endpoints = [
    {
      name: "profile",
      url: `https://api.chess.com/pub/player/${encodedUser}`,
      extract: (data) => extractActivitiesFromProfile(data, username),
    },
    {
      name: "stats",
      url: `https://api.chess.com/pub/player/${encodedUser}/stats`,
      extract: (data) => extractActivitiesFromStats(data, username),
    },
    {
      name: "clubs",
      url: `https://api.chess.com/pub/player/${encodedUser}/clubs`,
      extract: (data) => extractActivitiesFromClubs(data),
    },
  ];

  const activities = [];
  let successCount = 0;
  let failureCount = 0;
  let rateLimited = false;
  let lastErrorStatus = 200;

  for (const ep of endpoints) {
    try {
      const res = await fetchFn(ep.url);
      const ok = Boolean(res && res.ok);
      const resStatus = res && typeof res.status === "number" ? res.status : 0;
      if (!ok) {
        failureCount++;
        lastErrorStatus = resStatus;
        if (resStatus === 429) {
          rateLimited = true;
          break;
        }
        if (ep.name === "profile" && resStatus === 404) {
          break;
        }
        continue;
      }
      const data = await res.json();
      activities.push(...ep.extract(data));
      successCount++;
    } catch (err) {
      failureCount++;
      lastErrorStatus = 0;
      if (typeof console !== "undefined" && typeof console.warn === "function") {
        console.warn(`Failed to load ${ep.name} activities from ${ep.url}:`, err);
      }
    }
  }

  const ok = !rateLimited && (successCount > 0 || failureCount === 0);
  return {
    activities,
    ok,
    partialFailure: failureCount > 0 && successCount > 0,
    rateLimited,
    status: ok ? 200 : lastErrorStatus,
  };
}


// URL & cross-page navigation helpers
function getUsernameFromUrl(searchStr) {
  const rawSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" && window.location ? window.location.search : "");
  const params = new URLSearchParams(rawSearch);
  return (params.get("user") || params.get("username") || "").trim();
}

function getGameIdFromUrl(searchStr) {
  const rawSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" && window.location ? window.location.search : "");
  const params = new URLSearchParams(rawSearch);
  return (params.get("game") || "").trim();
}

function syncNavLinks(username) {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
  const clean = (username || "").trim();
  const links = document.querySelectorAll("a[data-nav-page]");
  links.forEach((link) => {
    const basePage = link.getAttribute("data-nav-page");
    if (!basePage) return;
    if (clean) {
      const params = new URLSearchParams();
      params.set("user", clean);
      link.setAttribute("href", `${basePage}?${params.toString()}`);
    } else {
      link.setAttribute("href", basePage);
    }
  });
}

function updateUrlParams(updates) {
  if (typeof window === "undefined" || !window.location || !window.history || typeof window.history.replaceState !== "function") {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  params.delete("username");
  for (const [key, val] of Object.entries(updates || {})) {
    if (val == null || val === "") {
      params.delete(key);
    } else {
      params.set(key, String(val));
    }
  }
  const qs = params.toString();
  const pathname = window.location.pathname || "";
  const hash = window.location.hash || "";
  const newUrl = qs ? `${pathname}?${qs}${hash}` : `${pathname}${hash}`;
  window.history.replaceState(null, "", newUrl);
  if (updates && Object.prototype.hasOwnProperty.call(updates, "user")) {
    syncNavLinks(updates.user);
  }
}

function updateUsernameInUrl(username) {
  updateUrlParams({ user: (username || "").trim() });
}

// Build a deep-link URL to index.html for a specific game, or return null when the game has no ID.
function buildGameReviewUrl(game, username) {
  const gameId = getGameId(game);
  if (!gameId) return null;
  const params = new URLSearchParams();
  const cleanUser = (username || "").trim();
  if (cleanUser) params.set("user", cleanUser);
  params.set("game", gameId);
  return `index.html?${params.toString()}`;
}

function setStatusMessage(statusEl, message, isError) {
  if (!statusEl) return;
  statusEl.textContent = message || "";
  if (statusEl.classList && typeof statusEl.classList.toggle === "function") {
    statusEl.classList.toggle("error", Boolean(isError));
  }
}

// Position a fixed tooltip near (clientX, clientY) while strictly clamping within viewport bounds.
function positionTooltip(tooltipEl, clientX, clientY, offsetX, offsetY) {
  if (!tooltipEl) return;
  const ox = Number.isFinite(offsetX) ? offsetX : 12;
  const oy = Number.isFinite(offsetY) ? offsetY : 12;
  tooltipEl.style.display = "block";

  let left = clientX + ox;
  let top = clientY + oy;

  if (
    typeof window !== "undefined" &&
    Number.isFinite(window.innerWidth) &&
    Number.isFinite(window.innerHeight) &&
    typeof tooltipEl.getBoundingClientRect === "function"
  ) {
    const rect = tooltipEl.getBoundingClientRect();
    const w = rect && Number.isFinite(rect.width) ? rect.width : 0;
    const h = rect && Number.isFinite(rect.height) ? rect.height : 0;
    const margin = 8;
    if (w > 0 && left + w + margin > window.innerWidth) {
      left = clientX - w - ox;
    }
    if (h > 0 && top + h + margin > window.innerHeight) {
      top = clientY - h - oy;
    }
    const maxLeft = w > 0 ? Math.max(margin, window.innerWidth - w - margin) : Math.max(margin, window.innerWidth - margin);
    const maxTop = h > 0 ? Math.max(margin, window.innerHeight - h - margin) : Math.max(margin, window.innerHeight - margin);
    left = Math.min(maxLeft, Math.max(margin, left));
    top = Math.min(maxTop, Math.max(margin, top));
  }

  tooltipEl.style.left = left + "px";
  tooltipEl.style.top = top + "px";
}

// Piece point values used for material delta computation.
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// Piece order for display (least to most valuable, kings excluded).
const PIECE_ORDER = ["p", "n", "b", "r", "q"];

// Starting counts per side in a standard game.
const PIECE_START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

function countBoardPieces(chessInstanceOrBoard) {
  const board = typeof chessInstanceOrBoard.board === "function"
    ? chessInstanceOrBoard.board()
    : chessInstanceOrBoard;
  const counts = {
    w: Object.assign(Object.create(null), { p: 0, n: 0, b: 0, r: 0, q: 0 }),
    b: Object.assign(Object.create(null), { p: 0, n: 0, b: 0, r: 0, q: 0 }),
  };
  for (const row of board) {
    for (const sq of row) {
      if (
        sq &&
        sq.type !== "k" &&
        Object.prototype.hasOwnProperty.call(counts, sq.color) &&
        Object.prototype.hasOwnProperty.call(counts[sq.color], sq.type)
      ) {
        counts[sq.color][sq.type]++;
      }
    }
  }
  return counts;
}

// Compute which pieces have been captured for each color from a board snapshot.
// Optionally accepts `initialBoardOrInstance` for custom starting FEN positions.
function getCapturedPieces(chessInstanceOrBoard, initialBoardOrInstance) {
  const onBoard = countBoardPieces(chessInstanceOrBoard);
  const startByColor = initialBoardOrInstance
    ? countBoardPieces(initialBoardOrInstance)
    : { w: PIECE_START, b: PIECE_START };

  function capturedForColor(color) {
    const startCounts = startByColor[color];
    let visiblePromotions = 0;
    for (const pt of ["n", "b", "r", "q"]) {
      visiblePromotions += Math.max(0, onBoard[color][pt] - startCounts[pt]);
    }

    const pawnsGone = startCounts["p"] - onBoard[color]["p"];

    const captured = {};
    captured["p"] = Math.max(0, pawnsGone - visiblePromotions);
    for (const pt of ["n", "b", "r", "q"]) {
      captured[pt] = Math.max(0, startCounts[pt] - onBoard[color][pt]);
    }
    return captured;
  }

  const capturedByWhite = capturedForColor("b");
  const capturedByBlack = capturedForColor("w");

  let delta = 0;
  for (const pt of PIECE_ORDER) {
    delta += (onBoard.w[pt] - onBoard.b[pt]) * PIECE_VALUES[pt];
  }

  return { capturedByWhite, capturedByBlack, delta };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    el,
    DRAW_RESULTS,
    LOSS_RESULTS,
    fmtSeconds,
    parseClockToSeconds,
    parseTimeControl,
    getPgnTag,
    parsePgnTimestamp,
    getGameStartTime,
    getGameEndTime,
    sanitizeChessComUrl,
    getGameUrl,
    getGameId,
    matchesGameId,
    getGamePlayerName,
    isOngoingGame,
    normalizeOngoingDailyGame,
    getGamePlayerRating,
    getGamePerspective,
    getOutcomeForColor,
    getOutcomeClass,
    getOutcomeEmoji,
    getColorPieceEmoji,
    isBotGame,
    getGameTypeLabel,
    getGameResultMethod,
    parseMovesWithClocks,
    computeDurations,
    computeGameTimeStats,
    getTroubleThresholdSec,
    buildClockCurveData,
    durationToBarPercent,
    loadRecentGamesFromArchives,
    loadOngoingDailyGames,
    mergeGamesWithOngoing,
    getVariantLabel,
    extractActivitiesFromProfile,
    extractActivitiesFromStats,
    extractActivitiesFromClubs,
    loadPlayerActivities,
    getCurrentMonthArchiveUrl,
    ensureCurrentMonthArchive,
    isImmutablePastArchiveUrl,
    createCachedArchiveFetch,
    formatChessApiError,
    getUsernameFromUrl,
    getGameIdFromUrl,
    syncNavLinks,
    updateUrlParams,
    updateUsernameInUrl,
    buildGameReviewUrl,
    setStatusMessage,
    positionTooltip,
    getCapturedPieces,
    PIECE_ORDER,
    PIECE_VALUES,
    PIECE_START,
  };
}
