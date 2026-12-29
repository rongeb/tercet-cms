-- 2. SEO and GEO tables.
SET client_encoding TO 'UTF8';

-- The primary key serves as the index: at most one row per page.
CREATE TABLE page_seo (
  page_id int PRIMARY KEY REFERENCES pages ON DELETE CASCADE,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  canonical_url text NOT NULL DEFAULT '',
  noindex boolean NOT NULL DEFAULT false,
  og_title text NOT NULL DEFAULT '', og_description text NOT NULL DEFAULT '', og_image text NOT NULL DEFAULT '',
  schema_type text NOT NULL DEFAULT 'WebPage',
  author text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '' CHECK (length(summary) <= 1000),
  faq jsonb NOT NULL DEFAULT '[]',
  sources jsonb NOT NULL DEFAULT '[]',
  in_llms boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Online version, like the other "live_" tables.
CREATE TABLE live_page_seo (
  LIKE page_seo,
  PRIMARY KEY (page_id),
  FOREIGN KEY (page_id) REFERENCES live_pages ON DELETE CASCADE
);

-- Site settings: a single row.
CREATE TABLE seo_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  site_name text NOT NULL DEFAULT 'Tercet CMS',
  site_description text NOT NULL DEFAULT '',
  lang text NOT NULL DEFAULT 'en',
  org_type text NOT NULL DEFAULT 'Organization',
  org_name text NOT NULL DEFAULT '',
  org_logo text NOT NULL DEFAULT '',
  org_phone text NOT NULL DEFAULT '', org_email text NOT NULL DEFAULT '', org_address text NOT NULL DEFAULT '',
  same_as jsonb NOT NULL DEFAULT '[]',
  default_og_image text NOT NULL DEFAULT '',
  indexable boolean NOT NULL DEFAULT true,
  blocked_bots jsonb NOT NULL DEFAULT '[]',
  llms_enabled boolean NOT NULL DEFAULT true,
  -- AI assistance: off until someone enables it in "Site settings".
  ai_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO seo_settings DEFAULT VALUES;

-- Requests made to the AI, counted per month.
CREATE TABLE ai_usage (
  month date PRIMARY KEY,
  requests int NOT NULL DEFAULT 0
);

CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON live_page_seo FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON seo_settings FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
