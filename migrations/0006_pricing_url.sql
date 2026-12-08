-- Official pricing page link for software profiles (AI Tools directory, stage 1).
-- Additive only: one nullable column; existing rows are unchanged.
ALTER TABLE software ADD COLUMN pricing_url TEXT;
