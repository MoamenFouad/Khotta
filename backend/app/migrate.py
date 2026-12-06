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
