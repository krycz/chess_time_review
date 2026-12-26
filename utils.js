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
  if (!s) return null;
  const rawParts = s.split(":");
  if (rawParts.some((part) => part === "")) return null;
  const parts = rawParts.map((p) => Number(p));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 4) return parts[0] * 86400 + parts[1] * 3600 + parts[2] * 60 + parts[3];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

// Parse a chess.com/PGN TimeControl string into { initial, increment } in seconds.
// Supported formats:
//  - "600"        -> 600s, no increment
//  - "600+5"      -> 600s initial, 5s increment per move
//  - "1/259200"   -> daily/correspondence: N days per move (converted to seconds), no increment
// Returns { initial: number|null, increment: number }
function parseTimeControl(tc) {
  if (!tc) return { initial: null, increment: 0 };
  if (tc.indexOf("/") > -1) {
    const [, secondsStr] = tc.split("/");
    const seconds = parseInt(secondsStr, 10);
    return { initial: Number.isFinite(seconds) ? seconds : null, increment: 0 };
  }
  if (tc.indexOf("+") > -1) {
    const [initStr, incStr] = tc.split("+");
    const initial = parseInt(initStr, 10);
    const increment = parseInt(incStr, 10);
    return {
      initial: Number.isFinite(initial) ? initial : null,
      increment: Number.isFinite(increment) ? increment : 0,
    };
  }
  const initial = parseInt(tc, 10);
  return { initial: Number.isFinite(initial) ? initial : null, increment: 0 };
}

// Extract tag value from PGN tags (handles escaped quotes and regex-safe tag names).
function getPgnTag(pgn, tag) {
  if (!pgn || !tag) return null;
  const escapedTag = String(tag).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("\\[" + escapedTag + '\\s+"((?:\\\\.|[^"\\\\])*)"\\]');
  const m = pgn.match(re);
  if (!m || !m[1]) return null;
  return m[1].replace(/\\(["\\])/g, "$1");
}

// Parse PGN UTC date + time tags (e.g. Date/StartTime, UTCDate/UTCTime, EndDate/EndTime) to Unix seconds.
function parsePgnTimestamp(pgn, dateTag, timeTag) {
  const d = getPgnTag(pgn, dateTag);
  const t = getPgnTag(pgn, timeTag);
  if (!d || !t || /\?/.test(d) || /\?/.test(t)) return null;
  const ts = Math.floor(Date.parse(d.replace(/\./g, "-") + "T" + t + "Z") / 1000);
  return Number.isFinite(ts) ? ts : null;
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

// Extract the Chess.com URL for a game from PGN [Link "..."] or game.url.
function getGameUrl(game) {
  if (!game) return null;
  return getPgnTag(game.pgn || "", "Link") || game.url || null;
}

// Extract a stable, URL-friendly identifier for a game (e.g. "live/123456" or "daily/98765").
function getGameId(game) {
  if (!game) return null;
  const url = getGameUrl(game);
  if (url) {
    const m = url.match(/\/game\/((?:live|daily)\/\d+|\d+)/i);
    if (m) return m[1].toLowerCase();
    const tail = url.replace(/\/+$/, "").split("/").pop();
    if (tail) return tail;
  }
  if (game.uuid) return String(game.uuid);
  if (game.id != null) return String(game.id);
  if (game.end_time) return String(game.end_time);
  return null;
}

// Match a game against a target ID from `?game=...` (supports "live/123", "123", uuid, or full URL).
function matchesGameId(game, targetId) {
  if (!game || !targetId) return false;
  const cleanTarget = String(targetId).trim().toLowerCase();
  if (!cleanTarget) return false;
  const id = getGameId(game);
  if (id && id.toLowerCase() === cleanTarget) return true;
  if (id && id.includes("/") && id.split("/").pop() === cleanTarget) return true;
  const url = getGameUrl(game);
  if (url && url.toLowerCase() === cleanTarget) return true;
  if (game.uuid && String(game.uuid).toLowerCase() === cleanTarget) return true;
  return false;
}

function getGamePlayerName(player, fallback) {
  const fb = fallback === undefined ? "" : fallback;
  if (!player) return fb;
  if (typeof player === "string") return player;
  return player.username || fb;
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
  const effectiveColor = perspective.myColor || "b";
  return getOutcomeForColor(game, effectiveColor);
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
  const emojiMap = {
    bullet: "🚀",
    blitz: "⚡",
    rapid: "⏱️",
    daily: "📅",
  };
  const emoji = emojiMap[timeClass] || "♟️";

  if (!tc) return emoji;

  const { initial, increment } = parseTimeControl(tc);
  if (initial == null) return emoji;

  if (timeClass === "daily") {
    const days = initial / 86400;
    const daysStr = Number.isInteger(days) ? days : days.toFixed(1);
    return `${emoji} ${daysStr}d/move`;
  } else {
    const minutes = initial / 60;
    const minStr = Number.isInteger(minutes) ? minutes : minutes.toFixed(1);
    return `${emoji} ${minStr}+${increment}`;
  }
}

// Describe how a game was won or lost for a player.
// Examples: "Won by checkmate", "Lost on time", "Won by resignation".
function getGameResultMethod(myResult, oppResult, outcome) {
  const resultMethods = {
    checkmated: "by checkmate",
    resigned: "by resignation",
    timeout: "on time",
    abandoned: "by abandonment",
  };

  const isWin = outcome === "win" || myResult === "win" || LOSS_RESULTS.has(oppResult);
  const isLoss = outcome === "loss" || LOSS_RESULTS.has(myResult) || oppResult === "win";

  if (!isWin && !isLoss) return null;

  const cause = resultMethods[oppResult] || resultMethods[myResult];
  const verb = isWin ? "Won" : "Lost";
  return cause ? `${verb} ${cause}` : null;
}

// Strip PGN sideline variations `(...)` and `;` line comments while keeping `{...}` comments intact.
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
        // Skip braced comment inside a variation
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
      parenDepth++;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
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
  // - move number tokens "1." or "1..." (or attached like "1.e4" split safely)
  // - SAN / NAG / result tokens
  const tokenRe = /\{[^}]*\}|\d+\.+|(?:[^\s{}]+)/g;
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

    // comment block "{...}" — check for [%clk ...] inside any comment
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

    // Handle SAN tokens that have a leading move number attached without space (e.g. "1.e4" or "1...e5")
    let sanToken = token;
    const attachedNum = token.match(/^(\d+)(\.+)([^\s.]+)$/);
    if (attachedNum) {
      moveNumFromToken = parseInt(attachedNum[1], 10);
      expectColor = attachedNum[2].length >= 3 ? "b" : "w";
      sanToken = attachedNum[3];
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(sanToken)) break;
    }

    // Otherwise it's a SAN token (move)
    if (expectColor === "w") {
      const mnum = moveNumFromToken || moves.length + 1;
      currentMove = { moveNumber: mnum, white: { san: sanToken, clk: null }, black: null };
      moves.push(currentMove);
      expectColor = "b";
    } else {
      if (!currentMove) {
        const mnum = moveNumFromToken || moves.length + 1;
        currentMove = { moveNumber: mnum, white: { san: null, clk: null }, black: null };
        moves.push(currentMove);
      }
      currentMove.black = { san: sanToken, clk: null };
      expectColor = "w";
      currentMove = null;
      moveNumFromToken = null;
    }
  }

  return moves;
}

// Compute per-move durations (in seconds) from parsed move list, an initialTime (seconds)
// and an increment (seconds) added back to the clock after each move, if available.
// Returns flattened array of moves in order (index starting 0) with {index, ply, moveNumber, color, san, clkAfter, duration}
function computeDurations(parsedMoves, initialTime, increment, opts) {
  const inc = increment || 0;
  const options = opts || {};
  const useDailyDurationEncoding = Boolean(options.isDaily);
  const result = [];
  const prevClock = {
    w: initialTime == null ? null : initialTime,
    b: initialTime == null ? null : initialTime,
  };
  let plyIndex = 0;
  for (const mv of parsedMoves) {
    const moveNumber = mv.moveNumber || Math.floor(plyIndex / 2) + 1;
    // White
    const w = mv.white;
    if (w && w.san) {
      const after = w.clk;
      let dur = null;
      if (after != null && useDailyDurationEncoding) {
        dur = after * 10;
      } else if (after != null && prevClock.w != null) {
        dur = prevClock.w + inc - after;
        if (dur < 0) dur = 0;
      }
      if (after != null) prevClock.w = after;
      result.push({
        index: plyIndex,
        ply: plyIndex + 1,
        moveNumber,
        color: "w",
        san: w.san,
        clkAfter: after,
        duration: dur,
      });
      plyIndex++;
    }
    // Black
    const b = mv.black;
    if (b && b.san) {
      const after = b.clk;
      let dur = null;
      if (after != null && useDailyDurationEncoding) {
        dur = after * 10;
      } else if (after != null && prevClock.b != null) {
        dur = prevClock.b + inc - after;
        if (dur < 0) dur = 0;
      }
      if (after != null) prevClock.b = after;
      result.push({
        index: plyIndex,
        ply: plyIndex + 1,
        moveNumber,
        color: "b",
        san: b.san,
        clkAfter: after,
        duration: dur,
      });
      plyIndex++;
    }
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

// Check whether an archive URL is strictly prior to the current UTC month (and therefore immutable).
function isImmutablePastArchiveUrl(url, nowDate) {
  if (typeof url !== "string") return false;
  const m = url.trim().match(/\/games\/(\d{4})\/(\d{2})\/?$/i);
  if (!m) return false;
  const archiveYear = parseInt(m[1], 10);
  const archiveMonth = parseInt(m[2], 10);
  const d = nowDate instanceof Date ? nowDate : new Date();
  const curYear = d.getUTCFullYear();
  const curMonth = d.getUTCMonth() + 1;
  return archiveYear < curYear || (archiveYear === curYear && archiveMonth < curMonth);
}

const memoryArchiveCache = new Map();

// Wrap fetch with sessionStorage + in-memory caching for immutable past monthly archives.
function createCachedArchiveFetch(baseFetch, opts) {
  const options = opts || {};
  const fetchFn = typeof baseFetch === "function" ? baseFetch : fetch;
  const storage = options.storage !== undefined
    ? options.storage
    : (typeof sessionStorage !== "undefined" ? sessionStorage : null);
  const nowFn = typeof options.now === "function" ? options.now : () => new Date();
  const cachePrefix = "chess_time_archive:v1:";

  return async function cachedArchiveFetch(url) {
    const immutable = isImmutablePastArchiveUrl(url, nowFn());
    if (immutable) {
      if (memoryArchiveCache.has(url)) {
        const cachedData = memoryArchiveCache.get(url);
        return { ok: true, status: 200, json: async () => cachedData };
      }
      if (storage) {
        try {
          const raw = storage.getItem(cachePrefix + url);
          if (raw) {
            const parsed = JSON.parse(raw);
            memoryArchiveCache.set(url, parsed);
            return { ok: true, status: 200, json: async () => parsed };
          }
        } catch (_e) {
          // Ignore storage read/parse errors and fall back to network
        }
      }
    }

    const res = await fetchFn(url);
    if (immutable && res && res.ok && typeof res.json === "function") {
      const data = await res.json();
      memoryArchiveCache.set(url, data);
      if (storage) {
        try {
          storage.setItem(cachePrefix + url, JSON.stringify(data));
        } catch (_e) {
          // Ignore quota exceeded errors
        }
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
// When `opts.hasSyntheticCurrentMonth` is true and the newest (synthetic) archive returns 404,
// that missing archive is excluded from `archivesLoaded` and `droppedLatestArchive` is set to true,
// so callers don't waste an archive slot or count a non-existent current month as loaded.
async function loadRecentGamesFromArchives(fetchImpl, archiveUrls, opts) {
  const options = opts || {};
  const minGames = Number.isFinite(options.minGames) ? options.minGames : 6;
  const minArchives = Number.isFinite(options.minArchives) ? options.minArchives : 0;
  const maxArchives = Number.isFinite(options.maxArchives) ? options.maxArchives : 4;
  const hasSyntheticCurrentMonth = Boolean(options.hasSyntheticCurrentMonth);
  const onArchiveLoadStart = typeof options.onArchiveLoadStart === "function"
    ? options.onArchiveLoadStart
    : null;
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : fetch;

  const sliceLimit = hasSyntheticCurrentMonth ? maxArchives + 1 : maxArchives;
  const recentArchives = (archiveUrls || []).slice(-sliceLimit).reverse();
  const games = [];
  let archivesLoaded = 0;
  let droppedLatestArchive = false;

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

    if (archiveIndex === 0 && hasSyntheticCurrentMonth && !ok && (status === 404 || status === 0)) {
      droppedLatestArchive = true;
      continue;
    }

    games.push(...monthGames);
    archivesLoaded++;
    if (games.length >= minGames && archivesLoaded >= minArchives) break;
  }

  return { games, archivesLoaded, droppedLatestArchive };
}

// URL & cross-page navigation helpers
function getUsernameFromUrl(searchStr) {
  const rawSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" && window.location ? window.location.search : "");
  const params = new URLSearchParams(rawSearch);
  return params.get("user") || params.get("username") || "";
}

function getGameIdFromUrl(searchStr) {
  const rawSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" && window.location ? window.location.search : "");
  const params = new URLSearchParams(rawSearch);
  return params.get("game") || "";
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
  updateUrlParams({ user: username });
}

function buildGameReviewUrl(game, username) {
  const params = new URLSearchParams();
  const cleanUser = (username || "").trim();
  if (cleanUser) params.set("user", cleanUser);
  const gameId = getGameId(game);
  if (gameId) params.set("game", gameId);
  const qs = params.toString();
  return qs ? `index.html?${qs}` : "index.html";
}

function setStatusMessage(statusEl, message, isError) {
  if (!statusEl) return;
  statusEl.textContent = message || "";
  if (statusEl.classList && typeof statusEl.classList.toggle === "function") {
    statusEl.classList.toggle("error", Boolean(isError));
  }
}

// Position a fixed tooltip near (clientX, clientY) while clamping within the viewport.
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
      left = Math.max(margin, clientX - w - ox);
    }
    if (h > 0 && top + h + margin > window.innerHeight) {
      top = Math.max(margin, clientY - h - oy);
    }
    left = Math.max(margin, left);
    top = Math.max(margin, top);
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
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  for (const row of board) {
    for (const sq of row) {
      if (sq && sq.type !== "k" && counts[sq.color] && counts[sq.color][sq.type] != null) {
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
    getGameUrl,
    getGameId,
    matchesGameId,
    getGamePlayerName,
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
    durationToBarPercent,
    loadRecentGamesFromArchives,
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
