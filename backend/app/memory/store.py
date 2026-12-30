import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator
from app.core.permissions import ActionAuditEntry


class LocalMemoryStore:
    """Local-first SQLite store for conversation history and permission audit logs."""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        # sqlite3.Connection's own context manager does not close the handle, which
        # keeps the database file locked on Windows. Always close explicitly.
        conn = sqlite3.connect(str(self.db_path))
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    action_name TEXT NOT NULL,
                    risk_level TEXT NOT NULL,
                    approved INTEGER NOT NULL,
                    summary TEXT NOT NULL
                )
                """
            )

    def add_message(self, role: str, content: str) -> None:
        with self._connect() as conn:
            conn.execute("INSERT INTO messages (role, content) VALUES (?, ?)", (role, content))

    def recent_messages(self, limit: int = 20) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT role, content, created_at FROM messages ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [{"role": r[0], "content": r[1], "created_at": r[2]} for r in reversed(rows)]

    def log_action(self, entry: ActionAuditEntry) -> None:
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO audit_log (timestamp, action_name, risk_level, approved, summary) VALUES (?, ?, ?, ?, ?)",
                (
                    entry.timestamp.isoformat(),
                    entry.action_name,
                    entry.risk_level.value,
                    1 if entry.approved else 0,
                    entry.summary,
                ),
            )
