-- Editor-chosen social share images for software profiles, categories and comparisons.
-- Additive only: a nullable column per table, so existing rows keep the default share cards.
-- (pages.og_media_id already exists from 0001.)
ALTER TABLE software ADD COLUMN og_media_id INTEGER REFERENCES media(id);
ALTER TABLE categories ADD COLUMN og_media_id INTEGER REFERENCES media(id);
ALTER TABLE comparisons ADD COLUMN og_media_id INTEGER REFERENCES media(id);
