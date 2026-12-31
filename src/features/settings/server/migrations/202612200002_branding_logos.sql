DELETE FROM settings WHERE key = 'site.logo';

UPDATE settings
SET value_json = '"/nara.png"',
    revision = revision + 1,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE key = 'site.favicon'
  AND value_json NOT LIKE '%/api/settings/branding/%';
