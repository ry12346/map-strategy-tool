// Created on first use, so the person who publishes the tool never has to run SQL by hand.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY, author_id TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL,
    version INTEGER NOT NULL, item_count INTEGER NOT NULL,
    source_id TEXT, source_author TEXT, source_title TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, deleted_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS plans_author ON plans(author_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS plans_deleted ON plans(deleted_at, updated_at)`
];
