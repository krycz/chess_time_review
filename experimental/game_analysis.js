// Experimental Game Analysis Module (Stockfish 19 Lite WASM + Maia-3 5M ONNX).
// Loaded strictly by experimental_loader.js when the user enables "Analysis (beta)".
// Results are cached purely client-side in IndexedDB (with in-memory fallback).

(function (globalScope) {
  "use strict";

  const SCHEMA_VERSION = 1;
  const STOCKFISH_VERSION = "19-lite-single";
  const STOCKFISH_JS_URL = "https://unpkg.com/stockfish@19.0.2/bin/stockfish-19-lite-single.js";
  const STOCKFISH_WASM_URL = "https://unpkg.com/stockfish@19.0.2/bin/stockfish-19-lite-single.wasm";
  const MAIA3_MODULE_URL = "https://cdn.jsdelivr.net/npm/maia3-js@0.2.0/web/+esm";
  const MAIA3_MODEL_URL = "https://cdn.jsdelivr.net/npm/maia3-js@0.2.0/models/maia3_5m.onnx";
  const ORT_WASM_PATHS = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/";
  const PASS1_DEPTH = 10;
  const PASS2_DEPTH = 15;
  const PASS2_MULTIPV = 2;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const SVG_HEIGHT = 76;

  const CLASSIFICATIONS = [
    [20, "blunder", "Blunder", "??"],
    [10, "mistake", "Mistake", "?"],
    [5, "inaccuracy", "Inaccuracy", "?!"],
  ];

  // ── Pure Evaluation & Scheduling Helpers (exported for Jest) ─────────────

  function cpToWinPercent(cp) {
    if (!Number.isFinite(cp)) return 50;
    const clamped = Math.max(-10000, Math.min(10000, cp));
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  }

  function mateToWinPercent(mate) {
    if (!Number.isFinite(mate) || mate === 0) return 50;
    return mate > 0 ? 100 : 0;
  }

  function evalToUserWinPercent(evalObj, userColor) {
    if (!evalObj || typeof evalObj !== "object") return 50;
    let whiteWin = 50;
    if (evalObj.mate === 0 && Number.isFinite(evalObj.cp)) whiteWin = evalObj.cp > 0 ? 100 : 0;
    else if (Number.isFinite(evalObj.mate)) whiteWin = mateToWinPercent(evalObj.mate);
    else if (Number.isFinite(evalObj.cp)) whiteWin = cpToWinPercent(evalObj.cp);
    return userColor === "b" ? 100 - whiteWin : whiteWin;
  }

  function classifyMove(winPctBefore, winPctAfter, isBestMove) {
    const before = Number.isFinite(winPctBefore) ? winPctBefore : 50;
    const after = Number.isFinite(winPctAfter) ? winPctAfter : 50;
    const loss = Math.max(0, before - after);
    if (isBestMove || loss < 1.5) return { key: "best", label: "Best", symbol: "★", loss };
    for (const [threshold, key, label, symbol] of CLASSIFICATIONS) {
      if (loss >= threshold) return { key, label, symbol, loss };
    }
    return { key: "good", label: "Good", symbol: "✓", loss };
  }

  function computeMoveAccuracy(winPctLoss) {
    const loss = Math.max(0, Number.isFinite(winPctLoss) ? winPctLoss : 0);
    return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
  }

  function computeGameAccuracy(accuracies) {
    const valid = Array.isArray(accuracies) ? accuracies.filter(Number.isFinite) : [];
    if (valid.length === 0) return 0;
    return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10;
  }

  function round3(n) {
    return Math.round(n * 1000) / 1000;
  }

  function clamp01(n) {
    return Math.max(0, Math.min(1, n));
  }

  // candidates: [{ uci, probability, winProbability }] from opponent's POV after their reply.
  function computeOpponentBlunderRisk(candidates, baseWinPct) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { blunderRisk: 0, practicalWinPct: 0.5, coveredProb: 0, topReplies: [] };
    }
    const base = Number.isFinite(baseWinPct) ? baseWinPct : 0.5;
    let blunderProb = 0;
    let weightedPlayerWin = 0;
    let totalProb = 0;

    const topReplies = candidates
      .filter((c) => c && typeof c.uci === "string" && Number.isFinite(c.probability))
      .map((c) => {
        const p = Math.max(0, c.probability);
        const oppWinAfter = Number.isFinite(c.winProbability) ? clamp01(c.winProbability) : base;
        const drop = base - oppWinAfter;
        const isBlunder = drop >= 0.15;
        totalProb += p;
        if (isBlunder) blunderProb += p;
        weightedPlayerWin += p * (1 - oppWinAfter);
        return { uci: c.uci, p: round3(p), oppWin: round3(oppWinAfter), drop: round3(drop), isBlunder };
      });

    return {
      blunderRisk: clamp01(round3(blunderProb)),
      practicalWinPct: clamp01(round3(totalProb > 0 ? weightedPlayerWin / totalProb : 1 - base)),
      coveredProb: clamp01(round3(totalProb)),
      topReplies,
    };
  }

  function parseUciInfoLine(line) {
    if (typeof line !== "string" || !line.startsWith("info ") || !line.includes(" score ")) return null;
    const depthMatch = line.match(/\bdepth\s+(\d+)/);
    const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
    const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
    if (!depthMatch || (!cpMatch && !mateMatch)) return null;
    const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
    const nodesMatch = line.match(/\bnodes\s+(\d+)/);
    const pvMatch = line.match(/\bpv\s+(.+)$/);
    const pv = pvMatch
      ? pvMatch[1].trim().split(/\s+/).filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m))
      : [];
    return {
      depth: parseInt(depthMatch[1], 10),
      multipv: multipvMatch ? parseInt(multipvMatch[1], 10) : 1,
      nodes: nodesMatch ? parseInt(nodesMatch[1], 10) : 0,
      cp: mateMatch ? null : parseInt(cpMatch[1], 10),
      mate: mateMatch ? parseInt(mateMatch[1], 10) : null,
      pv,
      bestMove: pv[0] || null,
    };
  }

  function formatEvalScore(evalObj) {
    if (!evalObj || typeof evalObj !== "object") return "—";
    if (Number.isFinite(evalObj.mate)) {
      if (evalObj.mate === 0) {
        return Number.isFinite(evalObj.cp) ? (evalObj.cp > 0 ? "+#" : "-#") : "M0";
      }
      return `${evalObj.mate > 0 ? "+" : "-"}M${Math.abs(evalObj.mate)}`;
    }
    if (Number.isFinite(evalObj.cp)) {
      const pawns = evalObj.cp / 100;
      return `${pawns > 0 ? "+" : ""}${pawns.toFixed(2)}`;
    }
    return "—";
  }

  async function computePgnSha256(pgn) {
    const input = String(pgn || "");
    if (globalScope && globalScope.crypto && globalScope.crypto.subtle && typeof TextEncoder === "function") {
      const digest = await globalScope.crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    if (typeof require === "function") {
      return require("crypto").createHash("sha256").update(input, "utf8").digest("hex");
    }
    throw new Error("SHA-256 Web Crypto unavailable.");
  }

  function buildSummaryFromPlies(plies, flatMoves) {
    const buckets = {
      w: { acc: [], blunder: 0, mistake: 0, inaccuracy: 0 },
      b: { acc: [], blunder: 0, mistake: 0, inaccuracy: 0 },
    };
    const moveCount = Array.isArray(flatMoves) ? flatMoves.length : 0;
    for (let i = 0; i < moveCount; i++) {
      const mv = flatMoves[i];
      const after = plies[i + 1];
      if (!mv || !plies[i] || !after) continue;
      const bucket = mv.color === "b" ? buckets.b : buckets.w;
      if (after.cls === "blunder" || after.cls === "mistake" || after.cls === "inaccuracy") {
        bucket[after.cls]++;
      }
      if (Number.isFinite(after.acc)) bucket.acc.push(after.acc);
    }
    const risks = plies.filter((p) => p && Number.isFinite(p.oppRisk)).map((p) => p.oppRisk);
    const avgRisk = risks.length > 0 ? round3(risks.reduce((a, b) => a + b, 0) / risks.length) : 0;

    return {
      whiteAccuracy: computeGameAccuracy(buckets.w.acc),
      blackAccuracy: computeGameAccuracy(buckets.b.acc),
      whiteBlunders: buckets.w.blunder,
      blackBlunders: buckets.b.blunder,
      whiteMistakes: buckets.w.mistake,
      blackMistakes: buckets.b.mistake,
      whiteInaccuracies: buckets.w.inaccuracy,
      blackInaccuracies: buckets.b.inaccuracy,
      plyCount: moveCount,
      avgOpponentBlunderRisk: clamp01(avgRisk),
    };
  }

  function uciToFromTo(uci) {
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
    return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  }

  function getSideToMoveFromFen(fen) {
    return typeof fen === "string" && fen.trim().split(/\s+/)[1] === "b" ? "b" : "w";
  }

  function normalizeEngineEvalToWhitePov(parsed, sideToMove) {
    if (!parsed) return { cp: null, mate: null };
    if (parsed.mate === 0) {
      return { cp: sideToMove === "b" ? 10000 : -10000, mate: 0 };
    }
    const mult = sideToMove === "b" ? -1 : 1;
    return {
      cp: Number.isFinite(parsed.cp) ? parsed.cp * mult : null,
      mate: Number.isFinite(parsed.mate) ? parsed.mate * mult : null,
    };
  }

  function applyStockfishEval(ply, res, side, depth) {
    const norm1 = normalizeEngineEvalToWhitePov(res && res.pv1, side);
    ply.cp = norm1.cp;
    ply.mate = norm1.mate;
    ply.best = (res && res.bestMove) || null;
    ply.d = depth;
    if (res && res.pv2) {
      const norm2 = normalizeEngineEvalToWhitePov(res.pv2, side);
      if (Number.isFinite(norm2.cp)) ply.cp2 = norm2.cp;
      if (Number.isFinite(norm2.mate)) ply.mate2 = norm2.mate;
    }
    return ply;
  }

  function orderIndicesBySwing(plies, activeIdx) {
    return plies.map((_, i) => i).sort((a, b) => {
      const score = (i) => (i === activeIdx ? -1000 : 0) - (plies[i] && Number.isFinite(plies[i].loss) ? plies[i].loss : 0);
      return score(a) - score(b);
    });
  }

  function selectTopDivergentOpponentPlies(plies, fens, userColor, limit) {
    const diff = (idx) => {
      const p = plies[idx];
      if (!p) return 0;
      const sf = (Number.isFinite(p.cp) || Number.isFinite(p.mate)) ? evalToUserWinPercent(p, userColor) / 100 : 0.5;
      const m = Number.isFinite(p.maiaWin) ? p.maiaWin : sf;
      return Math.abs(sf - m);
    };
    return fens
      .map((fen, idx) => ({ fen, idx }))
      .filter(({ fen }) => getSideToMoveFromFen(fen) !== userColor)
      .sort((a, b) => diff(b.idx) - diff(a.idx))
      .slice(0, limit)
      .map((x) => x.idx);
  }

  function enrichMoveClassifications(plies, flatMoves, moveUcis) {
    const moveCount = Array.isArray(flatMoves) ? flatMoves.length : 0;
    for (let i = 0; i < moveCount; i++) {
      const mv = flatMoves[i];
      const before = plies[i];
      const after = plies[i + 1];
      if (!mv || !before || !after) continue;
      if (!Number.isFinite(before.cp) && !Number.isFinite(before.mate)) continue;
      if (!Number.isFinite(after.cp) && !Number.isFinite(after.mate)) continue;
      const color = mv.color === "b" ? "b" : "w";
      const played = (moveUcis && moveUcis[i]) || "";
      const isBest = Boolean(played && before.best && before.best.toLowerCase() === played.toLowerCase());
      const cls = classifyMove(evalToUserWinPercent(before, color), evalToUserWinPercent(after, color), isBest);
      after.cls = cls.key;
      after.sym = cls.symbol;
      after.loss = Math.round(cls.loss * 10) / 10;
      after.acc = Math.round(computeMoveAccuracy(cls.loss) * 10) / 10;
    }
  }

  function getGameRatings(game) {
    const clamp = (r) => Math.max(400, Math.min(3500, Number.isFinite(r) ? Math.round(r) : 1500));
    return {
      white: clamp(game && game.white && game.white.rating),
      black: clamp(game && game.black && game.black.rating),
    };
  }

  function buildMaiaInput(fens, idx, ratings) {
    const fen = fens[idx];
    const side = getSideToMoveFromFen(fen);
    return {
      fen,
      priorFens: fens.slice(Math.max(0, idx - 8), idx),
      selfElo: side === "w" ? ratings.white : ratings.black,
      oppoElo: side === "w" ? ratings.black : ratings.white,
    };
  }

  const INSIGHT_KEYS = [
    "rushed",
    "blind_spot",
    "time_scramble",
    "computer_only",
    "wasted_clock",
    "creative",
    "trap",
    "good_think",
  ];

  const INSIGHT_META = {
    rushed: { icon: "⚡", short: "rushed", tone: "warn", title: "Rushed mistakes/blunders" },
    blind_spot: { icon: "🔍", short: "blind spot", tone: "danger", title: "Long-think mistakes/blunders" },
    time_scramble: { icon: "⏱", short: "scramble", tone: "danger", title: "Time-trouble mistakes/blunders" },
    computer_only: { icon: "🤖", short: "computer-only", tone: "muted", title: "Common human moves rated poorly by Stockfish" },
    wasted_clock: { icon: "⏳", short: "wasted", tone: "warn", title: "Long thinks in flat positions" },
    creative: { icon: "✦", short: "creative", tone: "accent", title: "Rare (<5% human) best moves" },
    trap: { icon: "🎭", short: "trap", tone: "accent", title: "High opponent blunder risk (≥30%)" },
    good_think: { icon: "✓", short: "good think", tone: "good", title: "Long thinks that found the best move in critical positions" },
  };

  function getLocalTroubleThresholdSec(game) {
    return game && game.time_class === "bullet" ? 10 : 30;
  }

  function formatDurationShort(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "—";
    if (sec < 60) return `${sec >= 10 || Number.isInteger(sec) ? Math.round(sec) : sec.toFixed(1)}s`;
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec % 60);
    if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }

  function computePositionCriticality(plyBefore) {
    if (!plyBefore) return null;
    if (!Number.isFinite(plyBefore.cp) && !Number.isFinite(plyBefore.mate)) return null;
    if (!Number.isFinite(plyBefore.cp2) && !Number.isFinite(plyBefore.mate2)) return null;
    const win1 = evalToUserWinPercent(plyBefore, "w");
    const win2 = Number.isFinite(plyBefore.mate2)
      ? mateToWinPercent(plyBefore.mate2)
      : cpToWinPercent(plyBefore.cp2);
    return Math.round(Math.abs(win1 - win2) * 10) / 10;
  }

  function computeSideMedianDuration(flatMoves, color) {
    if (!Array.isArray(flatMoves)) return null;
    const all = [];
    for (let i = 0; i < flatMoves.length; i++) {
      const mv = flatMoves[i];
      if (mv && mv.color === color && Number.isFinite(mv.duration) && mv.duration >= 0) {
        all.push({ idx: i, duration: mv.duration });
      }
    }
    if (all.length === 0) return null;
    const afterOpening = all.filter((x) => x.idx >= 2);
    const sample = (all.length >= 4 && afterOpening.length >= 2 ? afterOpening : all)
      .map((x) => x.duration)
      .sort((a, b) => a - b);
    const mid = Math.floor(sample.length / 2);
    return sample.length % 2 === 1 ? sample[mid] : (sample[mid - 1] + sample[mid]) / 2;
  }

  function computeMoveInsights(plyBefore, plyAfter, move, ctx) {
    const context = ctx || {};
    const isDaily = Boolean(context.isDaily);
    const medianDuration = context.medianDuration;
    const troubleThresholdSec = context.troubleThresholdSec;

    const criticality = computePositionCriticality(plyBefore);
    const duration = move && Number.isFinite(move.duration) ? move.duration : null;
    const clkAfter = move && Number.isFinite(move.clkAfter) ? move.clkAfter : null;
    const inTimeTrouble = Boolean(
      !isDaily && clkAfter !== null && Number.isFinite(troubleThresholdSec) && clkAfter <= troubleThresholdSec
    );
    const hasMedian = Number.isFinite(medianDuration) && medianDuration >= 0;
    const effectiveMedian = hasMedian ? Math.max(0.5, medianDuration) : 0;
    const isQuick = Boolean(
      duration !== null && hasMedian && duration <= effectiveMedian * 0.45 && (isDaily || duration <= 5)
    );
    const isLongThink = Boolean(
      duration !== null && hasMedian && duration >= Math.max(effectiveMedian * 2, isDaily ? 0 : 8)
    );

    const cls = plyAfter && plyAfter.cls;
    let taxonomy = null;
    if (cls === "blunder" || cls === "mistake") {
      if (inTimeTrouble) {
        taxonomy = { key: "time_scramble", icon: "⏱", label: "Time scramble", tone: "danger" };
      } else if (
        plyBefore &&
        plyBefore.best &&
        plyBefore.mBest &&
        plyBefore.best.toLowerCase() !== plyBefore.mBest.toLowerCase() &&
        Number.isFinite(plyAfter.pPlayed) &&
        plyAfter.pPlayed >= 0.25
      ) {
        taxonomy = { key: "computer_only", icon: "🤖", label: "Computer-only", tone: "muted" };
      } else if (isQuick) {
        taxonomy = { key: "rushed", icon: "⚡", label: "Rushed miss", tone: "warn" };
      } else if (isLongThink) {
        taxonomy = { key: "blind_spot", icon: "🔍", label: "Blind spot", tone: "danger" };
      }
    }

    let clockTag = null;
    if (isLongThink && criticality !== null && criticality < 4 && (cls === "best" || cls === "good")) {
      clockTag = { key: "wasted_clock", icon: "⏳", label: "Wasted clock", tone: "warn" };
    } else if (isLongThink && criticality !== null && criticality >= 12 && cls === "best") {
      clockTag = { key: "good_think", icon: "✓", label: "Good think", tone: "good" };
    }

    const creativeTag = (cls === "best" && plyAfter && Number.isFinite(plyAfter.pPlayed) && plyAfter.pPlayed < 0.05)
      ? { key: "creative", icon: "✦", label: "Creative find", tone: "accent" }
      : null;

    const trapTag = (plyAfter && Number.isFinite(plyAfter.oppRisk) && plyAfter.oppRisk >= 0.3)
      ? { key: "trap", icon: "🎭", label: `Trap ${Math.round(plyAfter.oppRisk * 100)}%`, tone: "accent" }
      : null;

    return { criticality, duration, inTimeTrouble, isQuick, isLongThink, taxonomy, clockTag, creativeTag, trapTag };
  }

  function makeSideInsightBucket(medianDuration) {
    const counts = {};
    const stateIndicesByKey = {};
    const moveIndicesByKey = {};
    for (const k of INSIGHT_KEYS) {
      counts[k] = 0;
      stateIndicesByKey[k] = [];
      moveIndicesByKey[k] = [];
    }
    return { medianDuration, counts, stateIndicesByKey, moveIndicesByKey };
  }

  function buildGameInsights(plies, flatMoves, game) {
    const isDaily = Boolean(game && game.time_class === "daily");
    const troubleThresholdSec = getLocalTroubleThresholdSec(game);
    const moves = Array.isArray(flatMoves) ? flatMoves : [];
    const safePlies = Array.isArray(plies) ? plies : [];
    const medians = {
      w: computeSideMedianDuration(moves, "w"),
      b: computeSideMedianDuration(moves, "b"),
    };
    const sides = {
      w: makeSideInsightBucket(medians.w),
      b: makeSideInsightBucket(medians.b),
    };
    const perMove = [];

    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      const color = move && move.color === "b" ? "b" : "w";
      const plyBefore = safePlies[i] || null;
      const plyAfter = safePlies[i + 1] || null;
      const stateIdx = i + 1;
      const insights = computeMoveInsights(plyBefore, plyAfter, move, {
        medianDuration: medians[color],
        troubleThresholdSec,
        isDaily,
      });
      const bucket = sides[color];
      for (const tag of [insights.taxonomy, insights.clockTag, insights.creativeTag, insights.trapTag]) {
        if (tag && tag.key && Object.prototype.hasOwnProperty.call(bucket.counts, tag.key)) {
          bucket.counts[tag.key]++;
          bucket.stateIndicesByKey[tag.key].push(stateIdx);
          bucket.moveIndicesByKey[tag.key].push(i);
        }
      }
      perMove.push({
        stateIdx,
        moveIdx: i,
        color,
        san: (move && move.san) || "",
        moveNumber: (move && move.moveNumber) || Math.floor(i / 2) + 1,
        cls: (plyAfter && plyAfter.cls) || null,
        loss: plyAfter && Number.isFinite(plyAfter.loss) ? plyAfter.loss : null,
        pPlayed: plyAfter && Number.isFinite(plyAfter.pPlayed) ? plyAfter.pPlayed : null,
        oppRisk: plyAfter && Number.isFinite(plyAfter.oppRisk) ? plyAfter.oppRisk : null,
        ...insights,
      });
    }

    return { isDaily, troubleThresholdSec, perMove, sides };
  }

  function buildStockfishPositionCommand(initialFen, fens, moveUcis, idx) {
    const startFen = initialFen || (Array.isArray(fens) ? fens[0] : "");
    if (!idx || idx <= 0) return `position fen ${startFen}`;
    if (startFen && Array.isArray(moveUcis) && moveUcis.length >= idx) {
      const prefix = moveUcis.slice(0, idx);
      if (prefix.every((m) => typeof m === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(m))) {
        return `position fen ${startFen} moves ${prefix.join(" ")}`;
      }
    }
    return `position fen ${(Array.isArray(fens) && fens[idx]) || startFen}`;
  }

  function getAnalysisEligibility(state) {
    if (!state || !state.game) return { ok: false, reason: "No game loaded" };
    if (state.game.rules && String(state.game.rules).toLowerCase() !== "chess") {
      return { ok: false, reason: `Unsupported variant (${state.game.rules})` };
    }
    if (!state.pgn) return { ok: false, reason: "No PGN available" };
    const pg = state.precomputedGame;
    if (pg && Number.isInteger(pg.desyncedAt) && pg.desyncedAt >= 0) {
      return { ok: false, reason: "Replay desynced (unsupported move)" };
    }
    return { ok: true, reason: "" };
  }

  // ── Client-Side IndexedDB Cache (with in-memory fallback) ──────────────────

  function createAnalysisCacheStore(opts) {
    const options = opts || {};
    const dbName = options.dbName || "ChessTimeAnalysisCache";
    const dbVersion = options.dbVersion || 1;
    const storeName = options.storeName || "analyses";
    const idb = options.indexedDB !== undefined
      ? options.indexedDB
      : (globalScope && globalScope.indexedDB ? globalScope.indexedDB : null);

    const memory = new Map();
    let dbPromise = null;

    function openDb() {
      if (!idb || typeof idb.open !== "function") return Promise.resolve(null);
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        try {
          const req = idb.open(dbName, dbVersion);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) {
              req.result.createObjectStore(storeName, { keyPath: "gameKey" });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch (_err) {
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function withStore(mode, fallback, run) {
      const db = await openDb();
      if (!db) return fallback();
      return new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
          if (!settled) {
            settled = true;
            resolve(val);
          }
        };
        try {
          const tx = db.transaction([storeName], mode);
          const req = run(tx.objectStore(storeName));
          let reqResult = null;
          req.onsuccess = () => {
            reqResult = req.result;
            if (mode !== "readwrite") finish({ ok: true, result: reqResult });
          };
          req.onerror = () => finish({ ok: false, result: null });
          tx.onerror = () => finish({ ok: false, result: null });
          tx.onabort = () => finish({ ok: false, result: null });
          if (mode === "readwrite") {
            tx.oncomplete = () => finish({ ok: true, result: reqResult });
          }
        } catch (_err) {
          finish({ ok: false, result: null });
        }
      });
    }

    const matchesHash = (entry, expected) =>
      Boolean(entry && typeof entry === "object" && (!expected || String(entry.pgnSha256 || "").toLowerCase() === String(expected).toLowerCase()));

    return {
      async get(gameKey, expectedPgnSha256) {
        if (!gameKey) return null;
        const { result } = await withStore("readonly", () => ({ ok: true, result: memory.get(gameKey) || null }), (s) => s.get(gameKey));
        return matchesHash(result, expectedPgnSha256) ? result : null;
      },
      async put(record) {
        if (!record || !record.gameKey) return false;
        const { ok } = await withStore("readwrite", () => { memory.set(record.gameKey, record); return { ok: true }; }, (s) => s.put(record));
        return ok;
      },
      async remove(gameKey) {
        if (!gameKey) return false;
        const { ok } = await withStore("readwrite", () => ({ ok: memory.delete(gameKey) }), (s) => s.delete(gameKey));
        return ok;
      },
      async clearAll() {
        memory.clear();
        const { ok } = await withStore("readwrite", () => ({ ok: true }), (s) => s.clear());
        return ok;
      },
    };
  }

  // ── Stockfish 19 Lite WASM Web Worker Pool ─────────────────────────────────

  function createStockfishWorkerInstance() {
    const blob = new Blob([`importScripts(${JSON.stringify(STOCKFISH_JS_URL)});`], { type: "application/javascript" });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(`${blobUrl}#${encodeURIComponent(STOCKFISH_WASM_URL)}`);

    let ready = false;
    let terminated = false;
    let readyResolve = null;
    let readyReject = null;
    let initTimer = null;
    let currentJob = null;

    const clearInitTimer = () => {
      if (initTimer !== null) {
        clearTimeout(initTimer);
        initTimer = null;
      }
    };

    const readyPromise = new Promise((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
      initTimer = setTimeout(() => {
        initTimer = null;
        if (!ready && readyReject) {
          const rej = readyReject;
          readyReject = null;
          rej(new Error("Stockfish WASM init timeout"));
        }
      }, 25000);
    });
    readyPromise.catch(() => {});

    const settlePending = (err) => {
      if (readyReject) {
        const rej = readyReject;
        readyReject = null;
        rej(err);
      }
      if (currentJob) {
        const job = currentJob;
        currentJob = null;
        job.reject(err);
      }
    };

    worker.onmessage = (ev) => {
      if (terminated) return;
      const line = typeof ev.data === "string" ? ev.data : String(ev.data || "");
      if (!ready) {
        if (line === "uciok") {
          worker.postMessage("setoption name Hash value 16");
          worker.postMessage("isready");
        } else if (line === "readyok") {
          ready = true;
          clearInitTimer();
          readyReject = null;
          if (readyResolve) readyResolve();
        }
        return;
      }
      if (!currentJob) return;
      if (line.startsWith("info ")) {
        const parsed = parseUciInfoLine(line);
        if (parsed) {
          const prev = currentJob.lines.get(parsed.multipv);
          if (!prev || parsed.depth >= prev.depth) currentJob.lines.set(parsed.multipv, parsed);
        }
      } else if (line.startsWith("bestmove ")) {
        const job = currentJob;
        currentJob = null;
        const bm = line.match(/^bestmove\s+(\S+)/);
        const pv1 = job.lines.get(1) || null;
        job.resolve({
          bestMove: (pv1 && pv1.bestMove) || (bm && bm[1] !== "(none)" ? bm[1] : null),
          pv1,
          pv2: job.lines.get(2) || null,
        });
      }
    };

    worker.onerror = (err) => {
      clearInitTimer();
      settlePending(err instanceof Error ? err : new Error("Stockfish worker error"));
    };

    worker.postMessage("uci");

    return {
      async evaluate(positionCmdOrFen, depth, multipv) {
        await readyPromise;
        if (terminated) throw new Error("Stockfish worker terminated");
        return new Promise((resolve, reject) => {
          currentJob = { lines: new Map(), resolve, reject };
          worker.postMessage(`setoption name MultiPV value ${Math.max(1, multipv || 1)}`);
          const cmd = typeof positionCmdOrFen === "string" && positionCmdOrFen.startsWith("position ")
            ? positionCmdOrFen
            : `position fen ${positionCmdOrFen}`;
          worker.postMessage(cmd);
          worker.postMessage(`go depth ${Math.max(1, depth || 10)}`);
        });
      },
      terminate() {
        if (terminated) return;
        terminated = true;
        clearInitTimer();
        settlePending(new Error("Analysis cancelled"));
        try {
          worker.postMessage("stop");
          worker.terminate();
        } catch (_err) {
          /* ignore */
        }
        URL.revokeObjectURL(blobUrl);
      },
    };
  }

  // ── DOM / SVG Builders ─────────────────────────────────────────────────────

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "on") Object.entries(v).forEach(([ev, fn]) => node.addEventListener(ev, fn));
        else if (k in node) node[k] = v;
        else node.setAttribute(k, String(v));
      }
    }
    for (const c of children.flat()) {
      if (c != null && c !== false) node.append(c);
    }
    return node;
  }

  function svgNode(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  }

  function pointsToPath(pts, xOf, yOf) {
    return pts.map((pt, i) => `${i === 0 ? "M" : "L"}${xOf(pt.idx).toFixed(2)} ${yOf(pt.y).toFixed(2)}`).join(" ");
  }

  // ── Controller State ───────────────────────────────────────────────────────

  let mounted = false;
  let cacheStore = createAnalysisCacheStore();
  let gameState = null;
  let timelineState = null;
  let moveState = { selectedMoveIndex: -1, stateIndex: 0, showAfter: false, displayOrientation: "w" };
  let navCallbacks = { selectMoveIndex: () => {}, selectStateIndex: () => {} };

  let currentAnalysis = null;
  let runGeneration = 0;
  let activeWorkers = [];
  let maiaInstance = null;
  let maiaLoadingPromise = null;
  let maiaEnabled = true;
  let maiaProgressAllowed = false;

  let panelEl = null;
  let statusEl = null;
  let summaryEl = null;
  let analyzeBtn = null;
  let reanalyzeBtn = null;
  let legendEl = null;
  let menuWrapEl = null;
  let menuBtnEl = null;
  let popoverEl = null;
  let lensButtons = {};
  let svgEl = null;
  let playheadEl = null;
  let readoutEl = null;
  let svgResizeObserver = null;
  let currentPlot = { left: 48, right: 588, top: 10, bottom: SVG_HEIGHT - 16 };
  let currentSvgWidth = 600;
  let activeLens = "overview";
  let menuOpen = false;
  let isAnalyzing = false;
  let cachedInsights = null;
  const statsChipCursors = new Map();
  const onDemandRiskInFlight = new Set();

  const LENS_DEFS = [
    ["overview", "Overview"],
    ["clock", "Clock"],
    ["human", "Human"],
  ];

  const LENS_LEGENDS = {
    overview: [
      ["analysis-swatch-sf", "Stockfish Win%"],
      ["analysis-swatch-maia", "Maia Win%"],
      ["analysis-swatch-blunder", "Blunder (??)"],
      ["analysis-swatch-trap", "Trap (≥30%)"],
      ["analysis-swatch-creative", "Creative (✦)"],
    ],
    clock: [
      ["analysis-swatch-bar", "Your think time"],
      ["analysis-swatch-crit", "Criticality (#1−#2)"],
      ["analysis-swatch-wasted", "Wasted clock (⏳)"],
      ["analysis-swatch-good", "Good think (✓)"],
      ["analysis-swatch-blunder", "Mistake/Blunder"],
    ],
    human: [
      ["analysis-swatch-human", "P(played) human %"],
      ["analysis-swatch-risk", "Opp blunder risk %"],
      ["analysis-swatch-creative", "Creative find (✦)"],
    ],
  };

  const getActiveGameKey = () => {
    if (!gameState || !gameState.gameId) return null;
    const color = gameState.userColor === "b" ? "b" : "w";
    return `chesscom:${gameState.gameId}:${color}`;
  };

  function getTotalPlies() {
    if (currentAnalysis && currentAnalysis.plies.length > 1) return currentAnalysis.plies.length - 1;
    return gameState && gameState.flatMoves ? Math.max(1, gameState.flatMoves.length) : 1;
  }

  function getFensAndMoveUcis() {
    if (!getAnalysisEligibility(gameState).ok) return { fens: [], moveUcis: [] };
    const pg = gameState && gameState.precomputedGame;
    if (!pg || !Array.isArray(pg.plies)) return { fens: [], moveUcis: [] };
    const flatMoves = (gameState && gameState.flatMoves) || [];
    const fens = [pg.initialFen];
    const moveUcis = pg.plies.map((p, i) => {
      fens.push(p.fenAfter);
      if (!p.from || !p.to) return "";
      const san = flatMoves[i] && flatMoves[i].san ? flatMoves[i].san : "";
      const promoMatch = san.match(/=([QRBN])/i);
      return `${p.from}${p.to}${promoMatch ? promoMatch[1].toLowerCase() : ""}`;
    });
    return { fens, moveUcis };
  }

  let currentStatus = { text: "Ready", variant: "" };

  function setPanelStatus(text, variant) {
    currentStatus = { text, variant: variant || "" };
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = "analysis-status" + (variant ? ` analysis-status-${variant}` : "");
  }

  function setMenuOpen(open) {
    menuOpen = Boolean(open);
    if (popoverEl && popoverEl.classList) popoverEl.classList.toggle("analysis-hidden", !menuOpen);
    if (menuBtnEl) menuBtnEl.setAttribute("aria-expanded", menuOpen ? "true" : "false");
  }

  function syncActionButtons() {
    const isCached = Boolean(currentAnalysis && currentAnalysis.cached);
    const maiaFailed = Boolean(
      isCached &&
      currentAnalysis.engineMeta &&
      currentAnalysis.engineMeta.maiaStatus === "failed" &&
      maiaEnabled
    );
    const eligible = getAnalysisEligibility(gameState).ok && Boolean(getActiveGameKey());
    if (analyzeBtn) {
      analyzeBtn.disabled = isAnalyzing || !eligible;
      analyzeBtn.textContent = maiaFailed ? "Retry Maia" : "Analyze";
      if (analyzeBtn.classList) {
        analyzeBtn.classList.toggle("analysis-hidden", isCached && !maiaFailed && !isAnalyzing);
      }
    }
    if (reanalyzeBtn) {
      reanalyzeBtn.disabled = isAnalyzing || !eligible;
    }
  }

  function clearBoardBestMoveArrow() {
    const overlay = document.getElementById("svgOverlay");
    if (overlay && typeof overlay.querySelectorAll === "function") {
      overlay.querySelectorAll(".analysis-best-arrow").forEach((n) => n.remove());
    }
  }

  function clearMoveListBadges() {
    const list = document.getElementById("movesList");
    if (list && typeof list.querySelectorAll === "function") {
      list.querySelectorAll(".analysis-move-badge").forEach((n) => n.remove());
    }
  }

  function clearGameStatsInjection() {
    const card = document.getElementById("gameStatsCard");
    if (card && typeof card.querySelectorAll === "function") {
      card.querySelectorAll(".analysis-stats-row").forEach((n) => n.remove());
    }
  }

  function disconnectSvgResizeObserver() {
    if (svgResizeObserver) {
      svgResizeObserver.disconnect();
      svgResizeObserver = null;
    }
  }

  function stopActiveWorkers() {
    const workers = activeWorkers;
    activeWorkers = [];
    workers.forEach((w) => w.terminate());
  }

  function resetAnalysisState() {
    ++runGeneration;
    stopActiveWorkers();
    maiaProgressAllowed = false;
    isAnalyzing = false;
    currentAnalysis = null;
    cachedInsights = null;
    statsChipCursors.clear();
    onDemandRiskInFlight.clear();
    clearBoardBestMoveArrow();
    clearMoveListBadges();
    clearGameStatsInjection();
    setMenuOpen(false);
    setPanelStatus("Ready");
    syncActionButtons();
  }

  function recomputeInsights() {
    if (!currentAnalysis || !Array.isArray(currentAnalysis.plies)) {
      cachedInsights = null;
      return null;
    }
    cachedInsights = buildGameInsights(
      currentAnalysis.plies,
      gameState && gameState.flatMoves,
      gameState && gameState.game
    );
    return cachedInsights;
  }

  async function persistCurrentAnalysis() {
    if (!currentAnalysis) return false;
    return cacheStore.put({
      gameKey: currentAnalysis.gameKey,
      pgnSha256: currentAnalysis.pgnSha256,
      schemaVersion: SCHEMA_VERSION,
      engineMeta: currentAnalysis.engineMeta,
      summary: currentAnalysis.summary,
      plies: currentAnalysis.plies,
      updatedAt: new Date().toISOString(),
    });
  }

  function renderBoardBestMoveArrow() {
    clearBoardBestMoveArrow();
    if (!currentAnalysis || !Array.isArray(currentAnalysis.plies) || typeof globalScope.drawArrow !== "function") return;
    const sIdx = Math.max(0, Math.min(currentAnalysis.plies.length - 1, moveState.stateIndex || 0));
    const ply = currentAnalysis.plies[sIdx];
    const coords = ply && ply.best ? uciToFromTo(ply.best) : null;
    if (!coords) return;
    if (!moveState.showAfter && gameState && gameState.precomputedGame && Array.isArray(gameState.precomputedGame.plies)) {
      const played = gameState.precomputedGame.plies[sIdx];
      if (played && played.from === coords.from && played.to === coords.to) return;
    }
    globalScope.drawArrow(coords.from, coords.to, {
      color: "#16a34a",
      append: true,
      opacity: 0.78,
      width: 2.0,
      className: "analysis-best-arrow",
    });
  }

  function renderMoveListBadges() {
    clearMoveListBadges();
    if (!currentAnalysis || !Array.isArray(currentAnalysis.plies)) return;
    const list = document.getElementById("movesList");
    if (!list || typeof list.querySelectorAll !== "function") return;
    list.querySelectorAll(".move-row").forEach((row, idx) => {
      const p = currentAnalysis.plies[idx + 1];
      if (!p || !["inaccuracy", "mistake", "blunder"].includes(p.cls)) return;
      const badge = h("span", {
        class: `analysis-move-badge analysis-cls-${p.cls}`,
        title: `${p.cls} (${p.loss || 0}% win-chance loss)`,
      }, p.sym || "");
      const timeEl = row.querySelector(".move-time");
      if (timeEl) row.insertBefore(badge, timeEl);
      else row.appendChild(badge);
    });
  }

  function renderGameStatsSummary() {
    clearGameStatsInjection();
    if (!currentAnalysis || !currentAnalysis.summary || !cachedInsights) {
      if (summaryEl) {
        summaryEl.textContent = "";
        if (summaryEl.classList) summaryEl.classList.add("analysis-hidden");
      }
      return;
    }

    const s = currentAnalysis.summary;
    const card = document.getElementById("gameStatsCard");
    const sideNodes = card && card.style && card.style.display !== "none" && typeof card.querySelectorAll === "function"
      ? Array.from(card.querySelectorAll(".stats-side[data-color]"))
      : [];

    if (sideNodes.length > 0) {
      if (summaryEl) {
        summaryEl.textContent = "";
        if (summaryEl.classList) summaryEl.classList.add("analysis-hidden");
      }
      for (const sideEl of sideNodes) {
        const color = sideEl.getAttribute("data-color") === "b" ? "b" : "w";
        const acc = color === "b" ? s.blackAccuracy : s.whiteAccuracy;
        const blunders = color === "b" ? s.blackBlunders : s.whiteBlunders;
        const mistakes = color === "b" ? s.blackMistakes : s.whiteMistakes;
        const errParts = [];
        if (blunders > 0) errParts.push(`${blunders}??`);
        if (mistakes > 0) errParts.push(`${mistakes}?`);
        if (errParts.length === 0) errParts.push("0??");

        const row = h("div", { class: "analysis-stats-row" },
          h("span", { class: "analysis-stats-acc" }, `Acc ${Number(acc || 0).toFixed(1)}%`),
          h("span", { class: "analysis-stats-errs" }, errParts.join(" "))
        );

        const sideInsights = cachedInsights.sides && cachedInsights.sides[color];
        if (sideInsights) {
          const chips = [];
          for (const key of INSIGHT_KEYS) {
            const count = sideInsights.counts[key] || 0;
            if (count <= 0) continue;
            const meta = INSIGHT_META[key];
            const moveIndices = (sideInsights.moveIndicesByKey && sideInsights.moveIndicesByKey[key]) || [];
            const chip = h("button", {
              type: "button",
              class: `analysis-stat-chip analysis-insight-${meta.tone}`,
              title: `${meta.title} (click to jump)`,
              on: {
                click: () => {
                  if (moveIndices.length === 0) return;
                  const cursorKey = `${color}:${key}`;
                  const prev = statsChipCursors.has(cursorKey) ? statsChipCursors.get(cursorKey) : -1;
                  const next = (prev + 1) % moveIndices.length;
                  statsChipCursors.set(cursorKey, next);
                  if (typeof navCallbacks.selectMoveIndex === "function") {
                    navCallbacks.selectMoveIndex(moveIndices[next]);
                  } else {
                    navCallbacks.selectStateIndex(moveIndices[next] + 1);
                  }
                },
              },
            }, `${meta.icon} ${count} ${meta.short}`);
            chips.push(chip);
            if (chips.length >= 3) break;
          }
          chips.forEach((chip) => row.appendChild(chip));
        }

        sideEl.appendChild(row);
      }
      return;
    }

    // Fallback summary for untimed games where #gameStatsCard is hidden.
    if (summaryEl) {
      const b = gameState && gameState.userColor === "b";
      summaryEl.textContent = `You ${(b ? s.blackAccuracy : s.whiteAccuracy).toFixed(1)}% (${b ? s.blackBlunders : s.whiteBlunders}??) · Opp ${(b ? s.whiteAccuracy : s.blackAccuracy).toFixed(1)}% (${b ? s.whiteBlunders : s.blackBlunders}??)`;
      if (summaryEl.classList) summaryEl.classList.remove("analysis-hidden");
    }
  }

  function renderLegend() {
    if (!legendEl) return;
    legendEl.innerHTML = "";
    const items = LENS_LEGENDS[activeLens] || LENS_LEGENDS.overview;
    for (const [cls, text] of items) {
      legendEl.appendChild(h("span", { class: "analysis-legend-item" },
        h("span", { class: cls, "aria-hidden": "true" }),
        h("span", null, text)));
    }
  }

  function setActiveLens(lens) {
    if (!LENS_LEGENDS[lens]) return;
    activeLens = lens;
    for (const [key, btn] of Object.entries(lensButtons)) {
      const isSelected = key === activeLens;
      if (btn.classList) btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      btn.setAttribute("tabindex", isSelected ? "0" : "-1");
    }
    renderLegend();
    drawEvalChart();
  }

  function refreshAnalysisViews() {
    recomputeInsights();
    syncActionButtons();
    renderLegend();
    drawEvalChart();
    renderGameStatsSummary();
    renderMoveListBadges();
  }

  function drawGridLines(svg, plot, rows) {
    for (const { y, label, mid } of rows) {
      const yStr = y.toFixed(2);
      svg.appendChild(svgNode("line", {
        class: mid ? "analysis-mid-line" : "analysis-grid-line",
        x1: plot.left, x2: plot.right, y1: yStr, y2: yStr,
      }));
      svg.appendChild(svgNode("text", {
        class: "analysis-axis-label", x: plot.left - 4, y: yStr,
        "text-anchor": "end", "dominant-baseline": "middle",
      }, label));
    }
  }

  const movePlotIndex = (moveIdx) => (moveState && moveState.showAfter ? moveIdx + 1 : moveIdx);

  function selectMoveByIndex(moveIdx) {
    if (typeof navCallbacks.selectMoveIndex === "function") {
      navCallbacks.selectMoveIndex(moveIdx);
    } else {
      navCallbacks.selectStateIndex(movePlotIndex(moveIdx));
    }
  }

  function attachMoveClick(node, moveIdx) {
    if (node && typeof node.addEventListener === "function") {
      node.addEventListener("click", (e) => {
        if (e && typeof e.stopPropagation === "function") e.stopPropagation();
        selectMoveByIndex(moveIdx);
      });
    }
    return node;
  }

  function drawCreativeDiamond(svg, cx, cy, titleText) {
    const r = 3.5;
    const d = `M${cx.toFixed(2)} ${(cy - r).toFixed(2)} L${(cx + r).toFixed(2)} ${cy.toFixed(2)} L${cx.toFixed(2)} ${(cy + r).toFixed(2)} L${(cx - r).toFixed(2)} ${cy.toFixed(2)} Z`;
    const path = svgNode("path", { class: "analysis-marker-creative", d },
      svgNode("title", null, titleText));
    svg.appendChild(path);
    return path;
  }

  function drawEmptyHint(svg, plot, text) {
    svg.appendChild(svgNode("text", {
      class: "analysis-empty-hint",
      x: ((plot.left + plot.right) / 2).toFixed(2),
      y: ((plot.top + plot.bottom) / 2).toFixed(2),
      "text-anchor": "middle",
      "dominant-baseline": "middle",
    }, text));
  }

  function drawOverviewLens(svg, xOf, yOf, plot, userColor) {
    drawGridLines(svg, plot, [
      { y: yOf(100), label: "100%" },
      { y: yOf(50), label: "50%", mid: true },
      { y: yOf(0), label: "0%" },
    ]);
    if (!currentAnalysis || !Array.isArray(currentAnalysis.plies) || currentAnalysis.plies.length === 0) return;

    const sfPoints = [];
    const maiaPoints = [];
    currentAnalysis.plies.forEach((p, idx) => {
      if (!p) return;
      if (Number.isFinite(p.cp) || Number.isFinite(p.mate)) sfPoints.push({ idx, y: evalToUserWinPercent(p, userColor) });
      if (Number.isFinite(p.maiaWin)) maiaPoints.push({ idx, y: p.maiaWin * 100 });
    });

    if (sfPoints.length >= 2) {
      const lineD = pointsToPath(sfPoints, xOf, yOf);
      const areaD = `${lineD} L${xOf(sfPoints[sfPoints.length - 1].idx).toFixed(2)} ${yOf(0).toFixed(2)} L${xOf(sfPoints[0].idx).toFixed(2)} ${yOf(0).toFixed(2)} Z`;
      svg.appendChild(svgNode("path", { class: "analysis-sf-area", d: areaD }));
      svg.appendChild(svgNode("path", { class: "analysis-sf-line", d: lineD }));
    }
    if (maiaPoints.length >= 2) {
      svg.appendChild(svgNode("path", { class: "analysis-maia-line", d: pointsToPath(maiaPoints, xOf, yOf) }));
    }

    currentAnalysis.plies.forEach((p, idx) => {
      if (!p) return;
      const cx = xOf(idx);
      const yPct = (Number.isFinite(p.cp) || Number.isFinite(p.mate))
        ? evalToUserWinPercent(p, userColor)
        : (Number.isFinite(p.maiaWin) ? p.maiaWin * 100 : 50);
      const cy = yOf(yPct);
      if (p.cls === "blunder" || p.cls === "mistake") {
        const marker = svgNode("circle", {
          class: `analysis-marker-${p.cls}`, cx: cx.toFixed(2), cy: cy.toFixed(2),
          r: p.cls === "blunder" ? "3.5" : "2.8",
        }, svgNode("title", null, `Ply ${idx}: ${p.sym || ""} (-${p.loss || 0}%)`));
        svg.appendChild(marker);
        if (idx > 0) attachMoveClick(marker, idx - 1);
      }
      if (Number.isFinite(p.oppRisk) && p.oppRisk >= 0.3) {
        const covNote = Number.isFinite(p.oppRiskCov) ? ` (top 5 replies, ${Math.round(p.oppRiskCov * 100)}% prob)` : "";
        svg.appendChild(svgNode("rect", {
          class: "analysis-marker-trap", x: (cx - 2.5).toFixed(2),
          y: (plot.bottom - 5).toFixed(2), width: "5", height: "5", rx: "1",
        }, svgNode("title", null, `High opp blunder risk: ≥${Math.round(p.oppRisk * 100)}%${covNote}`)));
      }
      const mi = idx > 0 && cachedInsights ? cachedInsights.perMove[idx - 1] : null;
      if (mi && mi.creativeTag) {
        const diamond = drawCreativeDiamond(svg, cx, cy, `Ply ${idx}: ✦ Creative find (${Math.round((p.pPlayed || 0) * 100)}% human)`);
        attachMoveClick(diamond, idx - 1);
      }
    });
  }

  function drawSvgBar(svg, xCenter, barW, plot, yTop, className, titleText) {
    const height = Math.max(2, plot.bottom - yTop);
    const rawX = xCenter - barW / 2;
    const clampedX = Math.max(plot.left, Math.min(plot.right - barW, rawX));
    const rect = svgNode("rect", {
      class: className,
      x: clampedX.toFixed(2),
      y: (plot.bottom - height).toFixed(2),
      width: barW.toFixed(2),
      height: height.toFixed(2),
      rx: "1",
    }, svgNode("title", null, titleText));
    svg.appendChild(rect);
    return rect;
  }

  function drawClockLens(svg, xOf, plot, userColor, totalPlies) {
    const plotW = Math.max(1, plot.right - plot.left);
    const plotH = Math.max(1, plot.bottom - plot.top);
    const moves = cachedInsights ? cachedInsights.perMove : [];
    const userTimed = moves.filter((m) => m.color === userColor && Number.isFinite(m.duration));
    if (userTimed.length === 0) {
      drawGridLines(svg, plot, [{ y: plot.top, label: "—" }, { y: plot.bottom, label: "0s" }]);
      drawEmptyHint(svg, plot, "No move timing data in this game");
      return;
    }

    const sorted = userTimed.map((m) => m.duration).sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const maxDur = Math.max(10, p95 > 0 ? p95 : sorted[sorted.length - 1]);
    drawGridLines(svg, plot, [
      { y: plot.top, label: formatDurationShort(maxDur) },
      { y: (plot.top + plot.bottom) / 2, label: formatDurationShort(maxDur / 2), mid: true },
      { y: plot.bottom, label: "0s" },
    ]);

    const yOfDur = (sec) => plot.bottom - Math.min(1, Math.max(0, sec / maxDur)) * plotH;
    const yOfCrit = (crit) => plot.bottom - Math.min(1, Math.max(0, crit / 50)) * plotH;

    const critPoints = userTimed
      .filter((m) => Number.isFinite(m.criticality))
      .map((m) => ({ idx: movePlotIndex(m.moveIdx), y: m.criticality }));
    if (critPoints.length >= 2) {
      svg.appendChild(svgNode("path", {
        class: "analysis-crit-line",
        d: pointsToPath(critPoints, xOf, yOfCrit),
      }));
    } else if (currentAnalysis) {
      svg.appendChild(svgNode("text", {
        class: "analysis-empty-hint",
        x: (plot.right - 2).toFixed(2),
        y: (plot.top + 8).toFixed(2),
        "text-anchor": "end",
      }, "d15 needed for criticality"));
    }

    const barW = Math.max(2, Math.min(8, (plotW / Math.max(1, totalPlies)) * 1.4));
    for (const m of userTimed) {
      let cls = "analysis-bar-normal";
      if (m.cls === "blunder" || m.cls === "mistake") cls = "analysis-bar-blunder";
      else if (m.clockTag && m.clockTag.key === "wasted_clock") cls = "analysis-bar-wasted";
      else if (m.clockTag && m.clockTag.key === "good_think") cls = "analysis-bar-good";

      const parts = [`${m.moveNumber}.${m.color === "b" ? ".." : ""} ${m.san}`, formatDurationShort(m.duration)];
      if (Number.isFinite(m.criticality)) parts.push(`Crit ${Math.round(m.criticality)}%`);
      if (m.taxonomy) parts.push(m.taxonomy.label);
      if (m.clockTag) parts.push(m.clockTag.label);

      const bar = drawSvgBar(svg, xOf(movePlotIndex(m.moveIdx)), barW, plot, yOfDur(m.duration), cls, parts.join(" · "));
      attachMoveClick(bar, m.moveIdx);
    }
  }

  function drawHumanLens(svg, xOf, yOf, plot, totalPlies) {
    drawGridLines(svg, plot, [
      { y: yOf(100), label: "100%" },
      { y: yOf(50), label: "50%", mid: true },
      { y: yOf(0), label: "0%" },
    ]);
    const plies = currentAnalysis && Array.isArray(currentAnalysis.plies) ? currentAnalysis.plies : [];
    const pPoints = [];
    const riskPlies = [];
    plies.forEach((p, idx) => {
      if (!p) return;
      if (Number.isFinite(p.pPlayed)) {
        const moveIdx = idx - 1;
        pPoints.push({ idx: idx > 0 ? movePlotIndex(moveIdx) : idx, moveIdx, y: p.pPlayed * 100 });
      }
      if (Number.isFinite(p.oppRisk)) riskPlies.push({ idx, oppRisk: p.oppRisk, oppRiskCov: p.oppRiskCov });
    });

    if (pPoints.length === 0 && riskPlies.length === 0) {
      drawEmptyHint(svg, plot, "Enable Maia human model in ⋮ to view human predictability");
      return;
    }

    const plotW = Math.max(1, plot.right - plot.left);
    const barW = Math.max(3, Math.min(8, (plotW / Math.max(1, totalPlies)) * 1.4));
    for (const rp of riskPlies) {
      const covNote = Number.isFinite(rp.oppRiskCov) ? ` (top 5 replies, ${Math.round(rp.oppRiskCov * 100)}% prob)` : "";
      drawSvgBar(
        svg,
        xOf(rp.idx),
        barW,
        plot,
        yOf(rp.oppRisk * 100),
        "analysis-risk-bar",
        `Ply ${rp.idx}: Opp blunder risk ≥${Math.round(rp.oppRisk * 100)}%${covNote}`
      );
    }

    if (pPoints.length >= 2) {
      svg.appendChild(svgNode("path", {
        class: "analysis-human-line",
        d: pointsToPath(pPoints, xOf, yOf),
      }));
    }

    pPoints.forEach((pt) => {
      const mi = pt.moveIdx >= 0 && cachedInsights ? cachedInsights.perMove[pt.moveIdx] : null;
      const cx = xOf(pt.idx);
      const cy = yOf(pt.y);
      if (mi && mi.creativeTag) {
        const diamond = drawCreativeDiamond(svg, cx, cy, `Ply ${pt.moveIdx + 1}: ✦ Creative find (${Math.round(pt.y)}% human)`);
        if (pt.moveIdx >= 0) attachMoveClick(diamond, pt.moveIdx);
      } else if (pt.y < 10) {
        const dot = svgNode("circle", {
          class: "analysis-marker-rare",
          cx: cx.toFixed(2),
          cy: cy.toFixed(2),
          r: "2.4",
        }, svgNode("title", null, `Ply ${pt.moveIdx + 1}: P(played) ${Math.round(pt.y)}%`));
        svg.appendChild(dot);
        if (pt.moveIdx >= 0) attachMoveClick(dot, pt.moveIdx);
      }
    });
  }

  function isOpponentToMoveAtPly(sIdx) {
    if (sIdx <= 0) return false;
    const pg = gameState && gameState.precomputedGame;
    const fenAfter = pg && Array.isArray(pg.plies) && pg.plies[sIdx - 1] ? pg.plies[sIdx - 1].fenAfter : null;
    if (!fenAfter) return false;
    const userColor = gameState && gameState.userColor === "b" ? "b" : "w";
    return getSideToMoveFromFen(fenAfter) !== userColor;
  }

  function drawEvalChart() {
    if (!svgEl) return;
    const totalPlies = getTotalPlies();
    const hasClock = Boolean(timelineState && timelineState.hasClockCurve && timelineState.plot);
    const svgWidth = hasClock ? timelineState.svgWidth : (svgEl.clientWidth > 180 ? Math.round(svgEl.clientWidth) : 600);
    const plot = hasClock
      ? { left: timelineState.plot.left, right: timelineState.plot.right, top: 8, bottom: SVG_HEIGHT - 16 }
      : { left: 42, right: Math.max(82, svgWidth - 12), top: 8, bottom: SVG_HEIGHT - 16 };

    currentSvgWidth = svgWidth;
    currentPlot = plot;
    const plotW = Math.max(1, plot.right - plot.left);
    const plotH = Math.max(1, plot.bottom - plot.top);
    const xOf = (sIdx) => plot.left + (sIdx / Math.max(1, totalPlies)) * plotW;
    const yOf = (winPct) => plot.bottom - (Math.max(0, Math.min(100, winPct)) / 100) * plotH;
    const userColor = gameState && gameState.userColor === "b" ? "b" : "w";

    svgEl.innerHTML = "";
    svgEl.setAttribute("viewBox", `0 0 ${svgWidth} ${SVG_HEIGHT}`);
    svgEl.setAttribute("aria-valuemax", String(totalPlies));

    if (activeLens === "clock") {
      drawClockLens(svgEl, xOf, plot, userColor, totalPlies);
    } else if (activeLens === "human") {
      drawHumanLens(svgEl, xOf, yOf, plot, totalPlies);
    } else {
      drawOverviewLens(svgEl, xOf, yOf, plot, userColor);
    }

    playheadEl = svgNode("line", { class: "analysis-playhead", x1: plot.left, x2: plot.left, y1: plot.top, y2: plot.bottom });
    svgEl.appendChild(playheadEl);
    updatePlayheadAndReadout();
  }

  function updatePlayheadAndReadout() {
    if (!playheadEl || !readoutEl) return;
    const totalPlies = getTotalPlies();
    const sIdx = Math.max(0, Math.min(totalPlies, moveState.stateIndex || 0));
    const x = (currentPlot.left + (sIdx / Math.max(1, totalPlies)) * Math.max(1, currentPlot.right - currentPlot.left)).toFixed(2);
    playheadEl.setAttribute("x1", x);
    playheadEl.setAttribute("x2", x);
    if (svgEl) svgEl.setAttribute("aria-valuenow", String(sIdx));

    readoutEl.innerHTML = "";
    const posPly = currentAnalysis && currentAnalysis.plies[sIdx];
    if (!posPly) {
      readoutEl.textContent = currentAnalysis
        ? "Analyzing position..."
        : "Click Analyze for Stockfish 19 + Maia-3 human blunder risk (cached locally in your browser).";
      return;
    }

    const selMoveIdx = Number.isInteger(moveState.selectedMoveIndex)
      ? moveState.selectedMoveIndex
      : (moveState.showAfter ? sIdx - 1 : sIdx);
    const moveCount = cachedInsights ? cachedInsights.perMove.length : 0;
    const hasSelMove = selMoveIdx >= 0 && selMoveIdx < moveCount;
    const mi = hasSelMove ? cachedInsights.perMove[selMoveIdx] : null;
    const movePly = hasSelMove ? currentAnalysis.plies[selMoveIdx + 1] : null;

    const primary = h("div", { class: "analysis-readout-primary" },
      h("span", null, `SF ${formatEvalScore(posPly)}${posPly.d ? ` (d${posPly.d})` : ""}`),
      posPly.best ? h("span", null, `Best: ${posPly.best}`) : null,
      movePly && movePly.cls ? h("span", { class: `analysis-readout-pill analysis-cls-${movePly.cls}` },
        `${movePly.sym || ""} ${movePly.cls}${movePly.loss >= 1.5 ? ` (-${movePly.loss}%)` : ""}`.trim()) : null
    );

    if (mi) {
      for (const tag of [mi.taxonomy, mi.clockTag, mi.creativeTag, mi.trapTag]) {
        if (tag) {
          const props = { class: `analysis-readout-pill analysis-insight-${tag.tone}` };
          if (tag.key === "trap" && movePly && Number.isFinite(movePly.oppRiskCov)) {
            props.title = `Lower bound across top 5 likely human replies (${Math.round(movePly.oppRiskCov * 100)}% of move probability)`;
          }
          primary.appendChild(h("span", props, `${tag.icon} ${tag.label}`));
        }
      }
    }

    let detail = "";
    if (activeLens === "clock") {
      const parts = [];
      if (mi && Number.isFinite(mi.duration)) parts.push(`Think ${formatDurationShort(mi.duration)}`);
      if (mi && Number.isFinite(mi.criticality)) parts.push(`Crit ${Math.round(mi.criticality)}%`);
      detail = parts.join(" · ");
    } else if (activeLens === "human") {
      const parts = [];
      if (movePly && Number.isFinite(movePly.pPlayed)) parts.push(`P(played) ${Math.round(movePly.pPlayed * 100)}%`);
      if (posPly.mBest) parts.push(`Human #1: ${posPly.mBest}`);
      detail = parts.join(" · ");
    } else if (Number.isFinite(posPly.maiaWin)) {
      detail = `Maia ${Math.round(posPly.maiaWin * 100)}%`;
    }
    if (detail) primary.appendChild(h("span", { class: "analysis-readout-detail" }, detail));

    readoutEl.appendChild(primary);

    if (Array.isArray(posPly.replies) && posPly.replies.length > 0) {
      const covNote = Number.isFinite(posPly.oppRiskCov)
        ? ` (top 5, ${Math.round(posPly.oppRiskCov * 100)}% prob)`
        : "";
      readoutEl.appendChild(h("div", { class: "analysis-replies" },
        h("span", null, `Likely human replies${covNote}:`),
        posPly.replies.slice(0, 4).map((r) =>
          h("span", r.isBlunder ? { class: "analysis-reply-blunder" } : null,
            `${r.uci} ${Math.round(r.p * 100)}%${r.isBlunder ? " (blunder)" : ""}`)
        )
      ));
    } else if (
      activeLens === "human" &&
      !isAnalyzing &&
      maiaEnabled &&
      !maiaInstance &&
      currentAnalysis &&
      currentAnalysis.cached &&
      !Number.isFinite(posPly.oppRisk) &&
      isOpponentToMoveAtPly(sIdx)
    ) {
      readoutEl.appendChild(h("div", { class: "analysis-replies" },
        h("button", {
          type: "button",
          class: "analysis-inline-action",
          on: { click: () => maybeFetchOnDemandMaiaReplies(sIdx, { allowLoad: true }) },
        }, "Check human replies (loads Maia-3)")
      ));
    }

    renderBoardBestMoveArrow();
    maybeFetchOnDemandMaiaReplies(sIdx);
  }

  function onDocumentClick(ev) {
    if (!menuOpen) return;
    if (!menuWrapEl || !ev || !ev.target || typeof menuWrapEl.contains !== "function" || !menuWrapEl.contains(ev.target)) {
      setMenuOpen(false);
    }
  }

  function onDocumentKeyDown(ev) {
    if (menuOpen && ev && ev.key === "Escape") {
      setMenuOpen(false);
      if (menuBtnEl && typeof menuBtnEl.focus === "function") menuBtnEl.focus();
    }
  }

  function ensurePanelMounted() {
    const card = document.getElementById("clockCurveCard");
    if (!card) return;
    const hasGame = Boolean(gameState && gameState.game && gameState.flatMoves && gameState.flatMoves.length > 0);
    if (!hasGame) {
      disconnectSvgResizeObserver();
      clearGameStatsInjection();
      if (panelEl && panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
      panelEl = null;
      return;
    }

    const hasClock = Boolean(timelineState && timelineState.hasClockCurve);
    card.style.display = "";

    if (!panelEl || !panelEl.isConnected || panelEl.parentNode !== card) {
      disconnectSvgResizeObserver();
      lensButtons = {};
      const lensKeys = LENS_DEFS.map(([k]) => k);
      const lensGroup = h("div", { class: "analysis-lens-group", role: "tablist", "aria-label": "Analysis view" },
        LENS_DEFS.map(([key, label], idx) => {
          const btn = h("button", {
            type: "button",
            role: "tab",
            tabindex: key === activeLens ? "0" : "-1",
            class: "analysis-lens-btn" + (key === activeLens ? " active" : ""),
            "aria-selected": key === activeLens ? "true" : "false",
            on: {
              click: () => setActiveLens(key),
              keydown: (e) => {
                if (!e) return;
                let nextIdx = -1;
                if (e.key === "ArrowRight") nextIdx = (idx + 1) % lensKeys.length;
                else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + lensKeys.length) % lensKeys.length;
                else if (e.key === "Home") nextIdx = 0;
                else if (e.key === "End") nextIdx = lensKeys.length - 1;
                if (nextIdx >= 0) {
                  if (typeof e.preventDefault === "function") e.preventDefault();
                  if (typeof e.stopPropagation === "function") e.stopPropagation();
                  const nextKey = lensKeys[nextIdx];
                  setActiveLens(nextKey);
                  if (lensButtons[nextKey] && typeof lensButtons[nextKey].focus === "function") {
                    lensButtons[nextKey].focus();
                  }
                }
              },
            },
          }, label);
          lensButtons[key] = btn;
          return btn;
        })
      );

      analyzeBtn = h("button", { type: "button", class: "analysis-btn", on: { click: () => runFullAnalysis(true) } }, "Analyze");
      statusEl = h("span", { class: "analysis-status" }, currentStatus.text);
      if (currentStatus.variant) statusEl.className = `analysis-status analysis-status-${currentStatus.variant}`;
      summaryEl = h("span", { class: "analysis-summary analysis-hidden" });

      reanalyzeBtn = h("button", {
        type: "button",
        class: "analysis-popover-item",
        on: {
          click: () => {
            setMenuOpen(false);
            runFullAnalysis(true);
          },
        },
      }, "Re-analyze game");

      const clearBtn = h("button", {
        type: "button",
        class: "analysis-popover-item",
        on: {
          click: async () => {
            setMenuOpen(false);
            resetAnalysisState();
            const gen = runGeneration;
            await cacheStore.clearAll();
            if (!mounted || gen !== runGeneration) return;
            setPanelStatus("Cache cleared");
            refreshAnalysisViews();
          },
        },
      }, "Clear local cache");

      const maiaCb = h("input", {
        type: "checkbox",
        checked: maiaEnabled,
        on: {
          change: () => {
            maiaEnabled = Boolean(maiaCb.checked);
            syncActionButtons();
          },
        },
      });

      popoverEl = h("div", { class: "analysis-popover analysis-hidden", role: "group", "aria-label": "Analysis options" },
        h("label", { class: "analysis-popover-item analysis-toggle" }, maiaCb, h("span", null, "Maia human model")),
        reanalyzeBtn,
        clearBtn,
        h("div", { class: "analysis-popover-note" }, "Stored locally in IndexedDB")
      );

      menuBtnEl = h("button", {
        type: "button",
        class: "analysis-btn analysis-btn-secondary analysis-menu-btn",
        "aria-label": "Analysis options",
        "aria-haspopup": "true",
        "aria-expanded": "false",
        on: { click: () => setMenuOpen(!menuOpen) },
      }, "⋮");

      menuWrapEl = h("div", { class: "analysis-menu-wrap" }, menuBtnEl, popoverEl);
      legendEl = h("div", { class: "analysis-legend" });

      svgEl = svgNode("svg", {
        class: "analysis-svg",
        viewBox: `0 0 600 ${SVG_HEIGHT}`,
        tabindex: "0",
        role: "slider",
        "aria-orientation": "horizontal",
        "aria-label": "Analysis timeline",
        "aria-valuemin": "0",
        "aria-valuemax": String(getTotalPlies()),
        "aria-valuenow": "0",
      });
      svgEl.addEventListener("click", (e) => {
        if (!e || !Number.isFinite(e.clientX) || typeof svgEl.getBoundingClientRect !== "function") return;
        const rect = svgEl.getBoundingClientRect();
        if (!rect || !(rect.width > 0)) return;
        const viewX = ((e.clientX - rect.left) / rect.width) * currentSvgWidth;
        const clampedX = Math.max(currentPlot.left, Math.min(currentPlot.right, viewX));
        const frac = (clampedX - currentPlot.left) / Math.max(1, currentPlot.right - currentPlot.left);
        const total = getTotalPlies();
        navCallbacks.selectStateIndex(Math.max(0, Math.min(total, Math.round(frac * total))));
      });
      svgEl.addEventListener("keydown", (e) => {
        if (!e || e.metaKey || e.ctrlKey || e.altKey) return;
        const total = getTotalPlies();
        const cur = Math.max(0, Math.min(total, moveState.stateIndex || 0));
        let next = null;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = cur - 1;
        else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = cur + 1;
        else if (e.key === "PageDown") next = cur - 10;
        else if (e.key === "PageUp") next = cur + 10;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = total;
        if (next === null) return;
        if (typeof e.preventDefault === "function") e.preventDefault();
        if (typeof e.stopPropagation === "function") e.stopPropagation();
        navCallbacks.selectStateIndex(Math.max(0, Math.min(total, next)));
      });

      readoutEl = h("div", { class: "analysis-readout" });
      panelEl = h("div", { class: "analysis-panel" },
        h("div", { class: "analysis-toolbar" },
          lensGroup,
          analyzeBtn,
          statusEl,
          summaryEl,
          menuWrapEl),
        legendEl,
        svgEl,
        readoutEl
      );
      card.appendChild(panelEl);
    }

    panelEl.classList.toggle("analysis-panel-standalone", !hasClock);

    // On Daily games without a clock curve, observe svgEl width directly for resizes.
    if (!hasClock && typeof ResizeObserver === "function") {
      if (!svgResizeObserver) {
        svgResizeObserver = new ResizeObserver((entries) => {
          if (!svgEl || (timelineState && timelineState.hasClockCurve)) return;
          const w = entries && entries[0] && entries[0].contentRect ? Math.round(entries[0].contentRect.width) : 0;
          if (w > 180 && w !== currentSvgWidth) drawEvalChart();
        });
        svgResizeObserver.observe(svgEl);
      }
    } else {
      disconnectSvgResizeObserver();
    }

    refreshAnalysisViews();
  }

  // ── Maia-3 5M Lazy Loader & Inference ──────────────────────────────────────

  async function ensureMaiaLoaded() {
    if (maiaInstance) return maiaInstance;
    if (maiaLoadingPromise) return maiaLoadingPromise;
    maiaLoadingPromise = (async () => {
      const mod = await import(MAIA3_MODULE_URL);
      const instance = new mod.Maia3({
        variant: "5m",
        url: MAIA3_MODEL_URL,
        wasmPaths: ORT_WASM_PATHS,
        numThreads: 1,
        simd: true,
        onProgress: (loaded, total) => {
          if (mounted && maiaProgressAllowed && total > 0) {
            setPanelStatus(`Loading Maia-3 (${Math.min(100, Math.round((loaded / total) * 100))}%, cached once)...`);
          }
        },
      });
      await instance.load();
      maiaInstance = instance;
      return instance;
    })().catch((err) => {
      maiaLoadingPromise = null;
      throw err;
    });
    return maiaLoadingPromise;
  }

  async function computePlyOpponentRisk(idx, fens, ratings) {
    const res = await maiaInstance.predict({ ...buildMaiaInput(fens, idx, ratings), topK: 5 });
    return computeOpponentBlunderRisk(res.candidates || [], res.winProbability);
  }

  async function maybeFetchOnDemandMaiaReplies(sIdx, opts) {
    const allowLoad = Boolean(opts && opts.allowLoad);
    if (isAnalyzing || !maiaEnabled || !currentAnalysis || !currentAnalysis.cached || sIdx <= 0) return;
    const p = currentAnalysis.plies[sIdx];
    if (!p || Number.isFinite(p.oppRisk) || onDemandRiskInFlight.has(sIdx)) return;
    if (!isOpponentToMoveAtPly(sIdx)) return;
    if (!maiaInstance && !allowLoad) return;
    const { fens } = getFensAndMoveUcis();
    if (!fens[sIdx]) return;

    onDemandRiskInFlight.add(sIdx);
    const gen = runGeneration;
    try {
      if (!maiaInstance) {
        await ensureMaiaLoaded();
        if (gen !== runGeneration || !maiaEnabled || !currentAnalysis || !currentAnalysis.cached) return;
      }
      const risk = await computePlyOpponentRisk(sIdx, fens, getGameRatings(gameState && gameState.game));
      if (gen !== runGeneration || !currentAnalysis || !currentAnalysis.cached || !currentAnalysis.plies[sIdx]) return;
      currentAnalysis.plies[sIdx].oppRisk = risk.blunderRisk;
      currentAnalysis.plies[sIdx].oppRiskCov = risk.coveredProb;
      currentAnalysis.plies[sIdx].replies = risk.topReplies;
      currentAnalysis.summary = buildSummaryFromPlies(currentAnalysis.plies, gameState.flatMoves);
      await persistCurrentAnalysis();
      if (gen !== runGeneration) return;
      recomputeInsights();
      drawEvalChart();
      renderGameStatsSummary();
    } catch (_err) {
      /* non-fatal */
    } finally {
      if (gen === runGeneration) onDemandRiskInFlight.delete(sIdx);
    }
  }

  // ── Cache Lookup & Progressive Analysis ────────────────────────────────────

  async function checkCachedAnalysisForGame() {
    resetAnalysisState();
    ensurePanelMounted();
    const elig = getAnalysisEligibility(gameState);
    const gameKey = getActiveGameKey();
    if (!elig.ok || !gameKey) {
      setPanelStatus(elig.reason || "Not available");
      syncActionButtons();
      return;
    }
    const gen = runGeneration;
    setPanelStatus("Checking cache...");

    try {
      const pgnSha256 = await computePgnSha256(gameState.pgn);
      if (gen !== runGeneration) return;
      const data = await cacheStore.get(gameKey, pgnSha256);
      if (gen !== runGeneration) return;
      if (data && Array.isArray(data.plies)) {
        currentAnalysis = {
          gameKey: data.gameKey,
          pgnSha256: data.pgnSha256,
          schemaVersion: data.schemaVersion || SCHEMA_VERSION,
          engineMeta: data.engineMeta || {},
          summary: data.summary,
          plies: data.plies,
          cached: true,
        };
        const depthLabel = (data.engineMeta && data.engineMeta.depth) || "?";
        if (data.engineMeta && data.engineMeta.maiaStatus === "failed") {
          setPanelStatus(`Cached (d${depthLabel}, Maia failed)`, "error");
        } else {
          setPanelStatus(`Cached locally ✓ (d${depthLabel})`, "cached");
        }
      } else {
        setPanelStatus("Not analyzed");
      }
      refreshAnalysisViews();
    } catch (_err) {
      if (gen === runGeneration) setPanelStatus("Cache check failed", "error");
    }
  }

  async function runMaiaBatchPass(fens, moveUcis, ratings, userColor, plies, gen) {
    try {
      maiaProgressAllowed = true;
      const maia = await ensureMaiaLoaded();
      maiaProgressAllowed = false;
      if (gen !== runGeneration) return false;
      const batchInputs = fens.map((_, idx) => buildMaiaInput(fens, idx, ratings));
      const results = await maia.predictBatch(batchInputs, { maxBatchSize: 16, topK: 0, onError: "collect" });
      if (gen !== runGeneration) return false;
      let validCount = 0;
      results.forEach((r, idx) => {
        if (!r || r instanceof Error) return;
        validCount++;
        const side = getSideToMoveFromFen(fens[idx]);
        plies[idx].maiaWin = round3(side === userColor ? r.winProbability : (1 - r.winProbability));
        plies[idx].mBest = r.bestMove || null;
        if (idx > 0 && moveUcis[idx - 1]) {
          const prev = results[idx - 1];
          const prob = prev && !(prev instanceof Error) && prev.moves ? prev.moves.get(moveUcis[idx - 1]) : null;
          if (Number.isFinite(prob)) plies[idx].pPlayed = round3(prob);
        }
      });
      if (validCount > 0) {
        recomputeInsights();
        drawEvalChart();
        renderGameStatsSummary();
        return true;
      }
      return false;
    } catch (_err) {
      maiaProgressAllowed = false;
      return false;
    }
  }

  async function runFullAnalysis(forceRefresh) {
    if (isAnalyzing) return;
    const elig = getAnalysisEligibility(gameState);
    if (!elig.ok) {
      setPanelStatus(elig.reason, "error");
      syncActionButtons();
      return;
    }
    const gameKey = getActiveGameKey();
    if (!gameKey) return;
    const maiaNeedsRetry = Boolean(
      currentAnalysis &&
      currentAnalysis.cached &&
      currentAnalysis.engineMeta &&
      currentAnalysis.engineMeta.maiaStatus === "failed" &&
      maiaEnabled
    );
    if (currentAnalysis && currentAnalysis.cached && !forceRefresh && !maiaNeedsRetry) return;

    const { fens, moveUcis } = getFensAndMoveUcis();
    if (fens.length === 0) {
      setPanelStatus("No replayable positions", "error");
      return;
    }

    resetAnalysisState();
    const gen = runGeneration;
    isAnalyzing = true;
    syncActionButtons();
    setPanelStatus("Starting Stockfish 19...");

    try {
      const pgnSha256 = await computePgnSha256(gameState.pgn);
      if (gen !== runGeneration) return;

      const userColor = gameState.userColor === "b" ? "b" : "w";
      const ratings = getGameRatings(gameState.game);
      const plies = fens.map(() => ({ cp: null, mate: null, best: null, d: 0 }));

      currentAnalysis = {
        gameKey,
        pgnSha256,
        schemaVersion: SCHEMA_VERSION,
        engineMeta: {
          stockfishVersion: STOCKFISH_VERSION,
          depth: PASS1_DEPTH,
          multipv: 1,
          maiaModel: "",
          maiaStatus: maiaEnabled ? "pending" : "disabled",
          selfElo: userColor === "w" ? ratings.white : ratings.black,
          oppoElo: userColor === "w" ? ratings.black : ratings.white,
        },
        summary: buildSummaryFromPlies(plies, gameState.flatMoves),
        plies,
        cached: false,
      };
      drawEvalChart();

      const maiaTask = maiaEnabled
        ? runMaiaBatchPass(fens, moveUcis, ratings, userColor, plies, gen)
        : Promise.resolve(false);

      const hwPool = Math.min(4, Math.max(2, Math.floor(((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4) / 2)));
      const poolSize = Math.max(1, Math.min(hwPool, fens.length));
      activeWorkers = [];
      for (let i = 0; i < poolSize; i++) {
        activeWorkers.push(createStockfishWorkerInstance());
      }
      const workers = activeWorkers;

      const runPass = async (indices, depth, multipv, label) => {
        let next = 0;
        let done = 0;
        const loop = async (worker) => {
          while (gen === runGeneration) {
            const pos = next++;
            if (pos >= indices.length) return;
            const idx = indices[pos];
            const posCmd = buildStockfishPositionCommand(fens[0], fens, moveUcis, idx);
            const res = await worker.evaluate(posCmd, depth, multipv);
            if (gen !== runGeneration) return;
            applyStockfishEval(plies[idx], res, getSideToMoveFromFen(fens[idx]), depth);
            done++;
            if (done % 4 === 0 || done === indices.length) {
              maiaProgressAllowed = false;
              enrichMoveClassifications(plies, gameState.flatMoves, moveUcis);
              currentAnalysis.summary = buildSummaryFromPlies(plies, gameState.flatMoves);
              setPanelStatus(`${label} ${done}/${indices.length}`);
              refreshAnalysisViews();
            }
          }
        };
        await Promise.all(workers.map(loop));
      };

      await runPass(fens.map((_, i) => i), PASS1_DEPTH, 1, "Pass 1 (d10)");
      if (gen !== runGeneration) return;

      currentAnalysis.engineMeta.depth = PASS2_DEPTH;
      currentAnalysis.engineMeta.multipv = PASS2_MULTIPV;
      await runPass(orderIndicesBySwing(plies, moveState.stateIndex), PASS2_DEPTH, PASS2_MULTIPV, "Pass 2 (d15)");
      if (gen !== runGeneration) return;

      const maiaOk = await maiaTask;
      if (gen !== runGeneration) return;

      if (maiaEnabled) {
        currentAnalysis.engineMeta.maiaStatus = maiaOk ? "ok" : "failed";
        currentAnalysis.engineMeta.maiaModel = maiaOk ? "maia3-5m" : "";
      }

      if (maiaEnabled && maiaOk && maiaInstance) {
        const oppIndices = selectTopDivergentOpponentPlies(plies, fens, userColor, 8);
        for (let i = 0; i < oppIndices.length; i++) {
          if (gen !== runGeneration) return;
          setPanelStatus(`Maia blunder risk ${i + 1}/${oppIndices.length}...`);
          try {
            const risk = await computePlyOpponentRisk(oppIndices[i], fens, ratings);
            if (gen !== runGeneration) return;
            plies[oppIndices[i]].oppRisk = risk.blunderRisk;
            plies[oppIndices[i]].oppRiskCov = risk.coveredProb;
            plies[oppIndices[i]].replies = risk.topReplies;
          } catch (_err) {
            /* skip position on error */
          }
        }
      }
      if (gen !== runGeneration) return;

      enrichMoveClassifications(plies, gameState.flatMoves, moveUcis);
      currentAnalysis.summary = buildSummaryFromPlies(plies, gameState.flatMoves);
      refreshAnalysisViews();

      setPanelStatus("Saving locally...");
      const saved = await persistCurrentAnalysis();
      if (gen !== runGeneration) return;
      if (saved) {
        currentAnalysis.cached = true;
        if (maiaEnabled && !maiaOk) {
          setPanelStatus(`Cached (d${PASS2_DEPTH}, Maia failed)`, "error");
        } else {
          setPanelStatus(`Cached locally ✓ (d${PASS2_DEPTH})`, "cached");
        }
      } else {
        setPanelStatus(`Done (d${PASS2_DEPTH}, cache unavailable)`, "error");
      }
    } catch (err) {
      if (gen === runGeneration) setPanelStatus(`Error: ${err && err.message ? err.message : "analysis failed"}`, "error");
    } finally {
      if (gen === runGeneration) {
        stopActiveWorkers();
        isAnalyzing = false;
        syncActionButtons();
      }
    }
  }

  // ── GA Event Listeners ─────────────────────────────────────────────────────

  function onInitEvent(ev) {
    if (ev && ev.detail) navCallbacks = ev.detail;
  }

  function onGameChangeEvent(ev) {
    gameState = ev && ev.detail ? ev.detail : null;
    if (gameState && gameState.game) {
      checkCachedAnalysisForGame();
    } else {
      resetAnalysisState();
      ensurePanelMounted();
    }
  }

  function onTimelineRenderEvent(ev) {
    timelineState = ev && ev.detail ? ev.detail : null;
    ensurePanelMounted();
  }

  function onMoveChangeEvent(ev) {
    const prevShowAfter = Boolean(moveState && moveState.showAfter);
    if (ev && ev.detail) moveState = ev.detail;
    if (Boolean(moveState && moveState.showAfter) !== prevShowAfter) {
      drawEvalChart();
    } else {
      updatePlayheadAndReadout();
    }
  }

  function onStatsRenderEvent() {
    renderGameStatsSummary();
  }

  function mount(ctx) {
    if (mounted) return;
    mounted = true;
    if (ctx && ctx.cacheStore) cacheStore = ctx.cacheStore;

    window.addEventListener("chesstime:init", onInitEvent);
    window.addEventListener("chesstime:gamechange", onGameChangeEvent);
    window.addEventListener("chesstime:timelinerender", onTimelineRenderEvent);
    window.addEventListener("chesstime:movechange", onMoveChangeEvent);
    window.addEventListener("chesstime:statsrender", onStatsRenderEvent);
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("click", onDocumentClick);
      document.addEventListener("keydown", onDocumentKeyDown);
    }

    const buffered = (ctx && ctx.events) || window.__chessTimeLastEvents || {};
    if (buffered["chesstime:init"]) navCallbacks = buffered["chesstime:init"];
    if (buffered["chesstime:movechange"]) moveState = buffered["chesstime:movechange"];
    if (buffered["chesstime:timelinerender"]) timelineState = buffered["chesstime:timelinerender"];
    if (buffered["chesstime:gamechange"]) {
      gameState = buffered["chesstime:gamechange"];
      if (gameState && gameState.game) checkCachedAnalysisForGame();
    }
    ensurePanelMounted();
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    resetAnalysisState();
    disconnectSvgResizeObserver();
    window.removeEventListener("chesstime:init", onInitEvent);
    window.removeEventListener("chesstime:gamechange", onGameChangeEvent);
    window.removeEventListener("chesstime:timelinerender", onTimelineRenderEvent);
    window.removeEventListener("chesstime:movechange", onMoveChangeEvent);
    window.removeEventListener("chesstime:statsrender", onStatsRenderEvent);
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("click", onDocumentClick);
      document.removeEventListener("keydown", onDocumentKeyDown);
    }
    if (panelEl && panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
    const card = document.getElementById("clockCurveCard");
    if (card && (!timelineState || !timelineState.hasClockCurve)) card.style.display = "none";
    panelEl = null;
    statusEl = null;
    summaryEl = null;
    analyzeBtn = null;
    reanalyzeBtn = null;
    legendEl = null;
    menuWrapEl = null;
    menuBtnEl = null;
    popoverEl = null;
    lensButtons = {};
    svgEl = null;
    playheadEl = null;
    readoutEl = null;
    activeLens = "overview";
    menuOpen = false;
    gameState = null;
    timelineState = null;
    moveState = { selectedMoveIndex: -1, stateIndex: 0, showAfter: false, displayOrientation: "w" };
  }

  const exported = {
    mount,
    unmount,
    createAnalysisCacheStore,
    cpToWinPercent,
    mateToWinPercent,
    evalToUserWinPercent,
    classifyMove,
    computeMoveAccuracy,
    computeGameAccuracy,
    computeOpponentBlunderRisk,
    parseUciInfoLine,
    formatEvalScore,
    computePgnSha256,
    buildSummaryFromPlies,
    enrichMoveClassifications,
    orderIndicesBySwing,
    selectTopDivergentOpponentPlies,
    applyStockfishEval,
    getLocalTroubleThresholdSec,
    computePositionCriticality,
    computeSideMedianDuration,
    computeMoveInsights,
    buildGameInsights,
    normalizeEngineEvalToWhitePov,
    buildStockfishPositionCommand,
    getAnalysisEligibility,
  };

  if (globalScope && typeof globalScope === "object") globalScope.ChessTimeExperimentalAnalysis = exported;
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
})(typeof window !== "undefined" ? window : globalThis);
