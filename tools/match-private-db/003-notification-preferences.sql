-- Per-account alert choices. Existing alert history and device registrations are unchanged.
CREATE TABLE IF NOT EXISTS match_alert_preferences (
  uid TEXT PRIMARY KEY,
  mask INTEGER NOT NULL DEFAULT 63 CHECK(mask BETWEEN 0 AND 63),
  last_test_at INTEGER NOT NULL DEFAULT 0
);
