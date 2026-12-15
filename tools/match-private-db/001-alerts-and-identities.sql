-- Run in a fresh restricted Cloudflare D1 MATCH_PRIVATE_DB via reviewed migrations; no production Firestore rule edits.
CREATE TABLE IF NOT EXISTS match_alert_state (
  tournament_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)), revision INTEGER NOT NULL DEFAULT 0, snapshot TEXT NOT NULL DEFAULT '{}', last_unlinked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS match_identity_links (
  tournament_id TEXT NOT NULL, division_id TEXT NOT NULL, registration_id TEXT NOT NULL, player_index INTEGER NOT NULL CHECK (player_index IN (0,1)),
  uid TEXT NOT NULL, verified_by TEXT NOT NULL, linked_at TEXT NOT NULL,
  PRIMARY KEY(tournament_id,division_id,registration_id,player_index),
  UNIQUE(tournament_id,division_id,registration_id,uid)
);
CREATE INDEX IF NOT EXISTS match_identity_user_scope ON match_identity_links(uid,tournament_id,division_id);
CREATE TABLE IF NOT EXISTS match_alert_devices (
  token TEXT PRIMARY KEY, uid TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS match_alert_device_user ON match_alert_devices(uid,updated_at DESC);
CREATE TABLE IF NOT EXISTS match_alert_inbox (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, tournament_id TEXT NOT NULL, division_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('registration','wait','court','start','finish')),
  title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER,
  send_after INTEGER NOT NULL, lease_until INTEGER, push_status TEXT NOT NULL DEFAULT 'pending', push_attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS match_alert_inbox_user ON match_alert_inbox(uid,created_at DESC);
CREATE INDEX IF NOT EXISTS match_alert_inbox_unread ON match_alert_inbox(uid,read_at);
CREATE INDEX IF NOT EXISTS match_alert_inbox_timeline ON match_alert_inbox(tournament_id,created_at DESC);
CREATE INDEX IF NOT EXISTS match_alert_inbox_lease ON match_alert_inbox(tournament_id,push_status,lease_until);
CREATE INDEX IF NOT EXISTS match_alert_inbox_delivery ON match_alert_inbox(tournament_id,push_status,send_after);
