-- 4. Demo data, to be customised in the administration: a home page, a news page
-- with its comments, and a private space with its welcome page.
-- Accounts are not created here: see "npm run admin:create".
SET client_encoding TO 'UTF8';

INSERT INTO pages (id, title, slug, position, template, contact_form) VALUES
(1, 'Home', 'index', 1, 'index', true);

INSERT INTO pages (id, title, slug, position, template, comment_form) VALUES
(2, 'News', 'news', 2, 'blog', true);

-- Private space of the extranet. Its token, which appears in the login link, is drawn at random: it is different on every site.
INSERT INTO spaces (id, name, token) VALUES
(1, 'Clients', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

INSERT INTO pages (id, title, slug, position, scope, space_id) VALUES
(3, 'Welcome', 'welcome', 1, 'private', 1);

INSERT INTO page_seo (page_id, title, description) VALUES
(1, 'Demonstration website – title to customise', 'Demonstration description: sum up what you do in one or two sentences; it appears in search results.'),
(2, 'News – title to customise', 'Demonstration description: announce the subject of your articles in one or two sentences.');

-- The position of each section determines its role in the "index" template (see README).
INSERT INTO sections (id, page_id, title, position) VALUES
(2, 1, 'Menu', 2),
(3, 1, 'Carousel', 3),
(4, 1, 'About', 4),
(5, 1, 'Gallery', 5),
(6, 1, 'Highlight', 6),
(7, 1, 'Contact', 7),
(8, 1, 'Map', 8),
(9, 1, 'Legal notice', 9),
(10, 2, '', 1),
(11, 3, '', 1);

-- In the carousel and the gallery, the picture comes from the "image" field. In the gallery, the subtitle is the filter category.
INSERT INTO contents (id, section_id, type, title, subtitle, image, html, gps, position) VALUES
(2, 2, 'content', 'Main menu', '', '', '<ul>
<li><a href="#home">Home</a></li>
<li><a href="#about">About</a></li>
<li><a href="#gallery">Gallery</a></li>
<li><a href="#services">Services</a></li>
<li><a href="/news">News</a></li>
<li><a href="#contact">Contact</a></li>
</ul>', '[]', 1),
(3, 3, 'gallery', 'Image 1', '', '/filesbank/demo-carousel-1.jpg', '<h1>Welcome to your website</h1>
<p class="lead">Replace this demonstration content from the back office.</p>', '[]', 1),
(4, 3, 'gallery', 'Image 2', '', '/filesbank/demo-carousel-2.jpg', '<h2>Show what you do</h2>
<p class="lead">One short sentence is enough for each picture.</p>', '[]', 2),
(5, 3, 'gallery', 'Image 3', '', '/filesbank/demo-carousel-3.jpg', '<h2>Make visitors want to know more</h2>
<p class="lead">Add, hide or reorder the pictures as you like.</p>', '[]', 3),
(6, 4, 'content', 'About', '', '', '<div class="text-center">
<h2>Who are we?</h2>
<p class="lead">Describe your organisation in a few lines: what you do, for whom, and what sets you apart.</p>
<p>A clear and precise text helps visitors and search engines alike to understand your website.</p>
</div>', '[]', 1),
(7, 5, 'content', 'Gallery title', '', '', '<h2>Picture gallery</h2>', '[]', 1),
(8, 5, 'gallery', 'Sample picture 1', 'Category A', '/filesbank/demo-gallery-1.jpg', '', '[]', 2),
(9, 5, 'gallery', 'Sample picture 2', 'Category B', '/filesbank/demo-gallery-2.jpg', '', '[]', 3),
(10, 5, 'gallery', 'Sample picture 3', 'Category A', '/filesbank/demo-gallery-3.jpg', '', '[]', 4),
(11, 5, 'gallery', 'Sample picture 4', 'Category B', '/filesbank/demo-gallery-4.jpg', '', '[]', 5),
(12, 5, 'gallery', 'Sample picture 5', 'Category A', '/filesbank/demo-gallery-5.jpg', '', '[]', 6),
(13, 5, 'gallery', 'Sample picture 6', 'Category B', '/filesbank/demo-gallery-6.jpg', '', '[]', 7),
(14, 6, 'content', 'Services', '', '', '<h2>A project, a question?</h2>
<p class="lead">Highlight an offer, a service or a piece of news.</p>
<p><a class="btn btn-dark" href="#contact">Contact us</a></p>', '[]', 1),
(15, 7, 'content', 'Contact details', '', '', '<h2>Contact</h2>
<div class="row">
<div class="col-md-4">
<h3 class="h5">Address</h3>
<p>1 Example Street<br />75000 Paris, France</p>
</div>
<div class="col-md-4">
<h3 class="h5">Phone</h3>
<p>+33 1 99 00 00 00</p>
</div>
<div class="col-md-4">
<h3 class="h5">E-mail</h3>
<p>contact@example.com</p>
</div>
</div>', '[]', 1),
(16, 8, 'map', 'Map', '', '', '', '[{"latitude": 48.8534, "longitude": 2.3488, "description": "Your address"}]', 1),
(17, 9, 'content', 'Legal notice', '', '', '<h2 class="h4">Legal notice</h2>
<p>To be completed before going live: website owner, publication director, hosting provider and processing of personal data.</p>', '[]', 1);

INSERT INTO contents (id, section_id, type, title, author, themes, image, html, position, created_at) VALUES
(18, 10, 'blog', 'Our new website is online', 'The team', 'Website news', '/filesbank/demo-gallery-1.jpg', '<p>This demonstration article shows how to announce something new. Replace it with your first news item.</p>
<p>Visitors can react below the article. Each comment waits for your approval before appearing here.</p>', 1, now() - interval '3 days');

INSERT INTO contents (id, section_id, type, title, html, position) VALUES
(19, 11, 'content', 'Welcome message', '<p class="lead">Welcome to your client portal.</p>
<p>Only clients whose account has been approved can read this page.</p>
<h2>What will you find here?</h2>
<ul>
<li>information reserved for our clients;</li>
<li>your contact details, to keep up to date under “My details”.</li>
</ul>
<p>Replace this demonstration text from the back office.</p>', 1);

-- Comments of article 18: three published, one to moderate in the administration.
INSERT INTO comments (page_id, content_id, name, company, email, body, status, created_at) VALUES
(2, 18, 'Camille Example', '', 'camille@example.com', 'Congratulations on the new website, it is very easy to find your way around!', 'visible', now() - interval '2 days'),
(2, 18, 'Dominique Example', 'Example Ltd', 'dominique@example.com', 'The pictures make me want to know more. Will there be other articles?', 'visible', now() - interval '1 day'),
(2, 18, 'The team', '', 'contact@example.com', 'Thank you! Yes, a new article will be published every month.', 'visible', now() - interval '20 hours'),
(2, 18, 'Alex Example', '', 'alex@example.com', 'This comment is waiting for approval: publish it or hide it from the back office.', 'pending', now() - interval '1 hour');

-- Image library: the files are in database/filesbank.
INSERT INTO files (name, ext, size, label, thumbnail) VALUES
('demo-carousel-1.jpg', 'jpg', 11066, 'Carousel 1', 'thumb-demo-carousel-1.webp'),
('demo-carousel-2.jpg', 'jpg', 27175, 'Carousel 2', 'thumb-demo-carousel-2.webp'),
('demo-carousel-3.jpg', 'jpg', 12219, 'Carousel 3', 'thumb-demo-carousel-3.webp'),
('demo-gallery-1.jpg', 'jpg', 6410, 'Gallery 1', 'thumb-demo-gallery-1.webp'),
('demo-gallery-2.jpg', 'jpg', 7611, 'Gallery 2', 'thumb-demo-gallery-2.webp'),
('demo-gallery-3.jpg', 'jpg', 6774, 'Gallery 3', 'thumb-demo-gallery-3.webp'),
('demo-gallery-4.jpg', 'jpg', 6459, 'Gallery 4', 'thumb-demo-gallery-4.webp'),
('demo-gallery-5.jpg', 'jpg', 15169, 'Gallery 5', 'thumb-demo-gallery-5.webp'),
('demo-gallery-6.jpg', 'jpg', 9360, 'Gallery 6', 'thumb-demo-gallery-6.webp');

-- Templates offered in the editor.
INSERT INTO html_templates (label, html) VALUES
('Carousel text', '<h2>Title</h2>
<p class="lead">Short text</p>'),
('Three columns', '<div class="row">
<div class="col-md-4">
<h3 class="h5">Title 1</h3>
<p>Text</p>
</div>
<div class="col-md-4">
<h3 class="h5">Title 2</h3>
<p>Text</p>
</div>
<div class="col-md-4">
<h3 class="h5">Title 3</h3>
<p>Text</p>
</div>
</div>');

-- The identifiers are fixed above: the counters resume after the largest one.
SELECT setval(pg_get_serial_sequence('spaces', 'id'), (SELECT max(id) FROM spaces));
SELECT setval(pg_get_serial_sequence('pages', 'id'), (SELECT max(id) FROM pages));
SELECT setval(pg_get_serial_sequence('sections', 'id'), (SELECT max(id) FROM sections));
SELECT setval(pg_get_serial_sequence('contents', 'id'), (SELECT max(id) FROM contents));

-- Puts the pages online.
SELECT publish_pages(ARRAY[1, 2, 3], '');
