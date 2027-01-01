CREATE TABLE blog_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES blog_comments(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  author_email TEXT NOT NULL DEFAULT '',
  author_id TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'spam')),
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX blog_comments_post_status_idx ON blog_comments(post_id, status, created_at);
CREATE INDEX blog_comments_status_idx ON blog_comments(status, created_at);
CREATE INDEX blog_comments_ip_idx ON blog_comments(ip_hash, created_at);
