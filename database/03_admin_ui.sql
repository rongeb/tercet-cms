-- 3. Tables of the administration interface.
SET client_encoding TO 'UTF8';

CREATE TYPE user_role AS ENUM ('user', 'admin');

CREATE TABLE users (
  id serial PRIMARY KEY,
  username text NOT NULL CHECK (length(username) BETWEEN 3 AND 128),
  -- NULL: account that only signs in with Google or Microsoft.
  password_hash text,
  must_change_password boolean NOT NULL DEFAULT false,
  role user_role NOT NULL DEFAULT 'user',
  -- NULL: default language (ADMIN_LOCALE).
  locale text CHECK (locale IN ('en', 'fr')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

-- Sign-in with Google or Microsoft (optional). The account is recognised by "issuer" and "subject", never by the e-mail.
CREATE TABLE user_identities (
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  issuer text NOT NULL,
  subject text NOT NULL,
  -- E-mail at the time of the last sign-in, for display.
  label text NOT NULL DEFAULT '',
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  PRIMARY KEY (user_id, provider),
  UNIQUE (issuer, subject)
);

-- Invitation links, single use. Only the hash of the token is kept.
CREATE TABLE user_invitations (
  user_id int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '48 hours'
);

-- Sessions of the back office and the extranet.
CREATE TABLE sessions (
  sid_hash bytea PRIMARY KEY,
  data jsonb NOT NULL,
  user_id int REFERENCES users ON DELETE CASCADE,
  member_id int REFERENCES members ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_member_idx ON sessions (member_id);

-- Templates offered in the editor.
CREATE TABLE html_templates (
  id serial PRIMARY KEY,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 128),
  html text NOT NULL
);

-- Log, read from newest to oldest through its primary key. "action" is a code, translated on display.
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  username text NOT NULL,
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  ip text NOT NULL DEFAULT ''
);

-- Full content of a page's draft, without the modification dates: two equal copies = nothing to publish.
-- The time zone is fixed, because it changes how dates are written.
CREATE FUNCTION page_snapshot(p int) RETURNS jsonb LANGUAGE sql STABLE SET timezone TO 'UTC' AS $$
  SELECT jsonb_build_object(
    'page', to_jsonb(pages) - 'updated_at',
    'seo', (SELECT to_jsonb(q) - '{page_id,updated_at}'::text[] FROM page_seo q WHERE q.page_id = p),
    'metas', coalesce((SELECT jsonb_agg(jsonb_build_object('name', m.name, 'value', m.value) ORDER BY m.id) FROM page_metas m WHERE m.page_id = p), '[]'),
    'sections', coalesce((SELECT jsonb_agg(to_jsonb(s) - 'page_id' ORDER BY s.position, s.id) FROM sections s WHERE s.page_id = p), '[]'),
    'contents', coalesce((SELECT jsonb_agg(to_jsonb(c) - '{search,updated_at}'::text[] ORDER BY c.position, c.id)
      FROM contents c JOIN sections s ON s.id = c.section_id WHERE s.page_id = p), '[]'))
  FROM pages WHERE id = p
$$;

-- Puts the draft of these pages online and keeps a copy in the history.
CREATE FUNCTION publish_pages(ids int[], author_name text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  p int;
  snapshot jsonb;
  version int;
BEGIN
  -- Two simultaneous publications run one after the other.
  PERFORM 1 FROM pages WHERE id = ANY (ids) ORDER BY id FOR UPDATE;
  DELETE FROM live_pages WHERE id = ANY (ids);
  FOR p IN SELECT id FROM pages WHERE id = ANY (ids) ORDER BY id LOOP
    snapshot := page_snapshot(p);
    SELECT v.id INTO version FROM (SELECT * FROM page_versions WHERE page_id = p ORDER BY id DESC LIMIT 1) v WHERE v.data = snapshot;
    IF version IS NULL THEN
      INSERT INTO page_versions (page_id, data, author) VALUES (p, snapshot, author_name) RETURNING id INTO version;
    END IF;
    INSERT INTO live_pages (id, title, slug, position, scope, space_id, template, contact_form, comment_form, update_form, upload_form, created_at, updated_at, version_id)
      SELECT id, title, slug, position, scope, space_id, template, contact_form, comment_form, update_form, upload_form, created_at, updated_at, version FROM pages WHERE id = p;
    INSERT INTO live_page_seo (page_id, title, description, canonical_url, noindex, og_title, og_description, og_image, schema_type, author, summary, faq, sources, in_llms, updated_at)
      SELECT page_id, title, description, canonical_url, noindex, og_title, og_description, og_image, schema_type, author, summary, faq, sources, in_llms, updated_at FROM page_seo WHERE page_id = p;
    INSERT INTO live_page_metas (id, page_id, name, value) SELECT id, page_id, name, value FROM page_metas WHERE page_id = p;
    INSERT INTO live_sections (id, page_id, title, position) SELECT id, page_id, title, position FROM sections WHERE page_id = p;
    INSERT INTO live_contents (id, section_id, type, source_id, title, subtitle, html, image, image2, author, themes, text1, text2, text3, gps, position, created_at, updated_at)
      SELECT c.id, c.section_id, c.type, c.source_id, c.title, c.subtitle, c.html, c.image, c.image2, c.author, c.themes, c.text1, c.text2, c.text3, c.gps, c.position, c.created_at, c.updated_at
      FROM contents c JOIN sections s ON s.id = c.section_id WHERE s.page_id = p;
    -- Comments follow an article moved to another page.
    UPDATE comments k SET page_id = p FROM live_contents c JOIN live_sections s ON s.id = c.section_id
      WHERE s.page_id = p AND k.content_id = c.id AND k.page_id <> p;
    DELETE FROM page_versions WHERE page_id = p AND id NOT IN (SELECT id FROM page_versions WHERE page_id = p ORDER BY id DESC LIMIT 20);
  END LOOP;
END $$;
