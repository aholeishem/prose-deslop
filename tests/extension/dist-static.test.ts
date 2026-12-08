import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as config from '../../src/browser/config.js';
import { lint } from '../../src/core/linter.js';
import { PROVIDERS } from '../../extension/src/llm-settings.js';

const root = resolve(import.meta.dirname, '../..');
const dist = join(root, 'extension/dist');

const HOSTS = ['https://chatgpt.com/*', 'https://gemini.google.com/*', 'https://claude.ai/*'];
/** XML namespace identifiers: they look like URLs but are never fetched. */
const NAMESPACES = [
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/2000/xmlns/',
  'http://www.w3.org/1998/Math/MathML',
];
const CONFIGURED = [config.CHROME_STORE_URL, config.REPO_URL].filter(Boolean);
/** The only places a key may go: the three providers' own addresses. */
const PROVIDER_ORIGINS = Object.values(PROVIDERS).map((p) => p.origin);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('the built extension', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(root, 'scripts/build-web.mjs'), 'extension'], { cwd: root, stdio: 'pipe' });
  }, 60_000);

  it('has everything "Load unpacked" needs', () => {
    for (const f of ['manifest.json', 'content.js', 'content.css', 'popup.html', 'popup.js', 'popup.css', 'options.html', 'options.js', 'options.css', 'background.js']) {
      expect(existsSync(join(dist, f)), f).toBe(true);
    }
    const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    for (const icon of Object.values<string>(manifest.icons)) expect(existsSync(join(dist, icon)), icon).toBe(true);
    for (const icon of Object.values<string>(manifest.action.default_icon)) expect(existsSync(join(dist, icon)), icon).toBe(true);
  });

  it('writes real PNG icons at the declared sizes', () => {
    for (const size of [16, 32, 48, 128]) {
      const png = readFileSync(join(dist, `icons/icon-${size}.png`));
      expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
  });

  it('names no outside URL except the three chat sites, the three providers, the configured constants and XML namespaces', () => {
    const offenders: string[] = [];
    for (const file of files(dist).filter((f) => /\.(html|css|js|json|svg)$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/https?:\/\/[^\s"'`)<>\\]*/g)) {
        const url = m[0];
        const allowed =
          NAMESPACES.some((ns) => url.startsWith(ns)) ||
          CONFIGURED.some((c) => url.startsWith(c)) ||
          PROVIDER_ORIGINS.some((o) => url.startsWith(o)) ||
          HOSTS.includes(url);
        if (!allowed) offenders.push(`${relative(root, file)}: ${url}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('calls the network only from the background worker, and only the three providers', () => {
    for (const file of ['content.js', 'popup.js', 'options.js']) {
      const code = readFileSync(join(dist, file), 'utf8');
      expect(code, file).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
    }
    const worker = readFileSync(join(dist, 'background.js'), 'utf8');
    expect(worker).not.toMatch(/XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
    const urls = [...worker.matchAll(/https?:\/\/[^\s"'`)<>\\]*/g)].map((m) => m[0]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(PROVIDER_ORIGINS.some((o) => url.startsWith(o)), url).toBe(true);
  });

  it('ships the manifest as written: the providers are optional permissions, asked for when a key is saved', () => {
    const built = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    const source = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8'));
    expect(built).toEqual(source);
    expect(built.host_permissions).toEqual(HOSTS);
    expect(built.optional_host_permissions).toEqual(PROVIDER_ORIGINS.map((o) => `${o}/*`));
    expect(built.content_security_policy.extension_pages).toContain(`connect-src ${PROVIDER_ORIGINS.join(' ')};`);
    expect(built.background).toEqual({ service_worker: 'background.js' });
    expect(built.options_ui).toEqual({ page: 'options.html', open_in_tab: true });
  });
});

describe('the manifest', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8'));

  it('is MV3, version 0.1.0, named Deslop', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.name).toBe('Deslop');
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it('asks for storage and the three chat sites up front, and nothing else', () => {
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(HOSTS);
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toEqual(PROVIDER_ORIGINS.map((o) => `${o}/*`));
    expect(manifest.background).toEqual({ service_worker: 'background.js' });
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.content_scripts).toHaveLength(1);
    expect(manifest.content_scripts[0].matches).toEqual(HOSTS);
  });

  it('has a strict extension-page CSP that allows connections only to the three providers', () => {
    const csp: string = manifest.content_security_policy.extension_pages;
    const directives = new Map(
      csp.split(';').map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name!, values.join(' ')] as const;
      }),
    );
    expect(directives.get('default-src')).toBe("'none'");
    expect(directives.get('script-src')).toBe("'self'");
    expect(directives.get('connect-src')).toBe(PROVIDER_ORIGINS.join(' '));
    expect(directives.get('object-src')).toBe("'none'");
  });

  it.each(['popup.html', 'options.html'])('%s has no inline scripts, styles or handlers', (page) => {
    const html = readFileSync(join(root, 'extension', page), 'utf8');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style[\s>]/);
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).not.toMatch(/\son[a-z]+="/);
  });
});

describe('the store listing copy', () => {
  const listing = readFileSync(join(root, 'extension/store/listing.md'), 'utf8');
  const section = (name: string) => {
    const m = new RegExp(`## ${name}\\n\\n([\\s\\S]*?)\\n## `).exec(listing);
    if (!m) throw new Error(`No "${name}" section`);
    return m[1]!.trim();
  };

  it('fits the store limits', () => {
    expect(section('Name').length).toBeLessThanOrEqual(75);
    expect(section('Short description').length).toBeLessThanOrEqual(132);
  });

  it('scores clean with the engine, and has no em dashes', () => {
    const result = lint(listing, { maskBlockquotes: false });
    expect(result.findings.map((f) => `${f.label}: ${f.text}`)).toEqual([]);
    expect(result.score.band).toBe('clean');
    expect(listing).not.toMatch(/—/);
  });

  it('never promises to get past AI detectors', () => {
    expect(listing).not.toMatch(/undetectable|bypass|beat (the )?(ai )?detector|pass (an |any )?ai detector/i);
  });
});

describe('user-facing strings in the extension', () => {
  it('pill, popup and notice copy is free of the patterns it flags', () => {
    const sources = ['extension/src/content.ts', 'extension/src/ui.ts', 'extension/src/popup.ts', 'extension/src/options.ts', 'extension/src/rewrite.ts'].map((f) =>
      readFileSync(join(root, f), 'utf8'),
    );
    const strings = sources
      .flatMap((s) => [...s.matchAll(/(?:message|confirm|show|textContent =|CONFIRM_QUESTION =|UNREADABLE =|NO_QUESTIONS =|ANSWERS_NOTE =|COPY_NOTE =)\(?\s*\n?\s*(['"`])([^'"`]{12,})\1/g)])
      .map((m) => m[2]!);
    const html = ['popup.html', 'options.html']
      .map((f) => readFileSync(join(root, 'extension', f), 'utf8'))
      .join('\n')
      .replace(/<svg[\s\S]*?<\/svg>/g, '')
      .replace(/<[^>]+>/g, '\n');
    const copy = [...strings, html].join('\n\n');
    expect(strings.length).toBeGreaterThan(5);
    expect(lint(copy).findings.map((f) => `${f.label}: ${f.text}`)).toEqual([]);
    expect(copy).not.toMatch(/—/);
  });
});
