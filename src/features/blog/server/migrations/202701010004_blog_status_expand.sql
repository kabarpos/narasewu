CREATE TEMP TABLE tmp_blog_post_categories AS SELECT * FROM blog_post_categories;
CREATE TEMP TABLE tmp_blog_post_tags AS SELECT * FROM blog_post_tags;
CREATE TEMP TABLE tmp_blog_post_revisions AS SELECT * FROM blog_post_revisions;

DROP TABLE blog_post_tags;
DROP TABLE blog_post_categories;
DROP TABLE blog_post_revisions;

CREATE TABLE blog_posts_new (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  body_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'published', 'archived', 'trashed')),
  seo_title TEXT,
  seo_description TEXT,
  author_id TEXT NOT NULL REFERENCES users(id),
  cover_media_id TEXT,
  sticky INTEGER NOT NULL DEFAULT 0,
  pre_trash_status TEXT,
  autosave_json TEXT,
  autosave_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO blog_posts_new
  (id, slug, title, excerpt, body_json, status, seo_title, seo_description, author_id,
   cover_media_id, sticky, pre_trash_status, autosave_json, autosave_at,
   revision, published_at, created_at, updated_at)
SELECT
  id, slug, title, excerpt, body_json, status, seo_title, seo_description, author_id,
  cover_media_id, sticky, pre_trash_status, autosave_json, autosave_at,
  revision, published_at, created_at, updated_at
FROM blog_posts;

DROP TABLE blog_posts;
ALTER TABLE blog_posts_new RENAME TO blog_posts;
CREATE INDEX blog_posts_status_published_idx ON blog_posts(status, published_at);

CREATE TABLE blog_post_categories (
  post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES blog_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, category_id)
);
CREATE TABLE blog_post_tags (
  post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES blog_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);
CREATE INDEX blog_post_categories_category_idx ON blog_post_categories(category_id);
CREATE INDEX blog_post_tags_tag_idx ON blog_post_tags(tag_id);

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

INSERT INTO blog_post_categories SELECT * FROM tmp_blog_post_categories;
INSERT INTO blog_post_tags SELECT * FROM tmp_blog_post_tags;
INSERT INTO blog_post_revisions SELECT * FROM tmp_blog_post_revisions;

DROP TABLE tmp_blog_post_categories;
DROP TABLE tmp_blog_post_tags;
DROP TABLE tmp_blog_post_revisions;
