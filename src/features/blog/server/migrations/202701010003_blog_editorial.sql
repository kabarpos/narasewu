ALTER TABLE blog_posts ADD COLUMN pre_trash_status TEXT;
ALTER TABLE blog_posts ADD COLUMN autosave_json TEXT;
ALTER TABLE blog_posts ADD COLUMN autosave_at INTEGER;

CREATE TABLE blog_post_revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  body_json TEXT NOT NULL,
  status TEXT NOT NULL,
  seo_title TEXT,
  seo_description TEXT,
  cover_media_id TEXT,
  sticky INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  category_ids_json TEXT NOT NULL DEFAULT '[]',
  tag_ids_json TEXT NOT NULL DEFAULT '[]',
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX blog_post_revisions_post_idx ON blog_post_revisions(post_id, revision DESC);
