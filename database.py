"""
SQLite helper: connection + schema creation.
The database file (attendance.db) is created automatically on first run.
"""
import os
import sqlite3

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "attendance.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name           TEXT NOT NULL,
    roll_or_employee_id TEXT NOT NULL UNIQUE,
    department          TEXT,
    email               TEXT,
    phone               TEXT,
    created_at          TEXT NOT NULL            -- 'YYYY-MM-DD HH:MM:SS' (local time)
);

CREATE TABLE IF NOT EXISTS face_images (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    image_path  TEXT NOT NULL,                   -- e.g. 'faces/3/front.jpg' (relative to /static)
    angle_label TEXT NOT NULL,                   -- front / left / right / up / down
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS face_descriptors (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    descriptor TEXT NOT NULL,                    -- JSON array of 128 floats
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date             TEXT NOT NULL,              -- 'YYYY-MM-DD'
    login_time       TEXT NOT NULL,              -- 'YYYY-MM-DD HH:MM:SS'
    logout_time      TEXT,                       -- NULL while still logged in
    duration_minutes REAL,                       -- filled on logout
    UNIQUE (user_id, date)                       -- one attendance row per person per day
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);
"""


def get_conn():
    """Open a connection that returns rows as dict-like objects."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    """Create all tables if they don't exist yet."""
    with get_conn() as conn:
        conn.executescript(SCHEMA)
