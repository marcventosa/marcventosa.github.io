# SEO i indexació — estat i pendents

Implementat el **27/12/2026** per ordre expressa de l'autor. Objectiu: que
Google indexi **només la landing** (`https://marcventosa.github.io/`) sota el
nom «Marc Ventosa San Martino», «marc ventosa arquitectura» i «marc ventosa
enginyeria», amb continguts i imatges dels projectes públics. Cap pàgina
individual, cap PDF, cap projecte `hidden`.

---

## Decisions preses

- **Domini**: `marcventosa.github.io` (sense `CNAME`).
- **Una sola URL indexable**: `/` (SPA). Els projectes són seccions de la
  mateixa pàgina. `sitemap.xml` només té una `<url>`.
- **Idioma**: català preferent + anglès. `index.html` amb `lang="ca"` i
  `hreflang="x-default"` cap a l'arrel; `og:locale` ca_ES + alternate en_US.
- **Títol**: la pestanya del navegador (`<title>`) diu sempre `ventosa san martino` en minúscules; el títol llarg (`SEO_TITLE`) és només per a `og:title`/`twitter:title`/JSON-LD. Vegeu la regla fixa a `AGENTS.md`.
- **Contingut estàtic**: resum semàntic de projectes, perfil, formació i
  registres dins `index.html` amb classe `.sr-only` (accessible a lectors de
  pantalla i crawlers, sense canviar el disseny). Es genera sol.
- **Projectes ocults**: viuen a `_local/hidden-projects.json` (gitignored) i
  les seves imatges queden fora de git (`/images/<id>/` gestionat a
  `.gitignore`), del manifest, del sitemap i de l'HTML. Si un projecte es marca
  `hidden: true` a `projects.json`, `syncProjectStore()` el mou sol a `_local/`
  i el treu de les còpies públiques.
- **PDFs**: `pdfs/` i `*.pdf` gitignored; mai a GitHub. `robots.txt` també els
  bloqueja. Cap referència a PDFs a `projects.json`/`misc.json`.
- **Favicon**: `favicon.ico` a l'arrel (i còpia a `public/`), PNG 32×32,
  48×48, 192×192 i 180×180 (apple-touch) a `images/`, i SVG a
  `images/favicon_Mesa de trabajo 1.svg`. Els enllaços del `<head>` són
  relatius, els genera `npm run seo` (bloc SEO) i es mantenen entre
  regeneracions, de manera que Google els pot rastrejar també en un
  subdirectori de GitHub Pages.
- **Admin i `dist/`**: porten `<meta name="robots" content="noindex, nofollow">`
  i són bloquejats a `robots.txt` (no s'indexen com a pàgines).

---

## Què fa el sistema

### `npm run seo` (`scripts/seo.mjs`)

1. Sincronitza projectes públics/ocults amb `scripts/project-store.mjs`:
   - `projects.json` + `public/projects.json`: només projectes visibles.
   - `_local/hidden-projects.json`: projectes `hidden` (local, no es publica).
   - Actualitza el bloc gestionat de `.gitignore` amb `/images/<id>/`.
   - Desindexa de git (`git rm --cached`) imatges de projectes ocults que
     haguessin quedat trackejades; els fitxers locals es conserven.
2. Genera a `index.html` (entre marcadors `SEO:START/END` i
   `SEO-CONTENT:START/END`, **no editar a mà**):
   - `<title>`, `meta description`, `robots`, `canonical`, `hreflang`
     (`x-default`), Open Graph, Twitter Card i `og:image` (`images/og-image.jpg`,
     1200×630).
   - Favicon: `favicon.ico` (16/32/48) a l'arrel (i còpia a `public/`), PNG
     32×32, 48×48, 180×180 (apple-touch) i 192×192, i SVG
     (`images/favicon_Mesa de trabajo 1.svg`). Els enllaços són **relatius**
     (funcionen també si el lloc viu en un subdirectori de GitHub Pages),
     es regeneren dins del bloc SEO (no es perden amb `npm run seo`) i els
     fitxers han d'existir perquè Google els pugui rastrejar; si en falta cap,
     el script avisa per consola. `robots.txt` els permet (`Allow: /`).
   - JSON-LD: `Person` (nom, `alternateName`, `jobTitle`, `alumniOf`,
     `knowsAbout`, `sameAs`), `WebSite`, `ProfilePage` i `ItemList` de projectes.
   - Resum HTML estàtic `.sr-only` amb bio, formació, projectes (primer
     paràgraf de `text.txt`), trajectòria, registres i captions de `misc`.
3. Genera `robots.txt`, `sitemap.xml` i `image-sitemap.xml` **a l'arrel i a
   `public/`** (idèntics):
   - `sitemap.xml`: només una URL (`/`), sense imatges (fitxer mínim i estable
     per a Search Console).
   - `image-sitemap.xml`: la mateixa URL (`/`) amb extensió d'imatges
     (`image:image`) per a totes les imatges públiques (projectes no ocults +
     `misc` + dibuix de perfil), amb títol i caption. Utilitza la variant WebP
     més gran del manifest; mai imatges de projectes ocults ni PDFs.
   - `robots.txt`: `Allow: /`; bloqueja `/admin/`, `/dist/`, `/public/`,
     `/pdfs/`, `/*.pdf$`, `/_local/`, `/.translate-cache.json` i
     `/images/<hidden-id>/`. Inclou els dos `Sitemap:`.
4. Valida que no hi hagi referències a PDFs ni imatges ocultes al manifest.

### Admin (`npm run admin`)

- Botó **Refresh SEO** (`#btn-seo` → `POST /admin-api/seo`) per regenerar
  sitemap/metadades/contingut amb les dades actuals.
- Es regenera sol després de desar projectes/text, optimitzar imatges, traduir
  i esborrar imatges.
- Els projectes `hidden` surten a la llista de l'admin amb `· hidden` i es
  desen a `_local/hidden-projects.json`, no al JSON públic.

### Imatge social

- `npm run og:image` (`scripts/generate-og-image.mjs`) regenera
  `images/og-image.jpg` (1200×630) a partir del slitscan.

---

## Fitxers clau

- `scripts/seo.mjs`, `scripts/project-store.mjs`,
  `scripts/generate-og-image.mjs`
- `index.html` (blocs generats), `robots.txt`, `sitemap.xml`,
  `image-sitemap.xml` (+ còpies a `public/`)
- `_local/hidden-projects.json` (local, ignorat)
- `.gitignore` (bloc `hidden-projects` gestionat)
- `admin/admin.html`, `admin/admin.js`, `scripts/admin-plugin.mjs` (botó SEO i
  separació públic/ocult)
- `scripts/optimize-images.mjs` (salta carpetes de projectes ocults)
- `css/base.css` (`.sr-only`)

---

## Com actualitzar contingut

```bash
npm run seo               # metadades, JSON-LD, resum estàtic, robots, sitemap
npm run optimize:images   # variants WebP + manifest (després d'afegir imatges)
npm run og:image          # regenerar targeta social si cal
npm run translate         # textos EN (després es pot refrescar SEO des de l'admin)
```

Des de l'admin n'hi ha prou amb **Save** o **Refresh SEO**. Si es marca un
projecte com a `hidden`, els seus textos/imatges es mouen a `_local/` i
desapareixen de tot el que es publica; si l'admin llista imatges trackejades
d'un projecte acabat d'ocultar, el següent `npm run seo` les desindexa de git
(l'avís surt a la consola).

---

## Verificació i llançament (manual, fora del repo)

1. Desplegar `main` (GitHub Pages) i comprovar en producció:
   - `https://marcventosa.github.io/robots.txt`
   - `https://marcventosa.github.io/sitemap.xml`
   - `https://marcventosa.github.io/image-sitemap.xml`
   - Que `https://marcventosa.github.io/admin/admin.html` i `/dist/` no surtin
     indexats.
2. **Google Search Console** (compte de Google de l'autor):
   - Verificar la propietat de `https://marcventosa.github.io/` amb meta tag o
     fitxer HTML a l'arrel (cal token de Google; afegir-lo al `<head>`).
   - Enviar `sitemap.xml` i `image-sitemap.xml` i inspeccionar `/` per demanar
     indexació.
   - Comprovar «Pàgines» i «Imatges» al cap d'uns dies.
3. Validar JSON-LD amb Rich Results Test i la targeta social amb LinkedIn Post
   Inspector / Facebook Sharing Debugger.
4. Si algun PDF o imatge oculta hagués quedat en un commit antic de GitHub,
   caldria reescriure historial (fora d'abast; no s'ha fet).

---

## Temps d'indexació (orientatiu)

- Un cop desplegat i amb el sitemap enviat a Search Console: normalment
  **dies a 1–2 setmanes** per veure la landing indexada; pot trigar més en un
  domini `github.io` jove o amb poca autoritat.
- Per posicionar sota «marc ventosa arquitectura» / «marc ventosa enginyeria»
  caldrà **diverses setmanes o mesos** i enllaços/enllaços externs (LinkedIn,
  UPCommons, GitHub, currículum) apuntant a la web; no és immediat.
- Les imatges poden trigar una mica més que la pàgina (Google Images va per
  separat). Es pot accelerar amb Search Console → Inspecció d'URL i sol·licitar
  indexació, i comprovant que les imatges del sitemap retornen 200.
