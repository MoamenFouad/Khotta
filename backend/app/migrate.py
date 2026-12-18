"""Tiny forward-only migrations.

create_all() makes new tables but never changes existing ones, so columns added
after the first deploy are added here. Each entry is safe to run on every start.
"""

import logging

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

log = logging.getLogger("khotta.migrate")

# table, column, SQL type (valid in both Postgres and SQLite)
COLUMNS = [
    ("tasks", "start_at", "TIMESTAMP"),
    ("users", "mcp_token_hash", "VARCHAR(64)"),
    ("projects", "brief", "TEXT"),
    ("users", "roast_ok", "BOOLEAN DEFAULT FALSE"),
    ("users", "roast_level", "VARCHAR(10) DEFAULT 'spicy'"),
    ("users", "remind_every", "INTEGER DEFAULT 4"),
    ("task_assignees", "done_at", "TIMESTAMP"),
    ("users", "quiet_start", "INTEGER DEFAULT 23"),
    ("users", "quiet_end", "INTEGER DEFAULT 9"),
    ("users", "photo_version", "INTEGER DEFAULT 0"),
    ("projects", "photo_version", "INTEGER DEFAULT 0"),
    ("projects", "chat_khotta", "BOOLEAN DEFAULT TRUE"),
    ("projects", "chat_mode", "VARCHAR(10) DEFAULT 'mention'"),
    ("projects", "chat_ideas", "BOOLEAN DEFAULT TRUE"),
    ("projects", "chat_tasks", "BOOLEAN DEFAULT TRUE"),
    ("projects", "chat_catchup", "BOOLEAN DEFAULT TRUE"),
    ("pending_actions", "group_message_id", "INTEGER"),
    ("users", "google_sub", "VARCHAR(64)"),
    ("users", "apple_sub", "VARCHAR(64)"),
    ("group_messages", "kind", "VARCHAR(10) DEFAULT 'text'"),
    ("group_messages", "media_id", "INTEGER"),
    ("group_messages", "reply_to_id", "INTEGER"),
    ("group_messages", "transcript", "TEXT"),
    ("group_messages", "deleted", "BOOLEAN DEFAULT FALSE"),
    ("tasks", "source", "VARCHAR(20)"),
    ("tasks", "external_id", "VARCHAR(64)"),
    ("tasks", "external_url", "VARCHAR(500)"),
    ("tasks", "external_meta", "TEXT"),
    ("users", "whats_new_seen", "VARCHAR(20)"),
]


def run(engine: Engine) -> None:
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table, column, sql_type in COLUMNS:
            if table not in tables:
                continue
            existing = {c["name"] for c in insp.get_columns(table)}
            if column not in existing:
                conn.execute(text(f'ALTER TABLE {table} ADD COLUMN {column} {sql_type}'))
                log.info("Added column %s.%s", table, column)
        # Tasks made before multi-assign: copy their single assignee into task_assignees.
        if "task_assignees" in set(inspect(conn).get_table_names()):
            n = conn.execute(text(
                "INSERT INTO task_assignees (task_id, user_id, position) "
                "SELECT t.id, t.assignee_id, 0 FROM tasks t WHERE t.assignee_id IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.user_id = t.assignee_id)"
            )).rowcount
            if n:
                log.info("Backfilled %s task assignees", n)
