#!/usr/bin/env python3
"""Deterministic offline screenshot generator for help.html.

Serves the repository root over localhost, intercepts external CDN and Chess.com
PubAPI requests with deterministic fixtures (including a pre-seeded IndexedDB
analysis cache for the Blitz showcase game), and captures 2x Retina screenshots
into help/images/.
"""

from __future__ import annotations

import hashlib
import http.server
import json
import os
import socketserver
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "help" / "images"
CHROME_PATH = "/usr/bin/google-chrome"
CHESS_JS_PATH = ROOT / "node_modules" / "chess.js" / "chess.js"
FIXED_ISO = "2026-06-15T18:00:00Z"
VIEWPORT = {"width": 1120, "height": 1400}
USER = "demoplayer"


def ts(year: int, month: int, day: int, hour: int, minute: int = 0) -> int:
    return int(datetime(year, month, day, hour, minute, tzinfo=timezone.utc).timestamp())


def build_showcase_blitz_pgn_and_analysis() -> tuple[dict, dict]:
    # 18-move Italian Game (all moves strictly legal) with dramatic clock burn,
    # crossover, time trouble (<=30s), blunder, creative find, wasted clock, and trap.
    moves = [
        # (san, clk_after_str, move_uci)
        ("e4", "0:04:56", "e2e4"),       # 0  w 1. (4s)
        ("e5", "0:04:57", "e7e5"),       # 1  b 1. (3s)
        ("Nf3", "0:04:52", "g1f3"),      # 2  w 2. (4s)
        ("Nc6", "0:04:51", "b8c6"),      # 3  b 2. (6s)
        ("Bc4", "0:04:46", "f1c4"),      # 4  w 3. (6s)
        ("Bc5", "0:04:42", "f8c5"),      # 5  b 3. (9s)
        ("c3", "0:04:08", "c2c3"),       # 6  w 4. (38s -> wasted clock, flat pos)
        ("Nf6", "0:04:33", "g8f6"),      # 7  b 4. (9s)
        ("d3", "0:04:01", "d2d3"),       # 8  w 5. (7s)
        ("d6", "0:04:20", "d7d6"),       # 9  b 5. (13s)
        ("O-O", "0:03:58", "e1g1"),      # 10 w 6. (3s -> rushed miss)
        ("O-O", "0:04:05", "e8g8"),      # 11 b 6. (15s)
        ("h3", "0:03:18", "h2h3"),       # 12 w 7. (40s -> good think, critical)
        ("a6", "0:03:49", "a7a6"),       # 13 b 7. (16s)
        ("Re1", "0:03:09", "f1e1"),      # 14 w 8. (9s -> creative find, pPlayed 0.03)
        ("Ba7", "0:03:20", "c5a7"),      # 15 b 8. (29s)
        ("Nbd2", "0:02:14", "b1d2"),     # 16 w 9. (55s -> blind spot blunder! SF best a2a4)
        ("Be6", "0:02:55", "c8e6"),      # 17 b 9. (25s)
        ("Bb3", "0:02:02", "c4b3"),      # 18 w 10. (12s -> practical trap! oppRisk 0.42)
        ("h6", "0:02:43", "h7h6"),       # 19 b 10. (12s)
        ("Nf1", "0:01:44", "d2f1"),      # 20 w 11. (18s)
        ("Qd7", "0:02:01", "d8d7"),      # 21 b 11. (42s)
        ("Ng3", "0:01:28", "f1g3"),      # 22 w 12. (16s)
        ("Rad8", "0:01:27", "a8d8"),     # 23 b 12. (34s)
        ("Nh4", "0:01:06", "f3h4"),      # 24 w 13. (22s)
        ("Rfe8", "0:01:13", "f8e8"),     # 25 b 13. (14s)
        ("Nhf5", "0:00:52", "h4f5"),     # 26 w 14. (14s)
        ("d5", "0:00:59", "d6d5"),       # 27 b 14. (14s)
        ("Qf3", "0:00:38", "d1f3"),      # 28 w 15. (14s)
        ("dxe4", "0:00:51", "d5e4"),     # 29 b 15. (8s)
        ("dxe4", "0:00:24", "d3e4"),     # 30 w 16. (14s -> time trouble!)
        ("Bxb3", "0:00:46", "e6b3"),     # 31 b 16. (5s)
        ("axb3", "0:00:18", "a2b3"),     # 32 w 17. (6s)
        ("Qd3", "0:00:41", "d7d3"),      # 33 b 17. (5s)
        ("Nxh6+", "0:00:12", "f5h6"),    # 34 w 18. (6s)
        ("Kh7", "0:00:36", "g8h7"),      # 35 b 18. (5s)
    ]

    move_tokens = []
    for i in range(0, len(moves), 2):
        no = i // 2 + 1
        w_san, w_clk, _ = moves[i]
        b_san, b_clk, _ = moves[i + 1]
        move_tokens.append(f"{no}. {w_san} {{[%clk {w_clk}]}} {b_san} {{[%clk {b_clk}]}}")

    pgn = "\n".join([
        '[Event "Live Chess"]',
        '[Site "Chess.com"]',
        '[Date "2026.06.15"]',
        '[White "demoplayer"]',
        '[Black "tactical_rival"]',
        '[Result "1-0"]',
        '[TimeControl "300"]',
        '[UTCDate "2026.06.15"]',
        '[UTCTime "16:30:00"]',
        '[StartTime "16:30:00"]',
        '[EndDate "2026.06.15"]',
        '[EndTime "16:39:15"]',
        "",
        " ".join(move_tokens) + " 1-0",
    ])

    game = {
        "url": "https://www.chess.com/game/live/100001",
        "pgn": pgn,
        "time_control": "300",
        "end_time": ts(2026, 6, 15, 16, 39),
        "rated": True,
        "time_class": "blitz",
        "rules": "chess",
        "white": {"rating": 1620, "result": "win", "username": "demoplayer"},
        "black": {"rating": 1605, "result": "checkmated", "username": "tactical_rival"},
    }

    # White-POV cp values for positions 0..36 (after move i is plies[i+1])
    cp_series = [
        20, 22, 18, 20, 16, 22, 20, 18, 22, 20,   # 0..9
        18, -45, 28, -50, 35, 30, 32, -210, -180, -165,  # 10..19 (ply 11: mistake, ply 17: blunder!)
        -150, -90, -110, 40, 35, 45, 55, 50, 75, 110,    # 20..29
        95, 140, 130, 160, 280, 410, 520,                # 30..36
    ]
    # cp2 gives criticality (#1 - #2 win% gap); idx 12 has sharp gap so 7. h3 = Good think!
    cp2_series = [
        10, 12, 8, 10, 6, 12, 16, 8, 10, 8,
        5, -180, -240, -240, -160, 10, -190, -250, -200, -180,
        -180, -190, -160, -120, -140, -80, -90, -60, -40, -10,
        -50, 10, 20, 40, 90, 140, 220,
    ]
    maia_win_series = [
        0.52, 0.53, 0.51, 0.52, 0.50, 0.53, 0.54, 0.52, 0.54, 0.53,
        0.52, 0.44, 0.55, 0.43, 0.56, 0.54, 0.58, 0.34, 0.38, 0.42,
        0.41, 0.46, 0.44, 0.57, 0.56, 0.58, 0.61, 0.60, 0.64, 0.68,
        0.66, 0.72, 0.71, 0.76, 0.85, 0.91, 0.95,
    ]
    p_played_map = {
        1: 0.48, 2: 0.44, 3: 0.52, 4: 0.47, 5: 0.39, 6: 0.41,
        7: 0.22, 8: 0.38, 9: 0.31, 10: 0.34,
        11: 0.29,  # 6. O-O rushed mistake
        12: 0.45,
        13: 0.28,  # 7. h3 good think
        14: 0.35,
        15: 0.03,  # 8. Re1 creative find! (<5% human & best!)
        16: 0.26,
        17: 0.14,  # 9. Nbd2 blind spot blunder! (ply 17, after moveIdx 16)
        18: 0.42,
        19: 0.08,  # 10. Bb3 rare/trap
        20: 0.21, 21: 0.31, 22: 0.27, 23: 0.36, 24: 0.24,
        25: 0.33, 26: 0.19, 27: 0.28, 28: 0.09, 29: 0.41,
        30: 0.49, 31: 0.38, 32: 0.47, 33: 0.44, 34: 0.29,
        35: 0.04, 36: 0.18,
    }

    plies = []
    for idx in range(len(moves) + 1):
        # For ply 16 (before White's 9. Nbd2 blunder), set best move clearly different (e.g. "b2b4" or "a2a4")
        if idx == 16:
            best = "a2a4"
            m_best = "b1d2"
        elif idx < len(moves):
            best = moves[idx][2]
            m_best = moves[idx][2]
        else:
            best = None
            m_best = None

        ply: dict = {
            "cp": cp_series[idx],
            "cp2": cp2_series[idx],
            "mate": None,
            "best": best,
            "mBest": m_best,
            "d": 15,
            "maiaWin": maia_win_series[idx],
        }
        if idx in p_played_map:
            ply["pPlayed"] = p_played_map[idx]

        # Classify key moves cleanly
        if idx == 11:  # 6. O-O (rushed mistake)
            ply.update({"cls": "mistake", "sym": "?", "loss": 11.4, "acc": 59.5})
        elif idx == 17:  # 9. Nbd2 (blind spot blunder, long 55s think!)
            ply.update({"cls": "blunder", "sym": "??", "loss": 28.6, "acc": 26.5})
        elif idx == 23:  # 12. Ng3 (opp mistake before)
            ply.update({"cls": "best", "sym": "★", "loss": 0.4, "acc": 98.0})
        elif idx == 24:  # 12... Rad8
            ply.update({"cls": "mistake", "sym": "?", "loss": 14.2, "acc": 52.0})
        elif idx == 15:  # 8. Re1 (creative find!)
            ply.update({"cls": "best", "sym": "★", "loss": 0.2, "acc": 99.1})
        elif idx == 13:  # 7. h3 (good think)
            ply.update({"cls": "best", "sym": "★", "loss": 0.1, "acc": 99.6})
        elif idx == 7:  # 4. c3 (wasted clock on flat pos)
            ply.update({"cls": "good", "sym": "✓", "loss": 1.9, "acc": 92.0})
        elif idx == 29:  # 15. Qf3
            ply.update({"cls": "best", "sym": "★", "loss": 0.5, "acc": 97.6})
        elif idx > 0:
            ply.update({"cls": "best" if idx % 3 != 0 else "good", "sym": "★" if idx % 3 != 0 else "✓", "loss": 0.8 if idx % 3 != 0 else 2.2, "acc": 96.2 if idx % 3 != 0 else 90.4})

        # Add opponent blunder risk (top 5 replies) on key opponent-to-move plies
        if idx == 19:  # After White's 10. Bb3 (Black to move — showcase trap!)
            ply["oppRisk"] = 0.42
            ply["oppRiskCov"] = 0.88
            ply["replies"] = [
                {"uci": "h7h6", "p": 0.31, "oppWin": 0.58, "drop": 0.04, "isBlunder": False},
                {"uci": "d6d5", "p": 0.27, "oppWin": 0.34, "drop": 0.28, "isBlunder": True},
                {"uci": "a7b6", "p": 0.15, "oppWin": 0.39, "drop": 0.23, "isBlunder": True},
                {"uci": "e6b3", "p": 0.09, "oppWin": 0.56, "drop": 0.06, "isBlunder": False},
                {"uci": "f6g4", "p": 0.06, "oppWin": 0.51, "drop": 0.11, "isBlunder": False},
            ]
        elif idx == 27:  # After 14. Nhf5
            ply["oppRisk"] = 0.34
            ply["oppRiskCov"] = 0.84
            ply["replies"] = [
                {"uci": "d6d5", "p": 0.34, "oppWin": 0.42, "drop": 0.02, "isBlunder": False},
                {"uci": "e6f5", "p": 0.22, "oppWin": 0.24, "drop": 0.20, "isBlunder": True},
                {"uci": "g7f8", "p": 0.12, "oppWin": 0.21, "drop": 0.23, "isBlunder": True},
                {"uci": "f6h5", "p": 0.10, "oppWin": 0.39, "drop": 0.05, "isBlunder": False},
                {"uci": "h7h6", "p": 0.06, "oppWin": 0.40, "drop": 0.04, "isBlunder": False},
            ]
        elif idx == 11:
            ply["oppRisk"] = 0.12
            ply["oppRiskCov"] = 0.86
            ply["replies"] = [
                {"uci": "e8g8", "p": 0.48, "oppWin": 0.55, "drop": 0.01, "isBlunder": False},
                {"uci": "d6d5", "p": 0.12, "oppWin": 0.36, "drop": 0.20, "isBlunder": True},
            ]
        plies.append(ply)

    pgn_sha = hashlib.sha256(pgn.encode("utf-8")).hexdigest()
    record = {
        "gameKey": "chesscom:live/100001:w",
        "pgnSha256": pgn_sha,
        "schemaVersion": 1,
        "engineMeta": {
            "stockfishVersion": "19-lite-single",
            "depth": 15,
            "multipv": 2,
            "maiaModel": "maia3-5m",
            "maiaStatus": "ok",
            "selfElo": 1620,
            "oppoElo": 1605,
        },
        "summary": {
            "whiteAccuracy": 84.3,
            "blackAccuracy": 88.6,
            "whiteBlunders": 1,
            "blackBlunders": 0,
            "whiteMistakes": 1,
            "blackMistakes": 1,
            "whiteInaccuracies": 0,
            "blackInaccuracies": 0,
            "plyCount": len(moves),
            "avgOpponentBlunderRisk": 0.293,
        },
        "plies": plies,
        "updatedAt": "2026-06-15T17:00:00.000Z",
    }
    return game, record


def fmt_daily_clk(sec_remaining: int) -> str:
    sec = max(60, sec_remaining)
    h = sec // 3600
    m = (sec % 3600) // 60
    s = sec % 60
    return f"{h}:{m:02d}:{s:02d}"


def make_daily_pgn(game_date_start: tuple[int, int, int], game_date_end: tuple[int, int, int],
                   white: str, black: str, result: str, moves_with_times: list[tuple[str, str]]) -> str:
    sd = f"{game_date_start[0]:04d}.{game_date_start[1]:02d}.{game_date_start[2]:02d}"
    ed = f"{game_date_end[0]:04d}.{game_date_end[1]:02d}.{game_date_end[2]:02d}"
    tc_sec = 259200
    w_rem = tc_sec
    b_rem = tc_sec
    tokens = []
    for i in range(0, len(moves_with_times), 2):
        no = i // 2 + 1
        w_san, w_ts = moves_with_times[i]
        w_rem = max(3600, tc_sec - int(w_ts))
        part = f"{no}. {w_san} {{[%clk {fmt_daily_clk(w_rem)}]}}"
        if i + 1 < len(moves_with_times):
            b_san, b_ts = moves_with_times[i + 1]
            b_rem = max(3600, tc_sec - int(b_ts))
            part += f" {b_san} {{[%clk {fmt_daily_clk(b_rem)}]}}"
        tokens.append(part)
    return "\n".join([
        '[Event "Let\'s Play!"]',
        '[Site "Chess.com"]',
        f'[Date "{sd}"]',
        f'[White "{white}"]',
        f'[Black "{black}"]',
        f'[Result "{result}"]',
        f'[StartDate "{sd}"]',
        '[StartTime "08:00:00"]',
        f'[EndDate "{ed}"]',
        '[EndTime "19:30:00"]',
        '[TimeControl "1/259200"]',
        "",
        " ".join(tokens) + f" {result}",
    ])


def make_live_game(gid: int, time_class: str, tc: str, end_dt: tuple[int, int, int, int, int],
                   opp: str, opp_rating: int, my_result: str, opp_result: str,
                   is_white: bool = True, is_bot: bool = False) -> dict:
    y, mo, d, h, mi = end_dt
    end_ts = ts(y, mo, d, h, mi)
    dur_min = 4 if time_class == "bullet" else (18 if time_class == "rapid" else 9)
    start_dt = datetime.fromtimestamp(end_ts - dur_min * 60, tz=timezone.utc)
    start_date = start_dt.strftime("%Y.%m.%d")
    start_time = start_dt.strftime("%H:%M:%S")
    end_date = f"{y:04d}.{mo:02d}.{d:02d}"
    end_time_str = f"{h:02d}:{mi:02d}:00"
    my_side = {"rating": 1620, "result": my_result, "username": USER}
    opp_side = {"rating": opp_rating, "result": opp_result, "username": opp}
    if is_bot:
        opp_side["title"] = "BOT"
    white = my_side if is_white else opp_side
    black = opp_side if is_white else my_side
    ev_name = "Play vs Coach" if is_bot else "Live Chess"
    pgn = "\n".join([
        f'[Event "{ev_name}"]',
        '[Site "Chess.com"]',
        f'[Date "{start_date}"]',
        f'[White "{white["username"]}"]',
        f'[Black "{black["username"]}"]',
        f'[UTCDate "{start_date}"]',
        f'[UTCTime "{start_time}"]',
        f'[StartTime "{start_time}"]',
        f'[EndDate "{end_date}"]',
        f'[EndTime "{end_time_str}"]',
        f'[TimeControl "{tc}"]',
        "",
        "1. d4 {[%clk 0:02:58]} d5 {[%clk 0:02:59]} 2. c4 {[%clk 0:02:54]} e6 {[%clk 0:02:56]} 3. Nc3 {[%clk 0:02:50]} Nf6 {[%clk 0:02:51]} "
        + ("1-0" if (my_result == "win") == is_white else "0-1"),
    ])
    return {
        "url": f"https://www.chess.com/game/live/{gid}",
        "pgn": pgn,
        "time_control": tc,
        "end_time": end_ts,
        "rated": not is_bot,
        "time_class": time_class,
        "rules": "chess",
        "white": white,
        "black": black,
    }


def build_fixtures() -> tuple[dict[str, dict], dict]:
    showcase_game, analysis_record = build_showcase_blitz_pgn_and_analysis()

    daily_moves_win = [
        ("e4", "1800"), ("c5", "3600"), ("Nf3", "2400"), ("d6", "5400"),
        ("d4", "3000"), ("cxd4", "1200"), ("Nxd4", "4200"), ("Nf6", "6000"),
        ("Nc3", "3600"), ("a6", "9000"), ("Be3", "7200"), ("e5", "8400"),
        ("Nb3", "5400"), ("Be6", "7200"), ("f3", "4200"), ("Be7", "6000"),
    ]
    daily_moves_loss = [
        ("d4", "3600"), ("Nf6", "7200"), ("c4", "4800"), ("g6", "9600"),
        ("Nc3", "2400"), ("Bg7", "4800"), ("e4", "7200"), ("d6", "5400"),
        ("Nf3", "3600"), ("O-O", "4800"), ("Be2", "6000"), ("e5", "10800"),
    ]
    daily_moves_draw = [
        ("e4", "2400"), ("e5", "4800"), ("Nf3", "3600"), ("Nc6", "2400"),
        ("Bb5", "7200"), ("a6", "5400"), ("Ba4", "3600"), ("Nf6", "4800"),
        ("O-O", "4200"), ("Be7", "3600"),
    ]

    daily_june = [
        {
            "url": "https://www.chess.com/game/daily/200001",
            "pgn": make_daily_pgn((2026, 6, 1), (2026, 6, 11), USER, "alpine_knight", "1-0", daily_moves_win),
            "time_control": "1/259200", "end_time": ts(2026, 6, 11, 19, 30), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1640, "result": "win", "username": USER},
            "black": {"rating": 1618, "result": "resigned", "username": "alpine_knight"},
        },
        {
            "url": "https://www.chess.com/game/daily/200002",
            "pgn": make_daily_pgn((2026, 6, 3), (2026, 6, 14), "zurich_endgame", USER, "1-0", daily_moves_loss),
            "time_control": "1/259200", "end_time": ts(2026, 6, 14, 20, 15), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1685, "result": "win", "username": "zurich_endgame"},
            "black": {"rating": 1632, "result": "resigned", "username": USER},
        },
        {
            "url": "https://www.chess.com/game/daily/200003",
            "pgn": make_daily_pgn((2026, 5, 25), (2026, 6, 6), USER, "steady_rook", "1/2-1/2", daily_moves_draw),
            "time_control": "1/259200", "end_time": ts(2026, 6, 6, 12, 0), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1630, "result": "agreed", "username": USER},
            "black": {"rating": 1625, "result": "agreed", "username": "steady_rook"},
        },
        {
            "url": "https://www.chess.com/game/daily/200004",
            "pgn": make_daily_pgn((2026, 5, 29), (2026, 6, 9), "berlin_wall", USER, "0-1", daily_moves_win[:12]),
            "time_control": "1/259200", "end_time": ts(2026, 6, 9, 21, 0), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1590, "result": "checkmated", "username": "berlin_wall"},
            "black": {"rating": 1635, "result": "win", "username": USER},
        },
    ]

    daily_may = [
        {
            "url": "https://www.chess.com/game/daily/199001",
            "pgn": make_daily_pgn((2026, 5, 10), (2026, 5, 23), USER, "sicilian_fan", "1-0", daily_moves_win[:14]),
            "time_control": "1/259200", "end_time": ts(2026, 5, 23, 18, 0), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1612, "result": "win", "username": USER},
            "black": {"rating": 1595, "result": "resigned", "username": "sicilian_fan"},
        },
        {
            "url": "https://www.chess.com/game/daily/199002",
            "pgn": make_daily_pgn((2026, 5, 16), (2026, 5, 28), "carokan_club", USER, "1/2-1/2", daily_moves_draw),
            "time_control": "1/259200", "end_time": ts(2026, 5, 28, 17, 15), "rated": True,
            "time_class": "daily", "rules": "chess",
            "white": {"rating": 1620, "result": "repetition", "username": "carokan_club"},
            "black": {"rating": 1616, "result": "repetition", "username": USER},
        },
    ]

    live_june = [
        showcase_game,
        make_live_game(100002, "bullet", "60", (2026, 6, 15, 12, 18), "fast_mouse", 1580, "win", "timeout"),
        make_live_game(100003, "rapid", "600", (2026, 6, 14, 15, 10), "deep_thinker", 1650, "resigned", "win", is_white=False),
        make_live_game(100004, "blitz", "180", (2026, 6, 13, 21, 5), "CoachDanny", 1500, "win", "checkmated", is_bot=True),
        make_live_game(100005, "blitz", "300", (2026, 6, 13, 10, 40), "morning_pawn", 1610, "win", "resigned"),
        make_live_game(100006, "bullet", "60", (2026, 6, 12, 22, 15), "night_owl", 1595, "checkmated", "win", is_white=False),
        make_live_game(100007, "rapid", "600", (2026, 6, 10, 19, 45), "calm_bishop", 1630, "win", "resigned"),
        make_live_game(100008, "blitz", "180+2", (2026, 6, 8, 8, 25), "coffee_blitz", 1600, "resigned", "win"),
        make_live_game(100009, "bullet", "60", (2026, 6, 7, 16, 35), "speed_queen", 1575, "win", "checkmated", is_white=False),
    ]

    live_may = [
        make_live_game(100010, "blitz", "300", (2026, 5, 30, 14, 20), "may_rival", 1602, "win", "resigned"),
        make_live_game(100011, "rapid", "600", (2026, 5, 29, 20, 5), "endgame_pro", 1644, "resigned", "win", is_white=False),
    ]

    ongoing_daily = [
        {
            "url": "https://www.chess.com/game/daily/300001",
            "pgn": make_daily_pgn((2026, 6, 7), (2026, 6, 15), USER, "fjord_tactician", "*", daily_moves_draw[:8]),
            "time_control": "1/259200", "last_activity": ts(2026, 6, 15, 11, 20), "start_time": ts(2026, 6, 7, 9, 0),
            "turn": "white", "time_class": "daily", "rules": "chess",
            "white": f"https://api.chess.com/pub/player/{USER}",
            "black": "https://api.chess.com/pub/player/fjord_tactician",
        },
        {
            "url": "https://www.chess.com/game/daily/300002",
            "pgn": make_daily_pgn((2026, 6, 10), (2026, 6, 15), "basel_knight", USER, "*", daily_moves_win[:6]),
            "time_control": "1/259200", "last_activity": ts(2026, 6, 15, 14, 5), "start_time": ts(2026, 6, 10, 8, 30),
            "turn": "black", "time_class": "daily", "rules": "chess",
            "white": "https://api.chess.com/pub/player/basel_knight",
            "black": f"https://api.chess.com/pub/player/{USER}",
        },
    ]

    base = f"https://api.chess.com/pub/player/{USER}"
    responses = {
        f"{base}/games/archives": {
            "archives": [f"{base}/games/2026/05", f"{base}/games/2026/06"],
        },
        f"{base}/games/2026/06": {"games": live_june + daily_june},
        f"{base}/games/2026/05": {"games": live_may + daily_may},
        f"{base}/games": {"games": ongoing_daily},
        base: {
            "username": USER,
            "last_online": ts(2026, 6, 15, 17, 50),
            "joined": ts(2022, 3, 10, 12, 0),
        },
        f"{base}/stats": {
            "tactics": {
                "highest": {"rating": 2145, "date": ts(2026, 6, 14, 10, 30)},
                "lowest": {"rating": 1820, "date": ts(2026, 6, 9, 18, 0)},
            },
            "lessons": {
                "highest": {"rating": 1500, "date": ts(2026, 6, 11, 21, 15)},
            },
        },
        f"{base}/clubs": {
            "clubs": [
                {
                    "name": "Zurich Blitz Club",
                    "url": "https://www.chess.com/club/zurich-blitz-club",
                    "joined": ts(2026, 6, 12, 13, 0),
                },
            ],
        },
    }
    return responses, analysis_record


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format: str, *args) -> None:
        pass


def start_server() -> tuple[socketserver.TCPServer, int]:
    server = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def clamp_clip(box: dict, vp: dict) -> dict:
    x = max(0, box["x"])
    y = max(0, box["y"])
    w = min(vp["width"] - x, box["width"])
    h = min(vp["height"] - y, box["height"])
    return {"x": x, "y": y, "width": max(1, w), "height": max(1, h)}


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    responses, analysis_record = build_fixtures()
    chess_js_body = CHESS_JS_PATH.read_text(encoding="utf-8")
    server, port = start_server()
    base_url = f"http://127.0.0.1:{port}"
    errors: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=CHROME_PATH,
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            context = browser.new_context(
                viewport=VIEWPORT,
                device_scale_factor=2,
                reduced_motion="reduce",
                timezone_id="Europe/Zurich",
            )
            page = context.new_page()
            page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
            page.on("console", lambda msg: errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

            def handle_route(route):
                url = route.request.url
                parsed = urlparse(url)
                if url.startswith("https://www.googletagmanager.com/"):
                    return route.fulfill(status=200, content_type="application/javascript", body="")
                if url.startswith("https://cdnjs.cloudflare.com/ajax/libs/chess.js/"):
                    return route.fulfill(status=200, content_type="application/javascript", body=chess_js_body)
                if url in responses:
                    return route.fulfill(status=200, content_type="application/json", body=json.dumps(responses[url]))
                if parsed.hostname == "127.0.0.1" and parsed.path in ("/", "/index.html"):
                    html = (ROOT / "index.html").read_text(encoding="utf-8")
                    # Strip SRI hash during offline capture so local chess.js executes cleanly
                    import re
                    html = re.sub(r'\s+integrity="sha384-[^"]+"', "", html)
                    return route.fulfill(status=200, content_type="text/html; charset=utf-8", body=html)
                if url.startswith(base_url) or url.startswith("data:") or url.startswith("blob:"):
                    return route.continue_()
                return route.fulfill(status=204, body="")

            page.route("**/*", handle_route)

            # Freeze Date to deterministic mid-June 2026
            page.add_init_script(f"""
                (() => {{
                    const RealDate = Date;
                    const fixed = new RealDate({json.dumps(FIXED_ISO)}).getTime();
                    class FrozenDate extends RealDate {{
                        constructor(...args) {{
                            if (args.length === 0) super(fixed);
                            else super(...args);
                        }}
                        static now() {{ return fixed; }}
                    }}
                    globalThis.Date = FrozenDate;
                }})();
            """)

            # 1) Seed localStorage & IndexedDB on the local origin
            page.goto(f"{base_url}/index.html", wait_until="domcontentloaded")
            page.evaluate("""async (record) => {
                localStorage.setItem("chesstime_experimental_analysis", "1");
                await new Promise((resolve, reject) => {
                    const req = indexedDB.open("ChessTimeAnalysisCache", 1);
                    req.onupgradeneeded = () => {
                        if (!req.result.objectStoreNames.contains("analyses")) {
                            req.result.createObjectStore("analyses", { keyPath: "gameKey" });
                        }
                    };
                    req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction(["analyses"], "readwrite");
                        tx.objectStore("analyses").put(record);
                        tx.oncomplete = () => { db.close(); resolve(); };
                        tx.onerror = () => reject(tx.error);
                    };
                    req.onerror = () => reject(req.error);
                });
            }""", analysis_record)

            # 2) Load Move-Time Visualizer with showcase Blitz game & cached analysis
            page.goto(f"{base_url}/index.html?user={USER}&game=live/100001", wait_until="domcontentloaded")
            page.wait_for_selector(".analysis-panel", timeout=10000)
            page.wait_for_selector(".analysis-status-cached", timeout=10000)
            page.wait_for_selector(".analysis-stats-row", timeout=10000)

            # Select moveIdx 16 (White's 9. Nbd2 blunder, where SF prefers a2a4) in default pre-move mode
            # so BOTH the orange played arrow AND green best-move arrow appear simultaneously!
            move_rows = page.locator("#movesList .move-row")
            move_rows.nth(16).click()
            page.wait_for_selector(".analysis-best-arrow", timeout=5000)
            page.wait_for_timeout(150)

            # Screenshot 1: Move viewer with orange + green arrows
            layout_box = page.locator(".layout").bounding_box()
            assert layout_box is not None
            clip1 = clamp_clip({
                "x": layout_box["x"] - 8,
                "y": layout_box["y"] - 8,
                "width": layout_box["width"] + 16,
                "height": layout_box["height"] + 16,
            }, VIEWPORT)
            page.screenshot(path=str(OUT_DIR / "move-viewer-arrows.png"), clip=clip1, animations="disabled")

            # Screenshot 2: Clock Curve + Analysis Overview + Game Stats Card
            curve_box = page.locator("#clockCurveCard").bounding_box()
            stats_box = page.locator("#gameStatsCard").bounding_box()
            assert curve_box is not None and stats_box is not None
            top_y = min(curve_box["y"], stats_box["y"]) - 8
            bot_y = max(curve_box["y"] + curve_box["height"], stats_box["y"] + stats_box["height"]) + 8
            clip2 = clamp_clip({
                "x": min(curve_box["x"], stats_box["x"]) - 8,
                "y": top_y,
                "width": max(curve_box["width"], stats_box["width"]) + 16,
                "height": bot_y - top_y,
            }, VIEWPORT)
            page.screenshot(path=str(OUT_DIR / "clock-and-analysis-overview.png"), clip=clip2, animations="disabled")

            # Screenshot 3: Analysis Clock Lens (showing 9. Nbd2 blind spot bar + criticality line)
            page.get_by_role("tab", name="Clock").click()
            page.wait_for_selector(".analysis-bar-blunder", timeout=5000)
            page.wait_for_timeout(100)
            page.locator(".analysis-panel").screenshot(
                path=str(OUT_DIR / "analysis-clock-lens.png"),
                animations="disabled",
            )

            # Screenshot 4: Analysis Human Lens (select ply 19 opponent-to-move trap with replies!)
            page.get_by_role("tab", name="Human").click()
            page.wait_for_selector(".analysis-human-line", timeout=5000)
            # In pre-move mode, selecting moveIdx 19 shows stateIdx 19 (after 10. Bb3, Black to move)
            move_rows.nth(19).click()
            page.wait_for_selector(".analysis-replies", timeout=5000)
            page.wait_for_timeout(100)
            page.locator(".analysis-panel").screenshot(
                path=str(OUT_DIR / "analysis-human-lens.png"),
                animations="disabled",
            )

            # Screenshot 5: Daily Game Timeline (hover a finished game bar to show tooltip)
            page.goto(f"{base_url}/daily_game_timeline.html?user={USER}", wait_until="domcontentloaded")
            page.wait_for_selector(".game-bar-win", timeout=10000)
            page.wait_for_timeout(200)
            page.locator(".game-bar-win").first.hover()
            page.wait_for_timeout(150)
            legend_box = page.locator(".legend").bounding_box()
            cont_box = page.locator(".timeline-container").bounding_box()
            tip_box = page.locator("#gameTooltip").bounding_box()
            assert legend_box is not None and cont_box is not None
            bottom_edge = cont_box["y"] + cont_box["height"] + 16
            if tip_box is not None:
                bottom_edge = max(bottom_edge, tip_box["y"] + tip_box["height"] + 16)
            clip5 = clamp_clip({
                "x": min(legend_box["x"], cont_box["x"]) - 8,
                "y": legend_box["y"] - 8,
                "width": max(legend_box["width"], cont_box["width"]) + 16,
                "height": bottom_edge - (legend_box["y"] - 8),
            }, VIEWPORT)
            page.screenshot(path=str(OUT_DIR / "daily-timeline.png"), clip=clip5, animations="disabled")

            # Screenshot 6: Time of Day Activity
            page.goto(f"{base_url}/time_of_day.html?user={USER}", wait_until="domcontentloaded")
            page.wait_for_selector(".tod-container, #todChart", timeout=10000)
            page.wait_for_timeout(400)
            t_legend = page.locator(".legend").bounding_box()
            t_chart = page.locator("#todChart").bounding_box()
            assert t_legend is not None and t_chart is not None
            clip6 = clamp_clip({
                "x": min(t_legend["x"], t_chart["x"]) - 8,
                "y": t_legend["y"] - 8,
                "width": max(t_legend["width"], t_chart["width"]) + 16,
                "height": (t_chart["y"] + min(t_chart["height"], 640)) - t_legend["y"] + 16,
            }, VIEWPORT)
            page.screenshot(path=str(OUT_DIR / "time-of-day.png"), clip=clip6, animations="disabled")

            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    if errors:
        raise RuntimeError("Console/page errors during screenshot capture:\n" + "\n".join(errors))

    for name in sorted(p.name for p in OUT_DIR.glob("*.png")):
        size = (OUT_DIR / name).stat().st_size
        print(f"Captured {OUT_DIR / name} ({size:,} bytes)")


if __name__ == "__main__":
    main()
