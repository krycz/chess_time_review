const MIN_ARCHIVES_TO_LOAD = 2;
const MAX_ARCHIVES_TO_LOAD = 2;
const DAY_SECONDS = 86400;
const MOVE_MARK_SECONDS = 300; // visual width of a daily-game move

let sessionArchives = null; // oldest -> newest
let sessionGames = [];
let sessionArchivesLoaded = 0;
let sessionUsername = "";
let sessionGeneration = 0;

function getUsernameFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("user") || params.get("username") || "";
}

function updateUsernameInUrl(username) {
  const params = new URLSearchParams(window.location.search);
  params.set("user", username);
  window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}${window.location.hash}`);
}

function getPlayerName(player) {
  if (!player) return "";
  return typeof player === "string" ? player : (player.username || "");
}

// PGN Date/StartTime and EndDate/EndTime tags are UTC.
function pgnTimestamp(pgn, dateTag, timeTag) {
  const d = getPgnTag(pgn, dateTag);
  const t = getPgnTag(pgn, timeTag);
  if (!d || !t) return null;
  const ts = Math.floor(Date.parse(d.replace(/\./g, "-") + "T" + t + "Z") / 1000);
  return Number.isFinite(ts) ? ts : null;
}

function getGameStart(game) {
  if (game.start_time) return game.start_time;
  return pgnTimestamp(game.pgn || "", "Date", "StartTime");
}

function getGameEnd(game) {
  if (game.end_time) return game.end_time;
  return pgnTimestamp(game.pgn || "", "EndDate", "EndTime");
}

// Timestamps (Unix seconds) of the user's moves in a daily game, reconstructed
// by accumulating per-move durations from the game start (see computeDurations).
function getMyDailyMoveTimes(game, username, start, end) {
  const pgn = game.pgn || "";
  if (!pgn || start == null) return [];
  const myColor = getPlayerName(game.white).toLowerCase() === username.toLowerCase() ? "w" : "b";
  const { initial, increment } = parseTimeControl(getPgnTag(pgn, "TimeControl") || game.time_control || null);
  const moves = computeDurations(parseMovesWithClocks(pgn), initial, increment, { isDaily: true });
  const times = [];
  let t = start;
  for (const m of moves) {
    if (!Number.isFinite(m.duration)) continue;
    t += Math.max(0, m.duration);
    if (m.color === myColor) times.push(Math.min(t, end || t));
  }
  // The final move ends the game, so anchor it to the recorded end time.
  if (end && moves.length && moves[moves.length - 1].color === myColor && times.length) {
    times[times.length - 1] = end;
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

// Returns Map<dayKey, {date, intervals: [{from, to, kind, label}]}> where from/to
// are local wall-clock seconds. Intervals crossing midnight or an offset change are split.
function buildDayIntervals(games, username) {
  const days = new Map();
  function add(startTs, endTs, kind, label, moveTs) {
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
          let low = probe, high = nextProbe;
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
      const key = dayStart.getFullYear() + "-" + String(dayStart.getMonth() + 1).padStart(2, "0") + "-" + String(dayStart.getDate()).padStart(2, "0");
      if (!days.has(key)) days.set(key, { date: dayStart, intervals: [] });
      const from = localTimeSeconds(cur);
      days.get(key).intervals.push({ from, to: from + segEnd - cur, kind, label, ts: cur, moveTs });
      cur = segEnd;
    }
  }
  for (const g of games) {
    if (isBotGame(g)) continue;
    const end = getGameEnd(g);
    if (g.time_class === "daily") {
      const start = getGameStart(g);
      for (const t of getMyDailyMoveTimes(g, username, start, end)) {
        add(t - MOVE_MARK_SECONDS / 2, t + MOVE_MARK_SECONDS / 2, "move", "Daily move", t);
      }
    } else {
      const start = getGameStart(g);
      if (start == null || end == null || start >= end) continue;
      add(start, end, "game", g.time_class || "live");
    }
  }
  return days;
}

function fmtTod(secs) {
  const m = Math.round(secs / 60);
  return String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}

function renderChart(games, username) {
  const chart = el("todChart");
  const empty = el("tod-empty");
  const days = buildDayIntervals(games, username);
  if (days.size === 0) {
    chart.style.display = "none";
    empty.style.display = "";
    return;
  }
  empty.style.display = "none";
  chart.style.display = "";
  chart.innerHTML = "";
  const tip = el("todTooltip");

  const axis = document.createElement("div");
  axis.className = "tod-row tod-axis";
  axis.innerHTML = '<div class="tod-label"></div><div class="tod-track"></div>';
  for (let h = 0; h <= 24; h += 3) {
    const tick = document.createElement("span");
    tick.className = "tod-tick";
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
    label.textContent = date.toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
    const track = document.createElement("div");
    track.className = "tod-track";
    for (const iv of intervals) {
      const b = document.createElement("div");
      b.className = iv.kind === "move" ? "tod-move" : "tod-block";
      b.style.left = (iv.from / DAY_SECONDS * 100) + "%";
      b.style.width = ((iv.to - iv.from) / DAY_SECONDS * 100) + "%";
      const text = iv.kind === "move"
        ? `Daily move ~${fmtTod(localTimeSeconds(iv.moveTs))}`
        : `${iv.label}: ${fmtTod(iv.from)}–${fmtTod(iv.to)}`;
      b.tabIndex = 0;
      b.setAttribute("role", "img");
      b.setAttribute("aria-label", `${label.textContent}: ${text}`);
      b.addEventListener("focus", () => {
        const rect = b.getBoundingClientRect();
        tip.textContent = text;
        tip.style.display = "block";
        tip.style.left = (rect.left + 12) + "px";
        tip.style.top = (rect.bottom + 12) + "px";
      });
      b.addEventListener("blur", () => { tip.style.display = "none"; });
      b.addEventListener("mousemove", (e) => {
        tip.textContent = text;
        tip.style.display = "block";
        tip.style.left = (e.clientX + 12) + "px";
        tip.style.top = (e.clientY + 12) + "px";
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
  el("status").textContent = `Loaded ${sessionGames.length} games from ${sessionArchivesLoaded} monthly archive(s).`;
}

async function loadArchivesForUser(username) {
  const generation = ++sessionGeneration;
  el("status").textContent = "Loading archives...";
  el("todChart").style.display = "none";
  el("tod-empty").style.display = "none";
  el("loadMoreBtn").style.display = "none";
  sessionArchives = null;
  sessionGames = [];
  sessionArchivesLoaded = 0;
  sessionUsername = username;
  try {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error("Could not fetch archives: " + res.status);
    const data = await res.json();
    if (generation !== sessionGeneration) return;
    const archives = ensureCurrentMonthArchive(data.archives || [], username);
    if (!archives || archives.length === 0) throw new Error("No archives found for user.");
    const { games, archivesLoaded } = await loadRecentGamesFromArchives(fetch, archives, {
      minGames: 0,
      minArchives: MIN_ARCHIVES_TO_LOAD,
      maxArchives: MAX_ARCHIVES_TO_LOAD,
    });
    if (generation !== sessionGeneration) return;
    sessionArchives = archives;
    sessionGames = games;
    sessionArchivesLoaded = archivesLoaded;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, username);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    el("status").textContent = "Error: " + (err instanceof Error ? err.message : String(err));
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
    const res = await fetch(url);
    if (generation !== sessionGeneration) return;
    if (!res.ok) throw new Error("Could not fetch archive: " + res.status);
    const data = await res.json();
    if (generation !== sessionGeneration) return;
    sessionGames = sessionGames.concat(data && Array.isArray(data.games) ? data.games : []);
    sessionArchivesLoaded++;
    updateStatusText();
    updateLoadMoreButton();
    renderChart(sessionGames, sessionUsername);
  } catch (err) {
    if (generation !== sessionGeneration) return;
    el("status").textContent = "Error: " + (err instanceof Error ? err.message : String(err));
    updateLoadMoreButton();
  }
}

el("loadGamesBtn").addEventListener("click", () => {
  const username = el("username").value.trim();
  if (!username) { alert("Enter a chess.com username"); return; }
  updateUsernameInUrl(username);
  loadArchivesForUser(username);
});
el("loadMoreBtn").addEventListener("click", loadAdditionalDays);
el("username").addEventListener("keydown", (e) => { if (e.key === "Enter") el("loadGamesBtn").click(); });

(function () {
  const u = getUsernameFromUrl();
  if (u) {
    el("username").value = u;
    loadArchivesForUser(u);
  } else {
    el("username").focus();
  }
})();
