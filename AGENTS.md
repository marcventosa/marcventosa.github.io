# AGENTS.md — guia del projecte

Portfoli personal de **Marc Ventosa San Martino** (arquitectura i enginyeria).
Web estàtica, bilingüe CA/EN, sense framework: HTML + CSS + JS vanilla amb Vite
només com a servidor de desenvolupament i eina de build. Aquest document és per
al següent agent: descriu com està muntat el lloc, on viu cada cosa i quines
pedres hi ha al camí.

> SEO/indexació: implementat el 27/12/2026 per ordre expressa de l'autor
> (vegeu `NEXT-STEPS.md`). Només s'indexa la landing; PDFs i projectes `hidden`
> queden fora de GitHub/GitHub Pages i de l'indexació.
>
> Mòbil / iOS Safari: hi ha la skill global `web-design`
> (`~/.config/opencode/skills/web-design/SKILL.md`) amb totes les regles après
> (viewport full-screen, overlay 100dvh, any+idioma fixed, projectes d'una
> pantalla, textos sense scroll intern, slitscan, refresh). Llegir-la abans de
> tocar `css/mobile.css`, `js/mobile-router.js`, `js/project-loader.js` o
> `js/cargo-slitscan-enhanced.js`.

> **Regla fixa — títol del lloc (`<title>`)**: la pestanya del navegador ha
> de dir sempre exactament **`ventosa san martino`**, tot en minúscules.
> No el substitueixis pel títol llarg de SEO. A `scripts/seo.mjs`,
> `TITLE = 'ventosa san martino'` alimenta només el `<title>`;
> `SEO_TITLE` (llarg, amb majúscules) és només per a `og:title`,
> `twitter:title` i els `name` de JSON-LD (`WebSite`/`ProfilePage`).
> Després de qualsevol `npm run seo`, comprova que `index.html` conté
> `<title>ventosa san martino</title>`.

> **Flux de treball — commit i sync**: després de qualsevol canvi rellevant,
> fer sempre `commit` (format `<type>: <descripció>`) i `git push origin main`
> per mantenir el repo sincronitzat amb GitHub Pages. Si el canvi afecta dades
> generades, abans executar el sync corresponent (`npm run seo`,
> `npm run translate`, `npm run optimize:images`) perquè arrel i `public/`
> quedin iguals. No deixar canvis rellevants sense cometre ni sense pujar.

> Les regles globals (`C:\Users\marcv\AGENTS.md`: seguretat, estil, testing,
> ús dels MCP, etc.) **segueixen aplicant**. Aquest fitxer només afegeix el
> context específic d'aquest projecte; no les substitueix.

---

## 1. Mapa ràpid

```
index.html                  Punt d'entrada únic (landing + perfil + contenidors buits)
css/                        Estils (vegeu §8)
js/                         Lògica del lloc (vanilla ES modules)
admin/                      Editor local (només dev, via plugin de Vite)
scripts/                    translate / optimize-images / admin-plugin / migrate / seo / project-store
images/<projecte>/          Originals + variants WebP + text.txt/text.en.txt
fonts/                      Monument Grotesk, BDO Grotesk, Ronzino
public/                     Còpia dels JSON/TXT d'execució (Vite la serveix primer!)
dist/                       Build antic versionat; NO és la font de producció
robots.txt / sitemap*.xml   Indexació (arrel = producció; còpia a public/ per dev; generats per `npm run seo`)
_local/                     Dades locals gitignored (hidden-projects.json, etc.)
projects.json               Definició de projectes públics i galeries (només no ocults)
misc.json                   Col·lagen d'imatges lliures ("misc")
profile.json / .en.json     Trajectòria + registres del perfil
profile.txt / .en.txt       Bio del perfil
education.txt / .en.txt     Formació
strings.json / .en.json     Microtextos de la UI (data-i18n)
glossary.json               Termes CA→EN forçats + noms protegits
images-manifest.json        Metadades + variants WebP (generat)
.translate-cache.json       Memòria cau de traducció (versionada al repo)
```

---

## 2. Desplegament: què és producció i què no

- **Producció = branca `main`, arrel del repo, via GitHub Pages**
  (`https://marcventosa.github.io`). El que hi ha a l'arrel és el que es veu.
  No hi ha GitHub Actions ni cap build al desplegament.
- `npm run dev` arrenca Vite (port 5173) per desenvolupar.
- `npm run build` genera `dist/`. `dist/` està versionat però és **antic** i no
  s'usa per publicar; no l'editis a mà. Si mai es publica des de `dist/`,
  caldria regenerar-lo i tornar-lo a cometre.
- **Atenció amb `public/`**: Vite serveix `public/` **abans** que l'arrel del
  repo. Per tant, en dev el navegador llegeix `public/strings.en.json`, però en
  producció llegeix `strings.en.json` de l'arrel. Els dos s'han de mantenir
  idèntics per als JSON/TXT d'execució. Aquesta duplicació ja ha provocat
  divergències (vegeu §7 i §10). L'admin i `translate.mjs` ja escriuen les dues
  còpies; si edites a mà, fes-ho també.

Fitxers duplicats a mantenir iguals:
`projects.json`, `misc.json`, `profile.json`, `profile.en.json`,
`profile.txt`, `profile.en.txt`, `education.txt`, `education.en.txt`,
`strings.json`, `strings.en.json`, `robots.txt`, `sitemap.xml`,
`image-sitemap.xml` (i `glossary.json`, tot i que public/ és només una còpia
antiga equivalent). `npm run seo` els manté sincronitzats.

---

## 3. Flux de càrrega de la pàgina

`index.html`:

1. Carrega els CSS en ordre i `js/main.js` (module).
2. Script inline: afegeix `overlay-mode` a `<html>`/`<body>` si l'amplada > 768.
3. Script inline: inicialitza el **slitscan** (`js/cargo-slitscan-enhanced.js`)
   amb `images/peces2-bp3.png` i exposa `window.slitScan`.
   (`CargoBackdrop` s'importa però no s'utilitza.)
4. Contenidors: `#home` (landing), `.main-content` (projectes), `#misc-section`,
   `#profile`. Els projectes es creen i s'afegeixen dinàmicament.
5. Carrega `navigation.js`, `project-loader.js`, `misc-loader.js`,
   `mobile-router.js`, `overlay-router.js` (tots mòduls).

`js/main.js`: **les primeres ~390 línies són codi llegat comentat**. El codi
actiu comença a `////// PERFIL` i fa: bio, formació, trajectòria/registres,
alineació de la columna esquerra del perfil i acordions. No editis el bloc
comentat pensant que s'executa.

`js/navigation.js`: scroll suau + scrollspy llegat. Els enllaços reals usen
`data-section` (no `href="#..."`), i els routers Capture/Bubble decideixen què
passa. El handler final de `navigation.js` és un fallback; no hi confiïs com a
router principal.

`js/gallery.js` **no s'importa enlloc**: és codi llegat. La galeria real viu a
`project-loader.js`.

---

## 4. Routers (dues experiències segons amplada)

Punt de tall: **768 px** (`window.innerWidth > 768` = escriptori).

### Escriptori — `js/overlay-router.js`

- `OVERLAY_MODE = true`. El body rep `overlay-mode` + `has-overlay`.
- El slitscan fa de fons; en obrir una secció es desactiva (`setVisibility`).
- Els clics a `.nav-link[data-section]` s'intercepten en **capture phase**:
  - `home` o la secció ja oberta → `closeSection()`.
  - altra secció → `openSection(id)`.
- Seccions: `profile`, `misc-section`, i els ids de `projects.json`.
- En canviar d'idioma tanca l'overlay i fa `reloadAllProjects()`.

### Mòbil — `js/mobile-router.js`

- `buildLandingNav()` crea `#landing-nav` dins `#slitscan-overlay` amb el nom
  (perfil) i els enllaços de projectes/misc.
- `showOnly(id)` amaga tots els `.project-section`, `#misc-section` i `#profile`
  i mostra'n un (`mobile-active-project` / `mobile-hidden-project`).
- El perfil s'obre com a overlay amb `mobile-profile-open` + `profile-fade-in`;
  tornar a tocar el nom el tanca.
- IntersectionObserver retorna a la landing quan `#home` torna a estar sencer.
- En canviar d'idioma elimina les seccions de projecte perquè es reconstruiran.
- **Comportament final (27/12/2026)**: landing full-screen (`--mobile-vh` estable
  calculat amb `screen` a iOS); `#slitscan-overlay` sempre a `100dvh`; any
  `#data-principal` i `.lang-toggle` en `position: fixed` junts a baix-esquerra
  (amagats amb `body.mobile-project-view`); cada projecte fa exactament `100dvh`
  (sense scroll avall ni clamp JS); el mode landing s'activa només a
  `scrollY <= 6` (sense snap); en mode landing el projecte actiu queda
  `visibility: hidden`; el refresc restaura el landing net
  (`history.scrollRestoration = 'manual'` + `resetPageScroll()`); textos de
  projecte complets dins el viewport sense scroll intern. Detalls a la skill
  `web-design`.

---

## 5. Projectes (`projects.json` + `js/project-loader.js`)

### Model de `projects.json`

Array d'objectes:

```jsonc
{
  "id": "gravetats",              // id del DOM (case-sensitive!)
  "label": "GRAVETATS",           // text del nav; si falta, id.toUpperCase()
  "hidden": true,                 // opcional: no surt al nav ni es carrega
  "mobileLayout": {
    "textPosition": "below",      // below | over? (es tradueix a classes CSS)
    "imageAspect": "landscape",   // landscape | portrait
    "columnCount": 1              // es desa a data-column-count; avui no s'usa al CSS
  },
  "layout": { /* layout per defecte de tot el projecte */ },
  "gallery": [
    {
      "src": "images/gravetats/foto.png",   // o [ "a.png", "b.png" ] = dual
      "alt": "...",
      "imageHeight": 80,             // vh; pot ser [hA, hB] en duals
      "bw": true,                    // grayscale
      "contrast": 118,               // percentatge CSS contrast()
      "threshold": 40,               // tall dur B/N (0-100)
      "negative": true,              // inversió + escena negra (desktop)
      "negativeColor": true,         // conserva color (invert + hue-rotate)
      "negativeBrightness": 148,     // percentatge de brillantor després d'invertir
      "negativeMargin": 4,           // vw d'aire negre a l'esquerra de la imatge
      "text": "text1",               // fragment de text.txt
      "textSide": "right",           // right | left | center
      "layout": { "cover": "portrait", "align": "left", "textSide": "right" },
      "caption": "Peu de foto en català",   // opcional: línia petita sota la imatge
      "captionEn": "Caption in English"     // opcional; si falta, s'usa el CA
    }
  ]
}
```

`caption`/`captionEn` són independents de `text`: no creen columna lateral,
sinó un `<figure>`/`<figcaption>` sota la imatge. En entrades duals hi ha un
sol peu per al parell (no per imatge). No passen pel traductor automàtic:
l'EN s'escriu a mà des de l'admin (o es deixa buit per fer fallback al CA).

Nota: hi ha un projecte `ZIG-ZAM` amb `gallery: []` (placeholder) i un
`abans-del-cim` amb `hidden: true`. Un projecte amb galeria buida pinta una
secció buida; no és un error.

### Comportament del loader

- `loadProject(id)` crea la secció si no existeix (idempotent) i reinicia la
  galeria si ja existia. `loadAllProjects()` s'executa a l'escriptori.
- Navegació: clic a la meitat esquerra = anterior, meitat dreta = següent
  (amb wrap-around). A mòbil: swipe > 50 px; **primer gest endavant revela el
  text lateral** (`mobile-text-revealed`) i el següent canvia d'imatge.
- Text lateral: `gallery-side-copy`, amplada `min(24vw, 300px)`; més de 4
  paràgrafs o > 2000 caràcters → dues columnes.
- Imatges: lazy per `data-src`/`data-srcset`; s'activen en entrar a la slide;
  es precarreguen la següent i l'anterior. Les imatges de negatiu demanen la
  variant més gran (`140vw`).
- Descarregar imatge: clic dret desa amb nom `projecte-N` (dual: `-a`/`-b`),
  no amb el nom real del fitxer.
- Slides negatives (desktop): el loader clona la imatge, li aplica el filtre
  complet i la creua amb l'original segons el costat del punter. `css/negative.css`
  mesura la franja negra a partir de la imatge i pinta el fons. Si toques aquest
  comportament, revisa `attachGalleryNavigation`, `measureNegativeBackground` i
  `syncNegativeState`.

### Format de `images/<id>/text.txt`

Els blocs se separen amb `//` i es numeren `text1`, `text2`, … en ordre.

```
*Títol del projecte*
Taller / nom propi (no es tradueix)
Línies de propòsit (sí es tradueixen)
/
Cos del text. Pot tenir $paraules en cursiva$ i diversos paràgrafs.

//

*Segon títol*
...
```

- `*...*` = títol (no es tradueix).
- Primera línia del subtítol = nom del taller (no es tradueix).
- La resta del subtítol i el cos = es tradueixen.
- `$...$` = `<em>`.
- Si falta `text.en.txt`, es fa servir `text.txt` (fallback silenciós).
- `parseTextBlock()` viu a `project-loader.js` i ha de coincidir amb
  `parseBlock()` de `scripts/admin-plugin.mjs` i amb `translate.mjs`.

---

## 6. Secció misc (`misc.json` + `js/misc-loader.js`)

`misc.json` és un array de grups:

```json
{
  "project": "fab-catenari",
  "caption": "Text en català (NO es tradueix)",
  "images": [
    { "src": "images/misc/01-fab-catenari_01_fab-catenari.jpeg" },
    { "src": "images/misc/01-fab-catenari_02_right-stand.jpg", "bw": true },
    { "src": "images/misc/01-fab-catenari_03_x.png", "contrast": 120 }
  ]
}
```

- **Ordre jeràrquic**: l'ordre de l'array de grups és l'ordre dels grups; l'ordre
  d'`images[]` és l'ordre de rotació dins del grup (la primera imatge Fixa la
  mida inicial de la targeta). Es pot editar des de l'admin, panell **Misc
  (:~})**: reordenar grups i imatges (↑/↓), editar `project`/`caption`, afegir o
  treure imatges de la llibreria, B/N, contrast, threshold i JSON cru.
- **Noms de fitxer ordenats** a `images/misc/`: el backend reanomena
  automàticament els originals i els seus variants `@...webp` amb el prefix
  `NN-grup_NN_nom-original.ext` (p. ex. `01-fab-catenari_02_right-stand.jpg`),
  i actualitza `misc.json`, `public/misc.json`, `images-manifest.json` i els
  crops. Així la carpeta ordenada alfabèticament coincideix amb la jerarquia.
- **Mida per grup (`scale`)**: opcional a cada grup de `misc.json` (0.5–1.6;
  per defecte 1, sense aleatorietat). L'admin ofereix presets **S 0.75 / M 1 /
  L 1.2 / XL 1.4** al camp *Size / prominence* per fer ressaltar uns grups
  sobre els altres. `misc-loader.js` l'aplica a `--card-scale` i, si cal, el
  redueix per encabir el collage.
- **Mòbil**: en obrir `:~}` es crida `reloadMiscImages()` (així apareixen els
  grups nous sense refrescar la pàgina); la secció té `touch-action: pan-y` per
  poder lliscar cap amunt fins a la landing i un botó flotant `↑`
  (`.mobile-misc-back`) que hi torna directament.
- Col·lagen flotant: posicions absolutes aleatòries, overlap màxim ~35 %,
  animació de flotació contínua, rotació d'imatges cada 2-4 s.
- Les llegendes (`caption`) són només en català; `misc-loader.js` no té i18n.
  Si es volen traduir, cal afegir un `misc.en.json` o camps per idioma.
- Els grups sense imatges s'ignoren al render (`misc-loader.js`).

---

## 7. Perfil i i18n

### Perfil

`index.html` conté l'esquelet estàtic (`#profile`) i `js/main.js` l'omple:

| Element | Font CA | Font EN |
|---|---|---|
| `#profile-intro` | `profile.txt` | `profile.en.txt` |
| `#profile-education` | `education.txt` | `education.en.txt` |
| `#trajectoria-list` | `profile.json` | `profile.en.json` |
| `#registres-list` | `profile.json` | `profile.en.json` |
| Capçaleres (`data-i18n`) | `strings.json` | `strings.en.json` |

- `profile.json`: `{ trajectoria: [{ position, year, learnings }], registres: [{ title, description, date, link }] }`.
- L'acordió (`details.profile-accordion`) és exclusiu: obrir-ne un tanca l'altre
  (lògica al final de `main.js`).
- `alignProfileLeftColumn()` col·loca la imatge i alinea "Parlem!" amb
  "Formació" només a escriptori; a mòbil mana el CSS. Es recalcula en
  `resize`, `languagechange`, `load` i quan la imatge acaba de carregar.

### Sistema d'idioma (`js/i18n.js`)

- Idioma per defecte: **català** (`ca`). Suportats: `ca`, `en`.
- Es desa a `localStorage.lang`; es reflecteix a `<html lang>` en arrencar.
- `data-i18n="clau"` → `applyStrings()` posa `textContent` des de
  `strings(.en).json` (per això el `\n` de `landing.title` funciona: el CSS de
  `#title-principal` té `white-space: pre-line`).
- `#lang-toggle` mostra l'idioma **actual** (`CAT` o `EN`) i alterna.
- En canviar: `applyStrings()` + esdeveniment `languagechange`; els listeners
  recarreguen perfil/educació/JSON i reconstrueixen projectes. `misc` no canvia.
- `loadStrings()` no fusiona claus: si existeix `strings.en.json`, l'usa sencer;
  si falta una clau, l'element es queda amb el text que ja tenia al DOM.
- `setLang()` només s'aplica després de carregar; l'HTML inicial ha de portar
  el text CA.

---

## 8. CSS i fonts

Ordre de càrrega a `index.html` (l'ordre importa):

1. `base.css` — variables (`--accent-color: yellow`), reset, colors.
2. `typography.css` — `@font-face` i escales tipogràfiques.
3. `layout.css` — header, perfil, galeria, columnes de text.
4. `components.css` — botons, acordions, etc.
5. `effects.css` — efectes i animacions.
6. `responsive.css` — ajustos per amplada.
7. `backdrop.css` — slitscan/backdrop.
8. `misc-section.css` — col·lagen misc.
9. `mobile.css` — shell mòbil (≤768 px), perfil overlay, landing nav.
10. `overlay.css` — mode overlay d'escriptori.
11. `negative.css` — escena negra de les slides `negative` (última a propòsit).

`scripts/seo.mjs` afegeix un hash de contingut a cada link local de CSS
(`css/foo.css?v=<sha1-8>`) perquè els canvis de CSS es vegin tot i la cau de
10 min de GitHub Pages. Després de tocar CSS, executar `npm run seo` abans de
cometre.

`header-styles.css` existeix però **no està enllaçat** (llegat).

Fonts: Monument Grotesk (principal), BDO Grotesk (variants), Ronzino (serif).
Els fitxers `fonts/` inclouen duplicats de Monument (`monument-*` i
`MonumentGrotesk-*`); el CSS en tria uns. No esborrar sense comprovar.

---

## 9. Imatges i rendiment

- `scripts/optimize-images.mjs` recorre `images/`, i per a cada PNG/JPG genera
  variants WebP `@480w`, `@800w`, `@1200w`, `@1800w` (només amplades ≤ original;
  qualitat 80) i reescriu `images-manifest.json`:
  `{ "images/x/y.png": { w, h, variants: [{ src, w }] } }`.
- Els loaders (`image-helper.js`) construeixen `srcset` des del manifest.
  `sizes`: galeria `70vw` (negatius `140vw`), misc `300px`/`50vw`.
- No es generen variants per a GIF, SVG, AVIF ni WebP d'origen.
- Els originals es conserven i són el `src` base; els variants són els que
  baixen de pes. En afegir imatges: executar `npm run optimize:images`
  (l'admin ho fa sol en pujar/esborrar).
- No editar `images-manifest.json` a mà.

---

## 10. Traducció automàtica (`scripts/translate.mjs`)

### Què fa

- Tradueix **CA → EN**: tots els `images/**/text.txt`, `strings.json` i
  `profile.txt`.
- Genera: `images/**/text.en.txt`, `strings.en.json` (arrel **i** `public/`),
  `profile.en.txt` (arrel **i** `public/`).
- Respecta: títols `*...*`, nom del taller (primera línia del subtítol),
  termes de `glossary.json` (forçats), noms protegits, URLs/emails i números.
  Els `$...$` es tradueixen per separat.
- Proveïdors en ordre: LibreTranslate (si respon a `LIBRE_URL`), DeepL (si hi ha
  `DEEPL_API_KEY`), MyMemory (gratuït, sense clau, chunks de 400 bytes).
- `.env` a l'arrel (gitignored). Vegeu `.env.example`:
  `DEEPL_API_KEY`, `LIBRE_URL`, `LIBRETRANSLATE_API_KEY`, `MYMEMORY_EMAIL`,
  `TRANSLATE_DELAY`, `TRANSLATE_RETRIES`.

### Memòria cau (`.translate-cache.json`)

- Claus:
  - blocs de projecte: `sha1("v4:" + bloc + ":" + glossaryHash)`
  - strings: `s:v2:<clau>` (+ `:src`, `:gl`)
  - perfil: `profile:v2` (+ `:src`, `:gl`)
- Es desa al repo. **Si edites a mà un `.en.*`, has d'actualitzar també la
  memòria cau** o la propera execució el sobreescriurà. Les traduccions manuals
  revisades es van deixar amb la seva entrada de caché perquè `npm run translate`
  sigui idempotent.
- Per forçar que un bloc es retradueixi: canvia el text CA, esborra la seva clau
  de caché, o canvia el glossary (afecta totes les claus `:gl`).

### Lliçó apresa (important)

L'octubre de 2026 una execució va fallar (MyMemory sense quota) i el codi va
tornar el **text original català** com si fos traducció; va quedar desat a la
caché i va sobreescriure `profile.en.txt` + `strings.en.json`. Resultat: la
versió EN del perfil sortia en català. Ja està corregit:

- `translateOne()` retorna `null` si tots els proveïdors fallen.
- `translateBlock()` / `translateWithItalics()` propaguen `null`.
- `translateStrings()` conserva el valor EN anterior (o el CA) i no cacheja el
  fracàs; `translateProfile()` no escriu res i conserva el fitxer bo; els
  projectes amb algun bloc fallit no sobreescriuen el `text.en.txt`.
- Claus versionades (`v2`) per invalidar les entrades contaminades.

Si tornes a tocar aquest script, mantén aquesta propietat: **un fracàs no pot
substituir mai una traducció existent**.

---

## 11. Admin (només dev)

- `scripts/admin-plugin.mjs` és un plugin de Vite (`configureServer`), actiu
  només amb el servidor de dev. `/admin` redirigeix a `/admin/admin.html`.
- **No té autenticació**: no exposar el servidor de dev a la xarxa.
- Interfície: `admin/admin.html` + `admin/admin.js` + `admin/admin.css`.
- Funcions: llista de projectes, galeria (afegir imatge / imatge+imatge /
  imatge+text, reordenar, editar JSON), filtres (B/N, contrast, threshold,
  negatiu, color, brillantor, marge), fragments `text.txt`, llibreria d'imatges
  (pujar/esborrar), **Misc (:~})** (grups jeràrquics → imatges, reordenar,
  caption, **mida/prominència S/M/L/XL**, filtres, afegir/treure imatges),
  glossari, desar, optimitzar, traduir, **Refresh SEO**.
- Endpoints: `/admin-api/state`, `/projects`, `/misc`, `/text`, `/glossary`,
  `/create-project`, `/upload`, `/delete-image`, `/optimize`, `/translate`,
  `/migrate`, `/seo`.
- **Misc**: `POST /admin-api/misc` escriu `misc.json` i `public/misc.json`,
  reanomena els fitxers de `images/misc/` segons la jerarquia i actualitza
  manifest/crops. L'autosave silenciós envia `seo: false` (i `projects`/`text`
  també) per evitar recàrregues de Vite mentre s'edita; el botó **Save** i
  **Refresh SEO** regeneren SEO/sitemap. `vite.config.js` ignora
  `public/**`, `images/**`, `images-manifest.json` i `image-crops.json` al
  watcher perquè els autosaves no recarreguin l'admin.
- En desar projectes: els visibles van a **`projects.json` i
  `public/projects.json`**; els que tenen `hidden: true` van a
  **`_local/hidden-projects.json`** (gitignored) i la seva carpeta
  `/images/<id>/` s'afegeix al bloc gestionat de `.gitignore`. El backend els
  fusiona en carregar l'estat de l'admin.
- En desar text escriu `images/<id>/text.txt`, regenera SEO i llança
  `translate.mjs` en segon pla (llevat que es desactivi).
- En pujar una imatge: escriu el fitxer i executa `optimize-images.mjs`.
  En esborrar: elimina l'original i els variants `stem@*w.webp` i reoptimitza.
- Optimitzar, traduir, desar o esborrar imatges dispara també `npm run seo`
  (o el botó **Refresh SEO**). No editar a mà els blocs generats d'`index.html`,
  `robots.txt`, `sitemap.xml` ni `image-sitemap.xml`.
- El glossari es desa només a l'arrel (`glossary.json`); `public/glossary.json`
  no s'usa en producció.

---

## 12. Comandes

```bash
npm run dev              # Vite a http://localhost:5173 (+ admin a /admin)
npm run admin            # avui és el mateix que dev (script "vite")
npm run build            # genera dist/ (no és el que es publica)
npm run preview          # previsualitza dist/
npm run translate        # tradueix textos/strings/perfil (idempotent amb caché)
npm run translate:watch  # el mateix, vigilant canvis
npm run optimize:images  # variants WebP + manifest (salta projectes ocults)
npm run seo              # metadades/JSON-LD/resum estàtic + robots.txt + sitemap.xml + image-sitemap.xml
npm run og:image         # regenera images/og-image.jpg (1200x630)
```

No hi ha tests, lint ni typecheck. Per validar scripts:
`node --check scripts/translate.mjs` (etc.). Per verificar el lloc: obrir dev,
alternar CAT/EN i comprovar perfil + un projecte + misc; mirar la consola.

---

## 13. Pedres en el camí (checklist abans de tocar res)

1. **Duplicació arrel/public**: qualsevol JSON/TXT d'execució viu a dos llocs.
   Vite en dev llegeix `public/`; producció llegeix l'arrel. Sincronitza'ls.
2. **`dist/` és antic**: no és la font de veritat; no l'editis ni el prenguis
   com a referència.
3. **Traduccions generades**: no editïs només el fitxer EN sense actualitzar la
   caché; el proper `translate` el pot sobreescriure.
4. **`main.js`**: el primer bloc és codi mort comentat. El codi actiu és a partir
   de `////// PERFIL`.
5. **`gallery.js` i `header-styles.css`**: llegat no usat. No els importis ni els
   esborris sense confirmar.
6. **Ids de projecte**: són ids del DOM i distingeixen majúscules (`ZIG-ZAM`).
   Canviar un id obliga a renombrar la carpeta d'imatges i les referències.
7. **`fetch()` i 404**: alguns servidors retornen `index.html` amb 200; per això
   els loaders comproven `startsWith('<')`/`<!DOCTYPE` abans d'injectar text.
8. **Idioma inicial**: `index.html` ha de portar el text CA i `lang="ca"`;
   `i18n.js` ajusta `lang` al valor desat.
9. **Text amb `\n`**: `applyStrings` usa `textContent`; cal `white-space:
   pre-line` (o `pre-wrap`) al contenidor.
10. **Imatges noves**: executar `optimize:images`; si no, no tindran `srcset`.
11. **Admin**: només dev i sense auth. No el desplegis. Porta `noindex`.
12. **Projectes `hidden`**: mai a `projects.json`/`public/projects.json` (només
    a `_local/hidden-projects.json`), ni al manifest, ni al sitemap, ni a
    l'HTML. Si es marca un projecte publicat com a ocult, `npm run seo` en
    desindexa les imatges de git (`git rm --cached`, fitxers locals intactes).
13. **PDFs**: `pdfs/` i `*.pdf` són gitignored; no han d'arribar mai a GitHub
    ni a `public/`. `robots.txt` també els bloqueja.
14. **Windows/PowerShell**: no hi ha `head`; `$PID` és de només lectura; la
    consola pot malmetre accents en mostrar fitxers (llegeix amb l'eina de
    fitxers o amb Node, no et refiïs del `Get-Content` per verificar UTF-8).

---

## 14. Estat actual (desembre 2026)

- **SEO/indexació implementat (2026-12-27)**: `npm run seo` genera
  metadades/OG/Twitter/canonical, JSON-LD (`Person`, `WebSite`, `ProfilePage`,
  `ItemList`), resum estàtic `.sr-only` de projectes/perfil/registres dins
  `index.html`, `robots.txt`, `sitemap.xml` (landing) i `image-sitemap.xml`
  (imatges) (arrel + `public/`). `og:image` 1200×630 a `images/og-image.jpg`. Admin amb botó
  **Refresh SEO** i regeneració automàtica. `abans-del-cim` mogut a
  `_local/hidden-projects.json` i les seves imatges desindexades de git
  (segueixen en local, gitignored). `admin/` i `dist/` amb `noindex` i
  bloquejats a robots. Detalls i pendents (Search Console) a `NEXT-STEPS.md`.
- **Mòbil iOS consolidat (2026-12-27)**: shell landing + projecte d'una
  pantalla; overlay `100dvh`; any i selector d'idioma `fixed` a baix-esquerra;
  sense snap ni clamp JS; textos de projecte sencers sense scroll intern;
  slitscan amb tap suau, drag vertical i scroll amb desplaçament horitzontal +
  deformació lleugera; refresc dins projecte torna al landing net; imatge del
  perfil a la cantonada superior esquerra (absolute, rotada -4°, darrere del
  nom groc); tancar la bio sempre torna al landing. Regles completes a la
  skill global `web-design`.
- **Misc + admin com a centre de control (2026-12-28)**:
  - Panell **Misc (:~})** a l'admin: grups → imatges jeràrquics, reordenar
    amb ↑/↓, editar `project`/`caption`, afegir/treure imatges de la llibreria
    `images/misc/`, filtres B/W/contrast/threshold, JSON cru i **Size /
    prominence** (S 0.75 / M 1 / L 1.2 / XL 1.4) desat com a `scale`.
  - En desar misc: `misc.json` + `public/misc.json`, fitxers de `images/misc/`
    renumerats `NN-grup_NN_nom-original.ext` (originals + variants WebP),
    manifest/crops actualitzats. `misc-8` ja publicat amb 2 imatges i variants.
  - Mòbil: `reloadMiscImages()` en obrir `:~}`, swipe vertical permès
    (`touch-action: pan-y`) i botó flotant `↑` (`.mobile-misc-back`) per tornar
    a la landing. `#misc-section` continua sent 1 viewport amb posicions
    aleatòries; per defecte `scale: 1` (sense mides aleatòries).
  - Autosave silenciós de l'admin amb `seo: false` + `vite.config.js` ignorant
    `public/**`, `images/**`, `images-manifest.json`, `image-crops.json` per
    evitar recàrregues mentre s'edita; **Save** / **Refresh SEO** regeneren SEO.
  - Escalat suau en hover de les targetes misc (`.misc-mini-gallery:hover`,
    `scale: 1.14`, transició 0.35s) que es compon amb els wobbles existents.
- **Cache busting de CSS**: `scripts/seo.mjs` afegeix `?v=<sha1>` a cada
  `<link rel="stylesheet" href="css/...">` d'`index.html`; executar
  `npm run seo` després de tocar CSS abans de cometre.
- **Peus de foto per imatge (implementat i comès)** a:
  - `admin/admin.js` + `admin/admin.html`: subcard "Photo caption (peu de foto)"
    amb camps CA (`caption`) i EN opcional (`captionEn`) per entrada; el resum
    de la targeta mostra el peu. No substitueix el dropdown de text.
  - `js/project-loader.js`: `resolveCaption()` + `buildCaption()`; renderitza
    `<figure>/<figcaption class="gallery-caption">` sota la imatge. Suporta
    imatge simple, dual (un peu per al parell) i layouts side-by-side; a mòbil
    apila el peu sota la imatge.
  - `css/layout.css`, `css/mobile.css`, `css/negative.css`: estil del peu
    (BDO Grotesk 400, 0.65rem escriptori / 10px mòbil, alineat a l'esquerra,
    separació de 0.65rem escriptori / 0.55rem mòbil respecte de la imatge),
    reserva d'espai sota la imatge (`- 2.1rem` al `captionSpace`) i color blanc
    a les slides negatives (amb retorn a fosc en hover-off). El peu va per
    sobre de la franja negra (`z-index: 1`).
- Verificat manualment a escriptori amb dades temporals (ja revertides):
  imatge simple, layout portrait sense text i slide negativa. A la slide
  negativa el peu queda molt arran del marge inferior: revisar si cal apujar-lo
  (p. ex. reduir `calc(... - 2.1rem)` o afegir `padding-bottom`).
- No hi ha cap `caption` d'exemple a `projects.json`/`public/projects.json`;
  el camp és opcional i només apareix on es desi des de l'admin.
- La web publicada serveix l'arrel de `main`; `profile.en.txt` i
  `strings.en.json` ja es veuen correctes en línia.
- **Workflow acordat (2026-12-28)**: l'admin és la base de control visual de
  tot (ha de ser complet i autosuficient); després de canvis rellevants,
  executar els syncs generats que calgui (`npm run seo` sempre que es toqui
  CSS o dades SEO/misc, `npm run translate`, `npm run optimize:images`),
  cometre i fer `git push origin main`. No deixar canvis rellevants sense
  pujar.
- Pendents coneguts:
  - `NEXT-STEPS.md`: verificació manual a Google Search Console (token de
    verificació, enviar sitemap, inspeccionar `/`).
  - `ZIG-ZAM` ja té imatges però li falta `label` (el loader posa l'id en
    majúscules).
  - `abans-del-cim` és a `_local/hidden-projects.json` (ocult, fora de git).
  - Les llegendes de `misc.json` i els `alt` de les imatges no es tradueixen
    (els peus de foto de projecte, en canvi, tenen camp EN propi).
  - `dist/` no està actualitzat respecte de l'arrel.
