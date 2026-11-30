#!/usr/bin/env node
// Bundles the browser entry points with esbuild.
//
//   node scripts/build-web.mjs           build every target
//   node scripts/build-web.mjs site      build only the named targets
//
// To add the Chrome extension, append targets to TARGETS (one per entry
// point: content script, popup, service worker) and, if it needs a manifest
// or static files copied, give the target an `after` step like the site's.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** Rewrite the CSP meta tag in site/index.html so it matches the config. */
async function writeSitePolicy() {
  const config = await loadConfig();
  const file = at('site/index.html');
  const html = await readFile(file, 'utf8');
  const tag = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/;
  if (!tag.test(html)) throw new Error('site/index.html has no Content-Security-Policy meta tag');
  const next = html.replace(tag, `$1${contentSecurityPolicy(config)}$2`);
  if (next !== html) await writeFile(file, next);
}

const TARGETS = {
  site: {
    entryPoints: { app: at('site/app.ts') },
    outdir: at('site/dist'),
    after: writeSitePolicy,
  },
};

async function run(names) {
  for (const name of names) {
    const target = TARGETS[name];
    if (!target) throw new Error(`Unknown target "${name}". Known: ${Object.keys(TARGETS).join(', ')}`);
    const { after, ...options } = target;
    const result = await build({ ...COMMON, ...options, metafile: true });
    if (after) await after();
    for (const [file, info] of Object.entries(result.metafile.outputs)) {
      console.log(`${name}: ${file} ${(info.bytes / 1024).toFixed(1)} KiB`);
    }
  }
}

const requested = process.argv.slice(2);
await run(requested.length > 0 ? requested : Object.keys(TARGETS));
