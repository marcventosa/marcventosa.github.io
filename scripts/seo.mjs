// Generate the SEO layer for the single indexable URL (the landing):
// - meta tags, Open Graph/Twitter, canonical and JSON-LD in index.html
// - a static, screen-reader-accessible project summary in index.html
// - sitemap.xml (with image sitemap entries) and robots.txt at the repo root
//   and in public/ (Vite dev serves public/ first)
//
// Hidden projects are kept in _local/hidden-projects.json and are never
// included in any published file. Run with `npm run seo`.

import { promises as fs } from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import {
  ROOT,
  PUBLIC_DIR,
  IMAGES_DIR,
  syncProjectStore,
  findTrackedHiddenImages,
  untrackHiddenImages
} from './project-store.mjs';

const SITE_ORIGIN = 'https://marcventosa.github.io';
const SITE_URL = `${SITE_ORIGIN}/`;
const INDEX_PATH = path.join(ROOT, 'index.html');
const MANIFEST_PATH = path.join(ROOT, 'images-manifest.json');
const MISC_PATH = path.join(ROOT, 'misc.json');
const PROFILE_PATH = path.join(ROOT, 'profile.json');
const PROFILE_EN_PATH = path.join(ROOT, 'profile.en.json');
const PROFILE_INTRO_PATH = path.join(ROOT, 'profile.txt');
const PROFILE_INTRO_EN_PATH = path.join(ROOT, 'profile.en.txt');
const EDUCATION_PATH = path.join(ROOT, 'education.txt');
const EDUCATION_EN_PATH = path.join(ROOT, 'education.en.txt');
const OG_IMAGE_REL = 'images/og-image.jpg';
const OG_IMAGE_URL = `${SITE_ORIGIN}/${OG_IMAGE_REL}`;

// Browser tab title: always lowercase 'ventosa san martino' (see AGENTS.md).
const TITLE = 'ventosa san martino';
const SEO_TITLE = "Marc Ventosa San Martino. Portfoli d'arquitectura i enginyeria";
const AUTHOR_NAME = 'Marc Ventosa San Martino';
const DESCRIPTION =
  "portfoli marc ventosa san martino. arquitectura i enginyeria. upc. gravetats, neo-envelat, intramurs, lmdec, obra de fàbrica, digital twin, estructura tensada...";
const EMAIL = 'marc.ventosa@estudiantat.upc.edu';
const LINKEDIN = 'https://linkedin.com/in/marc-ventosa';
const GITHUB = 'https://github.com/marcventosa';

const KNOWN_ABOUT = [
  'Arquitectura',
  'Enginyeria civil',
  "Ponts d'obra de fàbrica",
  'Patrimoni històric',
  'Digital twins',
  'Urbanització',
  'Estructures hidràuliques',
  'Maquetes i fabricació digital',
  'Rehabilitació',
  'Estructures tensades',
  'Modelatge 3D i CAD',
  'Sostenibilitat',
  'Programació web'
];

const SITE_KEYWORDS = [
  'Ventosa arquitectura',
  'Ventosa portfoli',
  'Ventosa portfolio',
  'Ventosa architecture',
  'Ventosa San Martino',
  'Marc Ventosa arquitectura',
  'Marc Ventosa enginyeria',
  'Marc Ventosa San Martino',
  'arquitectura i enginyeria',
  'architecture & engineering',
  'Barcelona',
  'UPC',
  'KU Leuven',
  "projectes d'arquitectura",
  'enginyeria civil',
  "ponts d'obra de fàbrica",
  'patrimoni històric',
  'digital twins',
  'maquetes',
  'construcció'
];

async function readText(filePath, fallback = '') {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return fallback;
  }
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeIfChanged(filePath, content) {
  let current = null;
  try {
    current = await fs.readFile(filePath, 'utf8');
  } catch {
    // missing file
  }
  if (current === content) return false;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  return true;
}

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const escapeXml = escapeHtml;

const encodeUrlPath = (rel) =>
  String(rel)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%40/g, '@'))
    .join('/');

const absoluteUrl = (rel) => `${SITE_ORIGIN}/${encodeUrlPath(rel)}`;

const plainText = (value) =>
  String(value ?? '')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

const stripSeparatorDashes = (value) =>
  String(value ?? '')
    .replace(/\s+[—–-]\s+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

const richText = (value) => {
  const escaped = escapeHtml(value);
  return escaped.replace(/\$([^$]+)\$/g, '<em>$1</em>');
};

function truncate(text, max = 360) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const lastStop = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('; '),
    slice.lastIndexOf(', '),
    slice.lastIndexOf(' ')
  );
  return slice.slice(0, lastStop > max * 0.6 ? lastStop : max).trim() + '…';
}

function parseTextBlock(block) {
  let header = block;
  let body = '';
  const sep = block.indexOf('/');
  if (sep !== -1) {
    header = block.slice(0, sep);
    body = block.slice(sep + 1);
  }
  let title = '';
  let subtitle = '';
  const match = header.match(/\*([^*]+)\*/);
  if (match) {
    title = match[1].trim();
    subtitle = header.replace(/\*[^*]+\*/, '').trim();
  } else {
    subtitle = header.trim();
  }
  return { title, subtitle, body: body.trim() };
}

function parseTextBlocks(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('//')
    .map((block) => block.trim())
    .filter(Boolean)
    .map(parseTextBlock);
}

function firstParagraph(body) {
  const parts = String(body || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  return plainText(parts[0] || '');
}

function projectLabel(project) {
  return project.label || String(project.id).toUpperCase();
}

function buildDescription() {
  return DESCRIPTION;
}

function resolveImageAsset(src, manifest) {
  const clean = String(src || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return null;
  const entry = manifest[clean];
  if (entry && Array.isArray(entry.variants) && entry.variants.length) {
    const sorted = [...entry.variants].sort((a, b) => b.w - a.w);
    for (const variant of sorted) {
      if (variant && variant.src) return variant.src;
    }
  }
  return clean;
}

function fileExists(rel) {
  return fs
    .access(path.join(ROOT, rel))
    .then(() => true)
    .catch(() => false);
}

async function collectPublicImages(projects, misc, manifest, hiddenIds) {
  const hiddenPrefixes = hiddenIds.map((id) => `images/${id}/`);
  const seen = new Set();
  const images = [];

  const addImage = async (src, title, caption, fallbackLabel) => {
    const asset = resolveImageAsset(src, manifest);
    if (!asset) return;
    if (hiddenPrefixes.some((prefix) => asset.startsWith(prefix))) return;
    if (!(await fileExists(asset))) return;
    const url = absoluteUrl(asset);
    if (seen.has(url)) return;
    seen.add(url);
    const cleanTitle = truncate(plainText(title || fallbackLabel || ''), 140) || AUTHOR_NAME;
    const cleanCaption = truncate(plainText(caption || ''), 300) || cleanTitle;
    images.push({ url, title: cleanTitle, caption: cleanCaption });
  };

  for (const project of projects) {
    const label = projectLabel(project);
    for (const item of project.gallery || []) {
      if (!item || !item.src) continue;
      const sources = Array.isArray(item.src) ? item.src : [item.src];
      const alts = Array.isArray(item.alt) ? item.alt : [item.alt];
      for (let i = 0; i < sources.length; i += 1) {
        const rawAlt = stripSeparatorDashes(plainText(alts[i] || ''));
        const altIsFilename = !rawAlt || /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(rawAlt);
        const alt = altIsFilename ? label : rawAlt;
        const title = alt.toLowerCase().includes(label.toLowerCase()) ? alt : `${label}, ${alt}`;
        const caption = item.caption
          ? `${title}. ${stripSeparatorDashes(plainText(item.caption))}`
          : `${title}. Projecte de ${AUTHOR_NAME}.`;
        await addImage(sources[i], title, caption, label);
      }
    }
  }

  for (const group of Array.isArray(misc) ? misc : []) {
    const caption = plainText(group?.caption || '');
    const groupName = plainText(group?.project || '');
    for (const item of group?.images || []) {
      if (!item || !item.src) continue;
      const title = caption || groupName || AUTHOR_NAME;
      const fullCaption = caption ? `${caption}. ${AUTHOR_NAME}` : `Projecte de ${AUTHOR_NAME}`;
      await addImage(item.src, title, fullCaption, groupName);
    }
  }

  await addImage(
    'images/dibuix-2.jpeg',
    `Dibuix de ${AUTHOR_NAME}`,
    `Dibuix de ${AUTHOR_NAME}`,
    'Dibuix'
  );

  return images;
}

function buildMetaBlock({ projects, profile, imageSets, summaryTexts }) {
  const description = buildDescription(projects);
  const sameAs = new Set([LINKEDIN, GITHUB]);
  for (const reg of profile.registres || []) {
    if (reg && reg.link) sameAs.add(reg.link);
  }

  const person = {
    '@type': 'Person',
    '@id': `${SITE_URL}#person`,
    name: AUTHOR_NAME,
    givenName: 'Marc',
    familyName: 'Ventosa San Martino',
    alternateName: ['Marc Ventosa', 'Marc Ventosa San Martino', 'Ventosa San Martino'],
    jobTitle: 'Arquitectura i enginyeria',
    description,
    disambiguatingDescription:
      "Portfolio personal de Marc Ventosa San Martino (UPC, Barcelona): arquitectura, enginyeria civil, patrimoni i construcció. No confondre amb altres persones anomenades Marc Ventosa.",
    url: SITE_URL,
    image: OG_IMAGE_URL,
    email: `mailto:${EMAIL}`,
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Barcelona',
      addressRegion: 'Catalunya',
      addressCountry: 'ES'
    },
    knowsLanguage: ['ca', 'es', 'en', 'fr'],
    alumniOf: [
      {
        '@type': 'CollegeOrUniversity',
        name: "Universitat Politècnica de Catalunya (UPC), ETSECCPB, Grau en Enginyeria Civil"
      },
      {
        '@type': 'CollegeOrUniversity',
        name: "Universitat Politècnica de Catalunya (UPC), ETSAB, Grau en Estudis d'Arquitectura"
      },
      { '@type': 'CollegeOrUniversity', name: 'KU Leuven' }
    ],
    knowsAbout: KNOWN_ABOUT,
    sameAs: [...sameAs]
  };

  const itemList = {
    '@type': 'ItemList',
    '@id': `${SITE_URL}#projectes`,
    name: 'Projectes',
    numberOfItems: projects.length,
    itemListElement: projects.map((project, index) => {
      const info = summaryTexts.get(project.id) || {};
      const images = imageSets.get(project.id) || [];
      const work = {
        '@type': 'CreativeWork',
        name: projectLabel(project),
        description: truncate(
          [info.title, info.subtitle, info.summary]
            .map((part) => stripSeparatorDashes(part))
            .filter(Boolean)
            .join('. '),
          500
        ),
        creator: { '@id': `${SITE_URL}#person` },
        position: index + 1,
        inLanguage: ['ca', 'en'],
        genre: 'Arquitectura i enginyeria',
        keywords: [
          ...new Set(
            [
              projectLabel(project),
              info.title,
              info.subtitle,
              'arquitectura',
              'enginyeria',
              'architecture',
              'engineering'
            ]
              .map((part) => stripSeparatorDashes(part || ''))
              .filter(Boolean)
          )
        ].join(', ')
      };
      if (info.title) {
        work.locationCreated = { '@type': 'Place', name: stripSeparatorDashes(info.title) };
      }
      if (images.length) work.image = images.length === 1 ? images[0] : images.slice(0, 4);
      return work;
    })
  };

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      person,
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}#website`,
        url: SITE_URL,
        name: SEO_TITLE,
        alternateName: [
          'Ventosa arquitectura',
          'Ventosa portfoli',
          'Ventosa architecture portfolio',
          'Marc Ventosa San Martino'
        ],
        description:
          "Ventosa arquitectura i enginyeria — portfoli de Marc Ventosa San Martino (Barcelona, UPC / KU Leuven).",
        keywords: SITE_KEYWORDS.join(', '),
        inLanguage: ['ca', 'en'],
        publisher: { '@id': `${SITE_URL}#person` }
      },
      {
        '@type': 'ProfilePage',
        '@id': `${SITE_URL}#page`,
        url: SITE_URL,
        name: SEO_TITLE,
        alternateName: [
          'Ventosa arquitectura',
          'Ventosa portfoli',
          'Ventosa portfolio',
          'Marc Ventosa arquitectura',
          'Marc Ventosa enginyeria'
        ],
        description,
        keywords: SITE_KEYWORDS.join(', '),
        inLanguage: ['ca', 'en'],
        isPartOf: { '@id': `${SITE_URL}#website` },
        about: { '@id': `${SITE_URL}#person` },
        mainEntity: { '@id': `${SITE_URL}#person` }
      },
      itemList
    ]
  };

  const jsonLd = JSON.stringify(graph, null, 2).replace(/</g, '\\u003c');

  return [
    `<title>${escapeHtml(TITLE)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">',
    `<link rel="canonical" href="${SITE_URL}">`,
    `<link rel="alternate" hreflang="x-default" href="${SITE_URL}">`,
    '<link rel="icon" href="favicon.ico" sizes="any">',
    '<link rel="icon" href="images/favicon-48.png" type="image/png" sizes="48x48">',
    '<link rel="icon" href="images/favicon-192.png" type="image/png" sizes="192x192">',
    '<link rel="icon" href="images/favicon-32.png" type="image/png" sizes="32x32">',
    '<link rel="icon" href="images/favicon_Mesa%20de%20trabajo%201.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="images/favicon-180.png" sizes="180x180">',
    `<meta property="og:type" content="profile">`,
    `<meta property="og:site_name" content="${escapeHtml(AUTHOR_NAME)}">`,
    `<meta property="og:title" content="${escapeHtml(SEO_TITLE)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${SITE_URL}">`,
    `<meta property="og:image" content="${OG_IMAGE_URL}">`,
    '<meta property="og:image:type" content="image/jpeg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${escapeHtml(`${AUTHOR_NAME}. Arquitectura i enginyeria`)}">`,
    '<meta name="author" content="Marc Ventosa San Martino">',
    `<link rel="me" href="${LINKEDIN}">`,
    `<link rel="me" href="${GITHUB}">`,
    '<meta property="og:locale" content="ca_ES">',
    '<meta property="og:locale:alternate" content="en_US">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(SEO_TITLE)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    `<meta name="twitter:image" content="${OG_IMAGE_URL}">`,
    `<script type="application/ld+json">\n${jsonLd}\n</script>`
  ].join('\n');
}

function buildTextBlocksHtml(blocks, lang) {
  if (!Array.isArray(blocks) || !blocks.length) return '';
  const parts = [];
  for (const block of blocks) {
    const title = stripSeparatorDashes(block.title || '');
    const subtitle = stripSeparatorDashes(plainText(block.subtitle || ''));
    if (title || subtitle) {
      const meta = [];
      if (title) meta.push(`<strong>${escapeHtml(title)}</strong>`);
      if (subtitle) meta.push(escapeHtml(subtitle));
      parts.push(`<p>${meta.join('. ')}</p>`);
    }
    const paragraphs = String(block.body || '')
      .replace(/\r\n?/g, '\n')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const paragraph of paragraphs) {
      parts.push(`<p>${richText(paragraph)}</p>`);
    }
  }
  if (!parts.length) return '';
  return `<div class="seo-project-text" lang="${lang}">\n${parts.join('\n')}\n</div>`;
}

function buildSeoContent({
  projects,
  profile,
  profileEn,
  profileIntro,
  profileIntroEn,
  education,
  educationEn,
  misc,
  summaryTexts,
  projectTexts
}) {
  const educationLines = String(education || '')
    .split(/\r?\n/)
    .map((line) => stripSeparatorDashes(line))
    .filter(Boolean);

  const projectHtml = [];
  for (const project of projects) {
    const label = projectLabel(project);
    const info = summaryTexts.get(project.id) || {};
    const full = projectTexts.get(project.id) || { ca: [], en: [] };
    const parts = [`<h3>${escapeHtml(label)}</h3>`];
    const metaBits = [];
    if (info.title) metaBits.push(`<strong>${escapeHtml(info.title)}</strong>`);
    if (info.subtitle) metaBits.push(escapeHtml(info.subtitle));
    if (metaBits.length) parts.push(`<p>${metaBits.join('. ')}</p>`);
    if (info.summary) parts.push(`<p>${richText(stripSeparatorDashes(info.summary))}</p>`);
    const fullCa = buildTextBlocksHtml(full.ca, 'ca');
    const fullEn = buildTextBlocksHtml(full.en, 'en');
    if (fullCa) parts.push(fullCa);
    if (fullEn) parts.push(fullEn);
    projectHtml.push(`<article>\n${parts.join('\n')}\n</article>`);
  }

  const trajectoryHtml = (profile.trajectoria || [])
    .map((item) => {
      const role = stripSeparatorDashes(
        [item.position, item.year].filter(Boolean).join(' ')
      );
      const learnings = stripSeparatorDashes(plainText(item.learnings || ''));
      return `<li>${escapeHtml(role)}${learnings ? `: ${escapeHtml(learnings)}` : ''}</li>`;
    })
    .join('\n');

  const registresHtml = (profile.registres || [])
    .map((item) => {
      const title = stripSeparatorDashes(plainText(item.title || ''));
      const description = stripSeparatorDashes(plainText(item.description || ''));
      const date = stripSeparatorDashes(plainText(item.date || ''));
      return `<li>${escapeHtml(title)}${description ? `: ${escapeHtml(description)}` : ''}${date ? ` (${escapeHtml(date)})` : ''}</li>`;
    })
    .join('\n');

  const miscCaptions = [];
  for (const group of Array.isArray(misc) ? misc : []) {
    const caption = stripSeparatorDashes(plainText(group?.caption || ''));
    if (caption && !miscCaptions.includes(caption)) miscCaptions.push(caption);
  }

  const educationEnLines = String(educationEn || '')
    .split(/\r?\n/)
    .map((line) => stripSeparatorDashes(line))
    .filter(Boolean);

  const enTrajectoryHtml = ((profileEn && profileEn.trajectoria) || [])
    .map((item) => {
      const role = stripSeparatorDashes([item.position, item.year].filter(Boolean).join(' '));
      const learnings = stripSeparatorDashes(plainText(item.learnings || ''));
      return `<li>${escapeHtml(role)}${learnings ? `: ${escapeHtml(learnings)}` : ''}</li>`;
    })
    .join('\n');

  const enRegistresHtml = ((profileEn && profileEn.registres) || [])
    .map((item) => {
      const title = stripSeparatorDashes(plainText(item.title || ''));
      const description = stripSeparatorDashes(plainText(item.description || ''));
      const date = stripSeparatorDashes(plainText(item.date || ''));
      return `<li>${escapeHtml(title)}${description ? `: ${escapeHtml(description)}` : ''}${date ? ` (${escapeHtml(date)})` : ''}</li>`;
    })
    .join('\n');

  const enLines = [];
  if (profileIntroEn || enTrajectoryHtml || enRegistresHtml || educationEnLines.length) {
    enLines.push('<div lang="en">');
    enLines.push(
      `<h2>Ventosa architecture portfolio — ${escapeHtml(AUTHOR_NAME)}, architecture &amp; engineering</h2>`
    );
    enLines.push(
      '<p>Ventosa architecture &amp; engineering portfolio by Marc Ventosa San Martino (Barcelona, UPC / KU Leuven): architecture, civil engineering, historic heritage, masonry bridges, digital twins, models and construction.</p>'
    );
    if (profileIntroEn) {
      enLines.push(`<p>${escapeHtml(stripSeparatorDashes(plainText(profileIntroEn)))}</p>`);
    }
    if (educationEnLines.length) {
      enLines.push(`<p>Education: ${educationEnLines.map(escapeHtml).join(' · ')}</p>`);
    }
    if (enTrajectoryHtml) enLines.push(`<h3>Career</h3>\n<ul>\n${enTrajectoryHtml}\n</ul>`);
    if (enRegistresHtml) enLines.push(`<h3>Publications</h3>\n<ul>\n${enRegistresHtml}\n</ul>`);
    enLines.push('</div>');
  }

  const lines = [
    '<section id="seo-index" class="sr-only" aria-label="Ventosa arquitectura — portfoli de Marc Ventosa San Martino">',
    `<p><strong>Ventosa arquitectura</strong> — <strong>Ventosa portfoli</strong> d'arquitectura i enginyeria de ${escapeHtml(AUTHOR_NAME)} (Barcelona, UPC / KU Leuven). Portfolio d'arquitectura i enginyeria. ${escapeHtml(stripSeparatorDashes(plainText(profileIntro)))}</p>`,
    "<p>Projectes d'arquitectura, enginyeria civil, patrimoni històric, ponts d'obra de fàbrica, digital twins, maquetes i construcció.</p>",
    educationLines.length
      ? `<p>Formació: ${educationLines.map(escapeHtml).join(' · ')}</p>`
      : '',
    '<h2>Projectes</h2>',
    ...projectHtml,
    '<h2>Trajectòria i registres</h2>',
    trajectoryHtml ? `<ul>\n${trajectoryHtml}\n</ul>` : '',
    registresHtml ? `<ul>\n${registresHtml}\n</ul>` : '',
    miscCaptions.length
      ? `<h2>Altres treballs</h2>\n<ul>\n${miscCaptions.map((c) => `<li>${escapeHtml(c)}</li>`).join('\n')}\n</ul>`
      : '',
    ...enLines
  ];
  return lines.filter(Boolean).join('\n');
}

// Append a short content hash to every local stylesheet link so CSS changes
// are picked up immediately even when GitHub Pages caches files for 10 min.
async function stampCssVersions(html) {
  const names = new Set();
  for (const match of html.matchAll(/href="(css\/[A-Za-z0-9._-]+\.css)(?:\?[^"]*)?"/g)) {
    names.add(match[1]);
  }
  let out = html;
  for (const name of names) {
    let css = '';
    try {
      css = await fs.readFile(path.join(ROOT, name), 'utf8');
    } catch {
      continue;
    }
    const hash = createHash('sha1').update(css).digest('hex').slice(0, 8);
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(
      new RegExp(`href="${escaped}(?:\\?[^"]*)?"`, 'g'),
      `href="${name}?v=${hash}"`
    );
  }
  return out;
}

function injectBetweenMarkers(html, startPrefix, endMarker, content, indent) {
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const startIdx = html.indexOf(startPrefix);
  if (startIdx === -1) throw new Error(`Missing marker: ${startPrefix}`);
  const startEnd = html.indexOf('-->', startIdx);
  if (startEnd === -1) throw new Error(`Unclosed marker: ${startPrefix}`);
  const contentStart = startEnd + 3;
  const endIdx = html.indexOf(endMarker, contentStart);
  if (endIdx === -1) throw new Error(`Missing end marker: ${endMarker}`);
  const indented = content
    .split('\n')
    .map((line) => (line ? indent + line : line))
    .join(eol);
  return (
    html.slice(0, contentStart) +
    eol +
    indented +
    eol +
    indent +
    html.slice(endIdx)
  );
}

function buildPageSitemap(lastmod) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${SITE_URL}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '    <changefreq>monthly</changefreq>',
    '    <priority>1.0</priority>',
    '  </url>',
    '</urlset>',
    ''
  ].join('\n');
}

function buildImageSitemap(images, lastmod) {
  const imageEntries = images
    .map((image) => {
      const lines = [
        '    <image:image>',
        `      <image:loc>${escapeXml(image.url)}</image:loc>`,
        `      <image:title>${escapeXml(image.title)}</image:title>`,
        `      <image:caption>${escapeXml(image.caption)}</image:caption>`,
        '    </image:image>'
      ];
      return lines.join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    '  <url>',
    `    <loc>${SITE_URL}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '    <changefreq>monthly</changefreq>',
    '    <priority>1.0</priority>',
    imageEntries,
    '  </url>',
    '</urlset>',
    ''
  ].join('\n');
}

function buildRobots(hiddenIds) {
  const lines = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin/',
    'Disallow: /dist/',
    'Disallow: /public/',
    'Disallow: /pdfs/',
    'Disallow: /*.pdf$',
    'Disallow: /_local/',
    'Disallow: /.translate-cache.json',
    ...hiddenIds.map((id) => `Disallow: /images/${id}/`),
    '',
    `Sitemap: ${SITE_URL}sitemap.xml`,
    `Sitemap: ${SITE_URL}image-sitemap.xml`,
    ''
  ];
  return lines.join('\n');
}

async function main() {
  const { visible, hidden } = await syncProjectStore();
  const hiddenIds = hidden.map((p) => p.id);
  const untracked = untrackHiddenImages(hiddenIds);
  const manifest = await readJson(MANIFEST_PATH, {});
  const hiddenManifestKeys = Object.keys(manifest).filter((key) =>
    hiddenIds.some((id) => key.startsWith(`images/${id}/`))
  );
  for (const key of hiddenManifestKeys) delete manifest[key];
  if (hiddenManifestKeys.length) {
    await writeIfChanged(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  }
  const misc = await readJson(MISC_PATH, []);
  const profile = await readJson(PROFILE_PATH, { trajectoria: [], registres: [] });
  const profileEn = await readJson(PROFILE_EN_PATH, null);
  const profileIntro = await readText(PROFILE_INTRO_PATH, '');
  const profileIntroEn = await readText(PROFILE_INTRO_EN_PATH, '');
  const education = await readText(EDUCATION_PATH, '');
  const educationEn = await readText(EDUCATION_EN_PATH, '');
  const today = new Date().toISOString().slice(0, 10);

  const summaryTexts = new Map();
  const projectTexts = new Map();
  for (const project of visible) {
    const raw = await readText(path.join(IMAGES_DIR, project.id, 'text.txt'), '');
    const blocks = parseTextBlocks(raw);
    const first = blocks[0] || { title: '', subtitle: '', body: '' };
    const summary = truncate(firstParagraph(first.body), 420);
    summaryTexts.set(project.id, {
      title: stripSeparatorDashes(first.title),
      subtitle: stripSeparatorDashes(plainText(first.subtitle)),
      summary: stripSeparatorDashes(summary)
    });

    // Full texts actually referenced by the public gallery (CA + EN), so
    // every word of the project copy is in the crawlable HTML.
    const labels = [];
    for (const item of project.gallery || []) {
      const value = typeof item?.text === 'string' ? item.text.trim().toLowerCase() : '';
      if (/^text\d+$/.test(value) && !labels.includes(value)) labels.push(value);
    }
    if (labels.length) {
      const englishRaw = await readText(path.join(IMAGES_DIR, project.id, 'text.en.txt'), '');
      const caBlocks = blocks;
      const enBlocks = parseTextBlocks(englishRaw);
      const pick = (list) =>
        labels
          .map((label) => list[Number(label.slice(4)) - 1])
          .filter(Boolean)
          .map((block) => ({
            title: block.title,
            subtitle: block.subtitle,
            body: block.body
          }));
      projectTexts.set(project.id, { ca: pick(caBlocks), en: pick(enBlocks) });
    } else {
      projectTexts.set(project.id, { ca: [], en: [] });
    }
  }

  const images = await collectPublicImages(visible, misc, manifest, hiddenIds);
  const imagesByProject = new Map();
  for (const project of visible) {
    const firstSrc = (project.gallery || [])
      .flatMap((item) => (Array.isArray(item?.src) ? item.src : [item?.src]))
      .filter(Boolean);
    const urls = [];
    for (const src of firstSrc) {
      const asset = resolveImageAsset(src, manifest);
      if (!asset) continue;
      if (hiddenIds.some((id) => asset.startsWith(`images/${id}/`))) continue;
      if (!(await fileExists(asset))) continue;
      const url = absoluteUrl(asset);
      if (!urls.includes(url)) urls.push(url);
      if (urls.length >= 4) break;
    }
    imagesByProject.set(project.id, urls);
  }

  const metaBlock = buildMetaBlock({
    projects: visible,
    profile,
    imageSets: imagesByProject,
    summaryTexts
  });
  const contentBlock = buildSeoContent({
    projects: visible,
    profile,
    profileEn,
    profileIntro,
    profileIntroEn,
    education,
    educationEn,
    misc,
    summaryTexts,
    projectTexts
  });

  let html = await fs.readFile(INDEX_PATH, 'utf8');
  html = injectBetweenMarkers(html, '<!-- SEO:START', '<!-- SEO:END -->', metaBlock, '    ');
  html = injectBetweenMarkers(
    html,
    '<!-- SEO-CONTENT:START',
    '<!-- SEO-CONTENT:END -->',
    contentBlock,
    '        '
  );
  html = await stampCssVersions(html);
  await writeIfChanged(INDEX_PATH, html);

  const sitemap = buildPageSitemap(today);
  const imageSitemap = buildImageSitemap(images, today);
  const robots = buildRobots(hiddenIds);
  await Promise.all([
    writeIfChanged(path.join(ROOT, 'sitemap.xml'), sitemap),
    writeIfChanged(path.join(ROOT, 'image-sitemap.xml'), imageSitemap),
    writeIfChanged(path.join(ROOT, 'robots.txt'), robots),
    writeIfChanged(path.join(PUBLIC_DIR, 'sitemap.xml'), sitemap),
    writeIfChanged(path.join(PUBLIC_DIR, 'image-sitemap.xml'), imageSitemap),
    writeIfChanged(path.join(PUBLIC_DIR, 'robots.txt'), robots)
  ]);

  // Validation guards
  const publishedText = JSON.stringify({ visible, misc });
  const warnings = [];
  if (/\.pdf\b/i.test(publishedText)) {
    warnings.push('A PDF reference was found in projects.json or misc.json.');
  }
  const trackedHidden = findTrackedHiddenImages(hiddenIds);
  if (trackedHidden.length) {
    warnings.push(
      `Hidden project images are still tracked by git (${trackedHidden.length} files). Untrack them with: git rm -r --cached images/<hidden-id>`
    );
  }
  if (!(await fileExists(OG_IMAGE_REL))) {
    warnings.push(`${OG_IMAGE_REL} is missing; og:image would 404.`);
  }
  for (const icon of [
    'favicon.ico',
    'public/favicon.ico',
    'images/favicon-32.png',
    'images/favicon-48.png',
    'images/favicon-180.png',
    'images/favicon-192.png',
    'images/favicon_Mesa de trabajo 1.svg'
  ]) {
    if (!(await fileExists(icon))) {
      warnings.push(`${icon} is missing; favicon links would 404.`);
    }
  }

  console.log(
    `SEO updated: ${visible.length} public project(s), ${hiddenIds.length} hidden project(s), ${images.length} public image(s).`
  );
  console.log(`- index.html (meta, JSON-LD, static summary)`);
  console.log(`- sitemap.xml (landing) + image-sitemap.xml (${images.length} images) + robots.txt (root and public/)`);
  if (hiddenIds.length) console.log(`- hidden (excluded from all public output): ${hiddenIds.join(', ')}`);
  if (hiddenManifestKeys.length) {
    console.log(`- removed ${hiddenManifestKeys.length} hidden image entr(ies) from images-manifest.json`);
  }
  for (const pathRemoved of untracked) {
    console.log(`- untracked hidden images from git index (files kept locally): ${pathRemoved}`);
  }
  for (const warning of warnings) console.warn(`WARNING: ${warning}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
