-- Apply after the private identity/notifications migration, to MATCH_PRIVATE_DB only.
CREATE TABLE IF NOT EXISTS player_score_reports (
  tournament_id TEXT NOT NULL, division_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('prelim','main')), match_id TEXT NOT NULL,
  team_a_id TEXT NOT NULL, team_b_id TEXT NOT NULL, generation TEXT NOT NULL, assignment_key TEXT NOT NULL,
  submitted_by TEXT NOT NULL, score_a INTEGER NOT NULL, score_b INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, division_id, phase, match_id, team_a_id, team_b_id, generation, assignment_key),
  CHECK ((score_a=6 AND score_b BETWEEN 0 AND 5) OR (score_b=6 AND score_a BETWEEN 0 AND 5))
);
CREATE INDEX IF NOT EXISTS player_score_reports_mine ON player_score_reports(tournament_id,division_id,submitted_by,created_at);
CREATE INDEX IF NOT EXISTS player_score_reports_review ON player_score_reports(tournament_id,division_id,created_at);
