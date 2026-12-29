-- Persist Nocturne personalization independently for every authenticated account.
CREATE TABLE IF NOT EXISTS user_personalization (
  user_id TEXT PRIMARY KEY,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_personalization_updated
  ON user_personalization (updated_at);
