import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('removed project JPGs are gone and unreferenced', () => {
  const removed = [
    'project_distributed_lab_1797659980948.jpg',
    'project_game_engine_1797659979318.jpg',
    'project_robotics_telemetry_1797659979683.jpg',
    'project_scientific_viz_1797659980894.jpg',
  ];
  for (const name of removed) {
    assert.equal(
      fs.existsSync(path.join(ROOT, 'src/assets/images', name)),
      false,
      `${name} must be deleted from src/assets/images`,
    );
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/ui/ProjectArtwork.tsx')), false);

  const seedTs = read('server/seedData.ts');
  const seedSql = read('database/seed.sql');
  for (const name of removed) {
    assert.equal(seedTs.includes(name), false, `server/seedData.ts must not reference ${name}`);
    assert.equal(seedSql.includes(name), false, `database/seed.sql must not reference ${name}`);
  }
});

test('manifest.webmanifest is valid and all brand assets exist', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
    id?: string;
    scope?: string;
    start_url?: string;
    short_name?: string;
    display?: string;
    background_color?: string;
    theme_color?: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  assert.equal(manifest.id, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok((manifest.short_name ?? '').length <= 12, 'short_name must be <= 12 chars');
  assert.equal(manifest.background_color, '#f6efe0');
  assert.equal(manifest.theme_color, '#f6efe0');

  const purposes = new Set(manifest.icons.map((i) => i.purpose));
  assert.ok(purposes.has('any'), 'manifest must include an "any" icon');
  assert.ok(purposes.has('maskable'), 'manifest must include a separate "maskable" icon');
  for (const icon of manifest.icons) {
    assert.ok(!icon.purpose?.includes(' '), 'purpose should not combine any maskable in one entry');
    const filePath = path.join(ROOT, 'public', icon.src.replace(/^\//, ''));
    assert.ok(fs.existsSync(filePath), `manifest icon missing: ${icon.src}`);
    assert.ok(fs.statSync(filePath).size > 500, `manifest icon looks empty: ${icon.src}`);
  }

  for (const extra of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'og-image.png', 'theme-init.js']) {
    const filePath = path.join(ROOT, 'public', extra);
    assert.ok(fs.existsSync(filePath), `public/${extra} missing`);
    assert.ok(fs.statSync(filePath).size > 200, `public/${extra} looks empty`);
  }
});

test('service worker excludes private routes and precaches offline shell + theme-init', () => {
  const sw = read('public/sw.js');
  for (const required of ['/offline.html', '/offline.css', '/offline.js', '/theme-init.js', '/manifest.webmanifest', '/favicon.svg']) {
    assert.ok(sw.includes(`'${required}'`), `sw.js must precache ${required}`);
  }
  for (const excluded of ['/api/', '/admin', '/dashboard', '/wallet', '/settings', '/login', '/register']) {
    assert.ok(sw.includes(`'${excluded}'`), `sw.js must exclude ${excluded}`);
  }
  assert.match(sw, /request\.method !== 'GET'/);
  assert.match(sw, /caches\.delete/);
});

test('index.html and offline.html are CSP-safe and use unified theme tokens', () => {
  const indexHtml = read('index.html');
  const offlineHtml = read('public/offline.html');
  const offlineCss = read('public/offline.css');
  const headers = read('public/_headers');

  assert.match(headers, /script-src 'self'/);
  assert.match(headers, /font-src 'self' data:/);

  for (const [label, html] of [
    ['index.html', indexHtml],
    ['offline.html', offlineHtml],
  ] as const) {
    assert.ok(html.includes('src="/theme-init.js"'), `${label} must load /theme-init.js`);
    assert.equal(html.includes('#08060d'), false, `${label} has stale #08060d`);
    assert.equal(html.includes('#101318'), false, `${label} has stale #101318`);
    assert.doesNotMatch(
      html,
      /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/i,
      `${label} must not contain inline executable scripts`,
    );
  }

  assert.ok(indexHtml.includes('content="#f6efe0"'));
  assert.ok(indexHtml.includes('/og-image.png'));
  assert.equal(indexHtml.includes('class="dark"'), false, 'index.html must not hardcode dark class');
  assert.ok(offlineCss.includes('#f6efe0'));
  assert.ok(offlineCss.includes('#171a29'));
});

test('sitemap.xml and robots.txt exclude private routes', () => {
  const sitemap = read('public/sitemap.xml');
  const robots = read('public/robots.txt');
  for (const priv of ['/admin', '/dashboard', '/wallet', '/settings', '/login', '/register', '/notifications', '/assistant']) {
    assert.equal(sitemap.includes(`<loc>https://draftwork.dev${priv}`), false, `sitemap must not list ${priv}`);
    assert.ok(robots.includes(`Disallow: ${priv}`), `robots.txt should disallow ${priv}`);
  }
});

test('bundled fonts include Archivo, Manrope, and JetBrains Mono 700', () => {
  const mainTsx = read('src/main.tsx');
  assert.ok(mainTsx.includes("@fontsource/archivo/latin-600.css"));
  assert.ok(mainTsx.includes("@fontsource/archivo/latin-700.css"));
  assert.ok(mainTsx.includes("@fontsource/manrope/latin-400.css"));
  assert.ok(mainTsx.includes("@fontsource/jetbrains-mono/latin-700.css"));
});
