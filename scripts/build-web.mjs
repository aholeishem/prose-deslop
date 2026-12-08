#!/usr/bin/env node
// Bundles the browser entry points with esbuild.
//
//   node scripts/build-web.mjs                 build the site and the extension
//   node scripts/build-web.mjs site            build only the named targets
//   node scripts/build-web.mjs extension zip   build the extension, then zip it
//
// Targets:
//   site       site/{app,teams}.ts -> site/dist/, and each page's CSP rewritten from the config
//   extension  extension/src/{content,popup,background}.ts -> extension/dist/, plus the manifest
//              (with the rewrite API's origin from src/browser/config.ts added),
//              popup.html, CSS and generated PNG icons, so extension/dist/ loads
//              with "Load unpacked" in chrome://extensions
//   zip        extension/dist/ -> extension/deslop-<version>.zip for the Chrome Web
//              Store (a built-in ZIP writer, no system zip needed). Run it only
//              after `extension`; it is never part of the default build.
//
// extension/dist/ and extension/deslop-*.zip are build output and should be git-ignored.
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIcons } from '../extension/tools/icons.mjs';
import { zipDirectory } from '../extension/tools/zip.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (...parts) => resolve(root, ...parts);

/** Shared esbuild options: one self-contained, minified file per entry, no source maps. */
const COMMON = {
  bundle: true,
  minify: true,
  sourcemap: false,
  format: 'iife',
  target: ['chrome109', 'firefox115', 'safari16'],
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'warning',
};

/** Read the launch constants from the one config module. */
async function loadConfig() {
  const out = await build({
    entryPoints: [at('src/browser/config.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    logLevel: 'warning',
  });
  const code = out.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** The page's Content-Security-Policy. Nothing may connect out; only a configured form may post. */
function contentSecurityPolicy(config) {
  let formAction = "'none'";
  if (config.WAITLIST_FORM_ACTION) formAction = new URL(config.WAITLIST_FORM_ACTION).origin;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'none'",
    `form-action ${formAction}`,
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** The site's pages: the writer page and the teams page. Each carries the same CSP. */
const SITE_PAGES = ['site/index.html', 'site/teams.html'];

/** Rewrite the CSP meta tag in each site page so it matches the config. */
async function writeSitePolicy() {
  const config = await loadConfig();
  const tag = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/;
  for (const page of SITE_PAGES) {
    const file = at(page);
    const html = await readFile(file, 'utf8');
    if (!tag.test(html)) throw new Error(`${page} has no Content-Security-Policy meta tag`);
    const next = html.replace(tag, `$1${contentSecurityPolicy(config)}$2`);
    if (next !== html) await writeFile(file, next);
  }
}

const EXTENSION_STATIC = ['popup.html', 'popup.css', 'content.css'];

/**
 * The manifest with the rewrite API's origin added: to host_permissions, so
 * the background worker may call it, and to connect-src, the only place the
 * extension may connect to.
 */
function manifestFor(manifest, apiUrl) {
  const origin = new URL(apiUrl).origin;
  const csp = manifest.content_security_policy.extension_pages.replace(/connect-src [^;]*/, `connect-src ${origin}`);
  return {
    ...manifest,
    host_permissions: [...manifest.host_permissions, `${origin}/*`],
    content_security_policy: { ...manifest.content_security_policy, extension_pages: csp },
  };
}

/** Start extension/dist/ from empty, so nothing stale ships. */
async function cleanExtension() {
  await rm(at('extension/dist'), { recursive: true, force: true });
  await mkdir(at('extension/dist'), { recursive: true });
}

/** Copy the manifest, HTML and CSS next to the bundles, and draw the icons. */
async function copyExtensionStatic() {
  for (const file of EXTENSION_STATIC) await copyFile(at('extension', file), at('extension/dist', file));
  const config = await loadConfig();
  const manifest = JSON.parse(await readFile(at('extension/manifest.json'), 'utf8'));
  await writeFile(at('extension/dist/manifest.json'), `${JSON.stringify(manifestFor(manifest, config.REWRITE_API_URL), null, 2)}\n`);
  await writeIcons(at('extension/dist'));
}

/** extension/dist/ -> extension/deslop-<version>.zip */
async function zipExtension() {
  const manifest = JSON.parse(await readFile(at('extension/dist/manifest.json'), 'utf8').catch(() => {
    throw new Error('extension/dist/ is missing: run `npm run build:extension` first.');
  }));
  const out = at('extension', `deslop-${manifest.version}.zip`);
  const count = await zipDirectory(at('extension/dist'), out);
  const { size } = await import('node:fs').then((fs) => fs.statSync(out));
  console.log(`zip: ${out} ${count} files, ${(size / 1024).toFixed(1)} KiB`);
}

const TARGETS = {
  site: {
    entryPoints: { app: at('site/app.ts'), teams: at('site/teams.ts') },
    outdir: at('site/dist'),
    after: writeSitePolicy,
  },
  extension: {
    entryPoints: {
      content: at('extension/src/content.ts'),
      popup: at('extension/src/popup.ts'),
      background: at('extension/src/background.ts'),
    },
    outdir: at('extension/dist'),
    // Chrome only; the highlight API it relies on arrived in Chrome 105.
    target: ['chrome109'],
    before: cleanExtension,
    after: copyExtensionStatic,
  },
  zip: { run: zipExtension, explicitOnly: true },
};

async function run(names) {
  for (const name of names) {
    const target = TARGETS[name];
    if (!target) throw new Error(`Unknown target "${name}". Known: ${Object.keys(TARGETS).join(', ')}`);
    if (target.run) {
      await target.run();
      continue;
    }
    const { after, before, explicitOnly: _explicit, ...options } = target;
    if (before) await before();
    const result = await build({ ...COMMON, ...options, metafile: true });
    if (after) await after();
    for (const [file, info] of Object.entries(result.metafile.outputs)) {
      console.log(`${name}: ${file} ${(info.bytes / 1024).toFixed(1)} KiB`);
    }
  }
}

const requested = process.argv.slice(2);
await run(requested.length > 0 ? requested : Object.keys(TARGETS).filter((n) => !TARGETS[n].explicitOnly));
