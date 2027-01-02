# Chess Time Review

A browser-based Chess.com timing and activity visualizer. Enter any Chess.com username to explore per-move clock usage, multi-month daily game timelines, and time-of-day playing habits.

## Views & Features

The app provides three linked views that share the loaded username (`?user=<username>`) in the URL:

1. **Move-Time Visualizer (`index.html`)**
   - Loads recent games from the Chess.com public API with incremental "Load older games" pagination and `sessionStorage` caching for past monthly archives.
   - Filter games by time class (`Bullet`, `Blitz`, `Rapid`, `Daily`) and optionally hide bot/coach games.
   - Precomputes board states via [chess.js](https://github.com/jhlywa/chess.js) (loaded with Subresource Integrity) for instant move stepping, including the final end-of-game / checkmate position, board flipping, and pre-move vs. post-move display modes.
   - Displays orientation-aligned player bars with ratings, captured pieces (accounting for pawn promotions and custom starting FENs), material advantage, and remaining clocks.
   - Plots an interactive dual-clock burn & time-lead SVG curve for live games with longest-think markers, a time-trouble threshold line, and click/drag playhead scrubbing synchronized with the board and move list.
   - Summarizes per-game timing statistics: total time used, average time per move, clickable longest think, and time-trouble move counts.
   - Supports deep-linking to specific games via `?user=<username>&game=<gameId>`.

2. **Daily Game Timeline (`daily_game_timeline.html`)**
   - Renders a zoomable, pannable Gantt timeline of finished and ongoing human Daily games colored by outcome (`Win`, `Loss`, `Draw`, `Ongoing`), packed into non-overlapping rows.
   - Overlays a per-game SVG move-progress polyline showing how plies accumulated over elapsed time.
   - Click any finished game bar to open its move-by-move review in `index.html` (or `Shift+click` to open on Chess.com); click an ongoing game bar to open it directly on Chess.com.

3. **Time of Day (`time_of_day.html`)**
   - Plots a 24-hour local wall-clock timeline per calendar day (handling midnight crossings and daylight-saving transitions), distinguishing bullet, blitz, rapid, and bot/coach live game spans, variant labels (e.g. Chess960), reconstructed move timestamps in finished and ongoing daily games, and dated Chess.com activities (puzzle/tactics and lesson rating milestones, club joins, account join date, and last-online time).
   - Displays win, loss, draw, and ongoing outcome indicators with a **Color by** toggle (`Game type` | `Outcome` | `Both` top-cap overlay, defaulting to `Both`), persisted in `localStorage` and toggleable off completely via Settings (tooltips still include outcomes).
   - Visually differentiates weekdays, weekends, and optional public holidays (configurable via a Settings dialog covering major countries and regions, including Swiss Canton Zurich), with Settings toggles to show/hide bot & coach games, puzzles/other activities, and game outcome indicators.
   - Keyboard-accessible markers with tooltips, one-click navigation into the Move-Time Visualizer for finished games, and direct Chess.com links for ongoing daily games and profile/stats/club activities.
   - Note: Chess.com's public read-only API does not expose individual puzzle solves, Puzzle Rush run timestamps, or unsaved Play-vs-Bot games; only archived bot/coach games and dated stats/profile/club milestones are plotted.

## Keyboard Shortcuts (`index.html`)

- `←` / `→` — Previous / next move
- `Home` / `End` — Jump to start / final position
- `F` — Flip board orientation

## Getting Started

This is a static web app — no build step is required.

1. Serve the project directory with any static file server:
   ```bash
   npx http-server .
   ```
   or
   ```bash
   python3 -m http.server
   ```
2. Open the served `index.html` URL shown by your server (for example, `http://localhost:8080/index.html` with `http-server` or `http://localhost:8000/index.html` with Python).
3. Enter a Chess.com username and click **Load recent games**.

## Project Structure

- `index.html`, `app.js`, `board.js` — Move-Time Visualizer markup, game/move controller, and chessboard renderer.
- `daily_game_timeline.html`, `daily_game_timeline.js`, `daily_game_timeline.css` — Daily Game Gantt Timeline view.
- `time_of_day.html`, `time_of_day.js`, `time_of_day.css` — Time-of-Day activity timeline view.
- `help.html`, `help.css`, `help/images/` — Illustrated User Guide explaining all views, board arrows, and analysis insights.
- `utils.js` — Shared PGN/clock parsing, UTC timestamp extraction, duration & summary stat calculations, URL/deep-link helpers, and cached archive fetching.
- `styles.css` — Shared navigation, layout, move list, player bar, and board styles.
- `wrangler.jsonc`, `.assetsignore` — Cloudflare Workers Static Assets deployment configuration (excluding dev/test metadata from published assets).

## Linting & Testing

Install development dependencies and run ESLint + Jest unit tests:

```bash
npm install
npm run lint
npm test
```
