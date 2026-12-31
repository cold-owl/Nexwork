-- Migration 0034: THE ACADEMY — Private learner profile snapshot per generated plan version.
-- Strictly additive migration; preserves all existing rows from 0001-0033.
-- Nullable so historical plan versions created before snapshots were recorded remain valid.

ALTER TABLE academy_generated_plans ADD COLUMN profile_snapshot_json TEXT;
