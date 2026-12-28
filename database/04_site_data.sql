-- 4. Demo data, to be customised in the administration: a home page, a news page
-- with its comments, and a private space with its welcome page.
-- Accounts are not created here: see "npm run admin:create".
SET client_encoding TO 'UTF8';

INSERT INTO pages (id, title, slug, position, template, contact_form) VALUES
(1, 'Accueil', 'index', 1, 'index', true);

INSERT INTO pages (id, title, slug, position, template, comment_form) VALUES
(2, 'Actualités', 'actualites', 2, 'blog', true);

-- Private space of the extranet. Its token, which appears in the login link, is drawn at random: it is different on every site.
INSERT INTO spaces (id, name, token) VALUES
(1, 'Espace clients', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

INSERT INTO pages (id, title, slug, position, scope, space_id) VALUES
(3, 'Bienvenue', 'bienvenue', 1, 'private', 1);

INSERT INTO page_seo (page_id, title, description) VALUES
(1, 'Site de démonstration – titre à personnaliser', 'Description de démonstration : résumez ici votre activité en une ou deux phrases, elle apparaît dans les résultats de recherche.'),
(2, 'Actualités – titre à personnaliser', 'Description de démonstration : annoncez ici le sujet de vos articles en une ou deux phrases.');

-- The position of each section determines its role in the "index" template (see README).
INSERT INTO sections (id, page_id, title, position) VALUES
(2, 1, 'Menu', 2),
(3, 1, 'Carrousel', 3),
(4, 1, 'Présentation', 4),
(5, 1, 'Galerie', 5),
(6, 1, 'Encart', 6),
(7, 1, 'Contact', 7),
(8, 1, 'Carte', 8),
(9, 1, 'Mentions légales', 9),
(10, 2, '', 1),
(11, 3, '', 1);

-- In the carousel and the gallery, the picture comes from the "image" field. In the gallery, the subtitle is the filter category.
INSERT INTO contents (id, section_id, type, title, subtitle, image, html, gps, position) VALUES
(2, 2, 'content', 'Menu principal', '', '', '<ul>
<li><a href="#accueil">Accueil</a></li>
<li><a href="#presentation">À propos</a></li>
<li><a href="#galerie">Galerie</a></li>
<li><a href="#services">Services</a></li>
<li><a href="/actualites">Actualités</a></li>
<li><a href="#contact">Contact</a></li>
</ul>', '[]', 1),
(3, 3, 'gallery', 'Image 1', '', '/filesbank/demo-carrousel-1.jpg', '<h1>Bienvenue sur votre site</h1>
<p class="lead">Ce contenu de démonstration est à remplacer depuis l’administration.</p>', '[]', 1),
(4, 3, 'gallery', 'Image 2', '', '/filesbank/demo-carrousel-2.jpg', '<h2>Présentez votre activité</h2>
<p class="lead">Une phrase courte suffit pour chaque image.</p>', '[]', 2),
(5, 3, 'gallery', 'Image 3', '', '/filesbank/demo-carrousel-3.jpg', '<h2>Donnez envie d’en savoir plus</h2>
<p class="lead">Ajoutez, masquez ou réordonnez les images à votre guise.</p>', '[]', 3),
(6, 4, 'content', 'Présentation', '', '', '<div class="text-center">
<h2>Qui sommes-nous ?</h2>
<p class="lead">Décrivez ici votre organisation en quelques lignes : ce que vous faites, pour qui, et ce qui vous distingue.</p>
<p>Un texte clair et précis aide les visiteurs comme les moteurs de recherche à comprendre votre site.</p>
</div>', '[]', 1),
(7, 5, 'content', 'Titre de la galerie', '', '', '<h2>Galerie d’images</h2>', '[]', 1),
(8, 5, 'gallery', 'Image d’exemple 1', 'Catégorie A', '/filesbank/demo-galerie-1.jpg', '', '[]', 2),
(9, 5, 'gallery', 'Image d’exemple 2', 'Catégorie B', '/filesbank/demo-galerie-2.jpg', '', '[]', 3),
(10, 5, 'gallery', 'Image d’exemple 3', 'Catégorie A', '/filesbank/demo-galerie-3.jpg', '', '[]', 4),
(11, 5, 'gallery', 'Image d’exemple 4', 'Catégorie B', '/filesbank/demo-galerie-4.jpg', '', '[]', 5),
(12, 5, 'gallery', 'Image d’exemple 5', 'Catégorie A', '/filesbank/demo-galerie-5.jpg', '', '[]', 6),
(13, 5, 'gallery', 'Image d’exemple 6', 'Catégorie B', '/filesbank/demo-galerie-6.jpg', '', '[]', 7),
(14, 6, 'content', 'Services', '', '', '<h2>Un projet, une question ?</h2>
<p class="lead">Mettez en avant une offre, un service ou une actualité.</p>
<p><a class="btn btn-dark" href="#contact">Nous contacter</a></p>', '[]', 1),
(15, 7, 'content', 'Coordonnées', '', '', '<h2>Contact</h2>
<div class="row">
<div class="col-md-4">
<h3 class="h5">Adresse</h3>
<p>1 rue de l’Exemple<br />75000 Paris</p>
</div>
<div class="col-md-4">
<h3 class="h5">Téléphone</h3>
<p>01 99 00 00 00</p>
</div>
<div class="col-md-4">
<h3 class="h5">E-mail</h3>
<p>contact@example.com</p>
</div>
</div>', '[]', 1),
(16, 8, 'map', 'Carte', '', '', '', '[{"latitude": 48.8534, "longitude": 2.3488, "description": "Votre adresse"}]', 1),
(17, 9, 'content', 'Mentions légales', '', '', '<h2 class="h4">Mentions légales</h2>
<p>À compléter avant la mise en ligne : éditeur du site, responsable de la publication, hébergeur et traitement des données personnelles.</p>', '[]', 1);

INSERT INTO contents (id, section_id, type, title, author, themes, image, html, position, created_at) VALUES
(18, 10, 'blog', 'Notre nouveau site est en ligne', 'L’équipe', 'Vie du site', '/filesbank/demo-galerie-1.jpg', '<p>Cet article de démonstration montre comment annoncer une nouveauté. Remplacez-le par votre première actualité.</p>
<p>Les visiteurs peuvent réagir sous l’article. Chaque commentaire attend votre validation avant d’apparaître ici.</p>', 1, now() - interval '3 days');

INSERT INTO contents (id, section_id, type, title, html, position) VALUES
(19, 11, 'content', 'Message de bienvenue', '<p class="lead">Bienvenue dans votre espace privé.</p>
<p>Seuls les clients dont le compte a été validé peuvent lire cette page.</p>
<h2>Que trouver ici ?</h2>
<ul>
<li>des informations réservées à nos clients ;</li>
<li>vos coordonnées, à tenir à jour dans « Mes informations ».</li>
</ul>
<p>Ce texte de démonstration est à remplacer depuis l’administration.</p>', 1);

-- Comments of article 18: three published, one to moderate in the administration.
INSERT INTO comments (page_id, content_id, name, company, email, body, status, created_at) VALUES
(2, 18, 'Camille Exemple', '', 'camille@example.com', 'Bravo pour ce nouveau site, la navigation est très claire !', 'visible', now() - interval '2 days'),
(2, 18, 'Dominique Exemple', 'Société Exemple', 'dominique@example.com', 'Les photos donnent envie d’en savoir plus. Prévoyez-vous d’autres articles ?', 'visible', now() - interval '1 day'),
(2, 18, 'L’équipe', '', 'contact@example.com', 'Merci à vous ! Oui, un nouvel article paraîtra chaque mois.', 'visible', now() - interval '20 hours'),
(2, 18, 'Alex Exemple', '', 'alex@example.com', 'Ce commentaire attend votre validation : publiez-le ou masquez-le depuis l’administration.', 'pending', now() - interval '1 hour');

-- Image library: the files are in database/filesbank.
INSERT INTO files (name, ext, size, label, thumbnail) VALUES
('demo-carrousel-1.jpg', 'jpg', 11066, 'Carrousel 1', 'thumb-demo-carrousel-1.webp'),
('demo-carrousel-2.jpg', 'jpg', 27175, 'Carrousel 2', 'thumb-demo-carrousel-2.webp'),
('demo-carrousel-3.jpg', 'jpg', 12219, 'Carrousel 3', 'thumb-demo-carrousel-3.webp'),
('demo-galerie-1.jpg', 'jpg', 6410, 'Galerie 1', 'thumb-demo-galerie-1.webp'),
('demo-galerie-2.jpg', 'jpg', 7611, 'Galerie 2', 'thumb-demo-galerie-2.webp'),
('demo-galerie-3.jpg', 'jpg', 6774, 'Galerie 3', 'thumb-demo-galerie-3.webp'),
('demo-galerie-4.jpg', 'jpg', 6459, 'Galerie 4', 'thumb-demo-galerie-4.webp'),
('demo-galerie-5.jpg', 'jpg', 15169, 'Galerie 5', 'thumb-demo-galerie-5.webp'),
('demo-galerie-6.jpg', 'jpg', 9360, 'Galerie 6', 'thumb-demo-galerie-6.webp');

-- Templates offered in the editor.
INSERT INTO html_templates (label, html) VALUES
('Texte de carrousel', '<h2>Titre</h2>
<p class="lead">Texte court</p>'),
('Trois colonnes', '<div class="row">
<div class="col-md-4">
<h3 class="h5">Titre 1</h3>
<p>Texte</p>
</div>
<div class="col-md-4">
<h3 class="h5">Titre 2</h3>
<p>Texte</p>
</div>
<div class="col-md-4">
<h3 class="h5">Titre 3</h3>
<p>Texte</p>
</div>
</div>');

-- The identifiers are fixed above: the counters resume after the largest one.
SELECT setval(pg_get_serial_sequence('spaces', 'id'), (SELECT max(id) FROM spaces));
SELECT setval(pg_get_serial_sequence('pages', 'id'), (SELECT max(id) FROM pages));
SELECT setval(pg_get_serial_sequence('sections', 'id'), (SELECT max(id) FROM sections));
SELECT setval(pg_get_serial_sequence('contents', 'id'), (SELECT max(id) FROM contents));

-- Puts the pages online.
SELECT publish_pages(ARRAY[1, 2, 3], '');
