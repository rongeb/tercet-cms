-- 1. Creates the database if it does not exist, then the tables of the public site and the extranet.
-- "npm run db:init" runs the four files. With psql: see README.
\set ON_ERROR_STOP on
\if :{?base}
\else
\set base tercet
\endif
SELECT format('CREATE DATABASE %I ENCODING ''UTF8'' TEMPLATE template0', :'base')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'base')
\gexec
\connect :"base"
SET client_encoding TO 'UTF8';

CREATE TYPE page_scope AS ENUM ('public', 'private');
CREATE TYPE content_type AS ENUM ('content', 'gallery', 'blog', 'map', 'link');
CREATE TYPE comment_status AS ENUM ('pending', 'visible', 'hidden');
CREATE TYPE upload_status AS ENUM ('waiting', 'validated', 'refused', 'obsolete');

-- Private spaces of the extranet and their clients.
CREATE TABLE spaces (
  id serial PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE members (
  id serial PRIMARY KEY,
  space_id int NOT NULL REFERENCES spaces ON DELETE CASCADE,
  email text NOT NULL CHECK (length(email) <= 254),
  password_hash text NOT NULL,
  validated boolean NOT NULL DEFAULT false,
  first_name text NOT NULL DEFAULT '', last_name text NOT NULL DEFAULT '', company text NOT NULL DEFAULT '',
  street_number text NOT NULL DEFAULT '', street1 text NOT NULL DEFAULT '', street2 text NOT NULL DEFAULT '',
  street3 text NOT NULL DEFAULT '', zipcode text NOT NULL DEFAULT '', city text NOT NULL DEFAULT '',
  home_phone text NOT NULL DEFAULT '', mobile_phone text NOT NULL DEFAULT '', website text NOT NULL DEFAULT '',
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Login of a client; also used to find the clients of a space.
CREATE UNIQUE INDEX members_space_email_key ON members (space_id, lower(email));

CREATE TABLE password_resets (
  token_hash bytea PRIMARY KEY,
  member_id int NOT NULL REFERENCES members ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_resets_member_idx ON password_resets (member_id);

-- Page > section > content. These tables are the draft, edited in the administration.
-- The public site only reads the "live_" tables, filled by publish_pages (03_admin_ui.sql).
CREATE TABLE pages (
  id serial PRIMARY KEY,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 128),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,127}$'),
  position int NOT NULL DEFAULT -1,
  scope page_scope NOT NULL DEFAULT 'public',
  space_id int REFERENCES spaces ON DELETE CASCADE,
  template text NOT NULL DEFAULT 'default',
  contact_form boolean NOT NULL DEFAULT false,
  comment_form boolean NOT NULL DEFAULT false,
  update_form boolean NOT NULL DEFAULT false,
  upload_form boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'private') = (space_id IS NOT NULL))
);
-- The address comes first: it is what every visit looks up.
CREATE UNIQUE INDEX pages_slug_key ON pages (slug, coalesce(space_id, 0));
CREATE INDEX pages_space_idx ON pages (space_id, position);

CREATE TABLE page_metas (
  id serial PRIMARY KEY,
  page_id int NOT NULL REFERENCES pages ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 256),
  value text NOT NULL CHECK (length(value) <= 512)
);
CREATE INDEX page_metas_page_idx ON page_metas (page_id);

CREATE TABLE sections (
  id serial PRIMARY KEY,
  page_id int NOT NULL REFERENCES pages ON DELETE CASCADE,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 128),
  position int NOT NULL DEFAULT -1
);
CREATE INDEX sections_page_idx ON sections (page_id, position);

CREATE TABLE contents (
  id serial PRIMARY KEY,
  section_id int NOT NULL REFERENCES sections ON DELETE CASCADE,
  type content_type NOT NULL DEFAULT 'content',
  source_id int REFERENCES contents ON DELETE SET NULL,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 128),
  subtitle text NOT NULL DEFAULT '' CHECK (length(subtitle) <= 128),
  html text NOT NULL DEFAULT '',
  image text NOT NULL DEFAULT '', image2 text NOT NULL DEFAULT '',
  author text NOT NULL DEFAULT '', themes text NOT NULL DEFAULT '',
  text1 text NOT NULL DEFAULT '', text2 text NOT NULL DEFAULT '', text3 text NOT NULL DEFAULT '',
  gps jsonb NOT NULL DEFAULT '[]',
  position int NOT NULL DEFAULT -1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (
    to_tsvector('english'::regconfig, title || ' ' || subtitle || ' ' || author || ' ' || themes || ' ' ||
      regexp_replace(html, '<[^>]*>', ' ', 'g'))) STORED
);
CREATE INDEX contents_section_idx ON contents (section_id, position);
CREATE INDEX contents_source_idx ON contents (source_id);
CREATE INDEX contents_search_idx ON contents USING gin (search);

-- One full copy per publication; the last 20 of each page are kept.
CREATE TABLE page_versions (
  id serial PRIMARY KEY,
  page_id int NOT NULL REFERENCES pages ON DELETE CASCADE,
  data jsonb NOT NULL,
  author text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX page_versions_page_idx ON page_versions (page_id, id DESC);

-- Online version. A page missing from live_pages is not published.
CREATE TABLE live_pages (
  LIKE pages INCLUDING CONSTRAINTS,
  version_id int NOT NULL REFERENCES page_versions,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (id) REFERENCES pages ON DELETE CASCADE
);
CREATE UNIQUE INDEX live_pages_slug_key ON live_pages (slug, coalesce(space_id, 0));
CREATE INDEX live_pages_space_idx ON live_pages (space_id, position);
CREATE INDEX live_pages_version_idx ON live_pages (version_id);

CREATE TABLE live_page_metas (
  LIKE page_metas,
  PRIMARY KEY (id),
  FOREIGN KEY (page_id) REFERENCES live_pages ON DELETE CASCADE
);
CREATE INDEX live_page_metas_page_idx ON live_page_metas (page_id);

CREATE TABLE live_sections (
  LIKE sections,
  PRIMARY KEY (id),
  FOREIGN KEY (page_id) REFERENCES live_pages ON DELETE CASCADE
);
CREATE INDEX live_sections_page_idx ON live_sections (page_id, position);

CREATE TABLE live_contents (
  LIKE contents INCLUDING GENERATED,
  PRIMARY KEY (id),
  FOREIGN KEY (section_id) REFERENCES live_sections ON DELETE CASCADE
);
CREATE INDEX live_contents_section_idx ON live_contents (section_id, position);
CREATE INDEX live_contents_search_idx ON live_contents USING gin (search);

-- Exchanges with visitors.
CREATE TABLE comments (
  id serial PRIMARY KEY,
  page_id int NOT NULL REFERENCES pages ON DELETE CASCADE,
  -- No foreign key: an article deleted from the draft stays online, with its comments, until publication.
  content_id int NOT NULL,
  name text NOT NULL, company text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  body text NOT NULL,
  status comment_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_content_idx ON comments (content_id, status, created_at);
CREATE INDEX comments_page_idx ON comments (page_id);
-- Number of comments to moderate, shown on the dashboard.
CREATE INDEX comments_pending_idx ON comments (created_at DESC) WHERE status = 'pending';

CREATE TABLE messages (
  id serial PRIMARY KEY,
  kind text NOT NULL DEFAULT 'contact',
  name text NOT NULL DEFAULT '', company text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_created_idx ON messages (created_at DESC, id DESC);

-- Library of the site, then files sent by the extranet's clients.
CREATE TABLE files (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  ext text NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 128),
  meta text NOT NULL DEFAULT '',
  thumbnail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE member_files (
  id serial PRIMARY KEY,
  space_id int REFERENCES spaces ON DELETE SET NULL,
  member_id int REFERENCES members ON DELETE SET NULL,
  name text NOT NULL UNIQUE,
  original_name text NOT NULL,
  ext text NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  comment text NOT NULL DEFAULT '',
  status upload_status NOT NULL DEFAULT 'waiting',
  thumbnail text,
  author text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_files_status_idx ON member_files (status, created_at DESC);
CREATE INDEX member_files_member_idx ON member_files (member_id, id DESC);
CREATE INDEX member_files_space_idx ON member_files (space_id);

-- Any change to the public site (publication, comment, settings) is announced to the servers, which then empty their page cache.
-- The draft announces nothing: nobody sees it.
-- The triggers also cover changes made directly in SQL.
CREATE FUNCTION notify_site_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('site_changed', '');
  RETURN NULL;
END $$;

CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON live_pages FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON live_sections FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON live_contents FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON live_page_metas FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
-- A pending comment changes nothing on the site: a visitor must not be able to empty the cache.
CREATE TRIGGER site_changed_insert AFTER INSERT ON comments FOR EACH ROW WHEN (NEW.status = 'visible') EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed_update AFTER UPDATE ON comments FOR EACH ROW WHEN (OLD.status = 'visible' OR NEW.status = 'visible') EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed_delete AFTER DELETE ON comments FOR EACH ROW WHEN (OLD.status = 'visible') EXECUTE FUNCTION notify_site_changed();
CREATE TRIGGER site_changed_truncate AFTER TRUNCATE ON comments FOR EACH STATEMENT EXECUTE FUNCTION notify_site_changed();
