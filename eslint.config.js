const js = require("@eslint/js");
const globals = require("globals");

const sharedUtilsGlobals = {
  el: "readonly",
  DRAW_RESULTS: "readonly",
  LOSS_RESULTS: "readonly",
  fmtSeconds: "readonly",
  parseClockToSeconds: "readonly",
  parseTimeControl: "readonly",
  getPgnTag: "readonly",
  parsePgnTimestamp: "readonly",
  getGameStartTime: "readonly",
  getGameEndTime: "readonly",
  sanitizeChessComUrl: "readonly",
  getGameUrl: "readonly",
  getGameId: "readonly",
  matchesGameId: "readonly",
  getGamePlayerName: "readonly",
  isOngoingGame: "readonly",
  normalizeOngoingDailyGame: "readonly",
  getGamePlayerRating: "readonly",
  getGamePerspective: "readonly",
  getOutcomeForColor: "readonly",
  getOutcomeClass: "readonly",
  getOutcomeEmoji: "readonly",
  getColorPieceEmoji: "readonly",
  isBotGame: "readonly",
  getGameTypeLabel: "readonly",
  getGameResultMethod: "readonly",
  parseMovesWithClocks: "readonly",
  computeDurations: "readonly",
  computeGameTimeStats: "readonly",
  getTroubleThresholdSec: "readonly",
  buildClockCurveData: "readonly",
  durationToBarPercent: "readonly",
  loadRecentGamesFromArchives: "readonly",
  loadOngoingDailyGames: "readonly",
  mergeGamesWithOngoing: "readonly",
  getVariantLabel: "readonly",
  extractActivitiesFromProfile: "readonly",
  extractActivitiesFromStats: "readonly",
  extractActivitiesFromClubs: "readonly",
  loadPlayerActivities: "readonly",
  getCurrentMonthArchiveUrl: "readonly",
  ensureCurrentMonthArchive: "readonly",
  isImmutablePastArchiveUrl: "readonly",
  createCachedArchiveFetch: "readonly",
  formatChessApiError: "readonly",
  getUsernameFromUrl: "readonly",
  getGameIdFromUrl: "readonly",
  syncNavLinks: "readonly",
  updateUrlParams: "readonly",
  updateUsernameInUrl: "readonly",
  buildGameReviewUrl: "readonly",
  setStatusMessage: "readonly",
  positionTooltip: "readonly",
  getCapturedPieces: "readonly",
  PIECE_ORDER: "readonly",
  PIECE_VALUES: "readonly",
  PIECE_START: "readonly",
};

const sharedBoardGlobals = {
  Chess: "readonly",
  pieceToUnicode: "readonly",
  fileRankToSquare: "readonly",
  isValidSquare: "readonly",
  getBoardOrientation: "readonly",
  setBoardOrientation: "readonly",
  squareToPercentCoords: "readonly",
  squareCenter: "readonly",
  clearPlayerBars: "readonly",
  renderPlayerBars: "readonly",
  drawBoard: "readonly",
  highlightSquares: "readonly",
  drawArrow: "readonly",
};

module.exports = [
  {
    ignores: ["node_modules/**"],
  },
  js.configs.recommended,
  {
    files: ["*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        ...globals.browser,
        ...globals.commonjs,
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["board.js", "app.js", "daily_game_timeline.js", "time_of_day.js"],
    languageOptions: {
      globals: {
        ...sharedUtilsGlobals,
      },
    },
  },
  {
    files: ["app.js"],
    languageOptions: {
      globals: {
        ...sharedBoardGlobals,
      },
    },
  },
  {
    files: ["time_of_day.js"],
    rules: {
      // Top-level functions in time_of_day.js are invoked via Node vm context in tests.
      "no-unused-vars": [
        "error",
        {
          varsIgnorePattern: "^(buildDayIntervals|renderChart|loadArchivesForUser|loadAdditionalDays)$",
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["experimental_loader.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["experimental/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        ...globals.browser,
        ...globals.commonjs,
        drawArrow: "readonly",
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["*.test.js", "experimental/*.test.js", "eslint.config.js"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
  },
];
