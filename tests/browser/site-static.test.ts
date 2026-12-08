import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as config from '../../src/browser/config.js';
import { lint } from '../../src/core/linter.js';

const root = resolve(import.meta.dirname, '../..');
const site = join(root, 'site');
const PAGES = ['index.html', 'teams.html'];

/** XML namespace identifiers: they look like URLs but are never fetched. */
const NAMESPACES = [
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/2000/xmlns/',
  'http://www.w3.org/1998/Math/MathML',
];
const CONFIGURED = [config.CHROME_STORE_URL, config.WAITLIST_FORM_ACTION, config.REPO_URL].filter(Boolean);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('the web page', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(root, 'scripts/build-web.mjs'), 'site'], { cwd: root, stdio: 'pipe' });
  }, 60_000);

  it('builds site/dist/app.js', () => {
    expect(existsSync(join(site, 'dist/app.js'))).toBe(true);
  });

  it('names no outside URL except the configured constants and XML namespaces', () => {
    const offenders: string[] = [];
    for (const file of files(site).filter((f) => /\.(html|css|js|ts|svg|json)$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/https?:\/\/[^\s"'`)<>\\]*/g)) {
        const url = m[0];
        const allowed = NAMESPACES.some((ns) => url.startsWith(ns)) || CONFIGURED.some((c) => url.startsWith(c));
        if (!allowed) offenders.push(`${relative(root, file)}: ${url}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('builds site/dist/teams.js', () => {
    expect(existsSync(join(site, 'dist/teams.js'))).toBe(true);
  });

  describe.each(PAGES)('%s', (page) => {
    const read = () => readFileSync(join(site, page), 'utf8');

    it('has a Content-Security-Policy that forbids every connection', () => {
      const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(read())?.[1];
      expect(csp).toBeDefined();
      const directives = new Map(
        csp!.split(';').map((d) => {
          const [name, ...values] = d.trim().split(/\s+/);
          return [name!, values.join(' ')] as const;
        }),
      );
      expect(directives.get('default-src')).toBe("'none'");
      expect(directives.get('connect-src')).toBe("'none'");
      expect(directives.get('script-src')).toBe("'self'");
      expect(directives.get('style-src')).toBe("'self'");
      const formAction = config.WAITLIST_FORM_ACTION ? new URL(config.WAITLIST_FORM_ACTION).origin : "'none'";
      expect(directives.get('form-action')).toBe(formAction);
    });

    it('loads no inline scripts or styles, so the policy holds', () => {
      const html = read();
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
      expect(html).not.toMatch(/<style[\s>]/);
      expect(html).not.toMatch(/\sstyle="/);
      expect(html).not.toMatch(/\son[a-z]+="/);
    });

    it('page copy is free of the patterns it warns about', () => {
      const html = read();
      // Quoted example output (<pre>) is the flagged text on purpose, not page copy.
      const body = html.slice(html.indexOf('<body')).replace(/<pre[\s\S]*?<\/pre>/g, '');
      const copy = body
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<option[\s\S]*?<\/option>/g, '')
        .replace(/<(br|\/p|\/h[1-6]|\/li|\/div|\/label|\/button|\/a|\/th|\/td)>/g, '$&\n\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n\s*/g, '\n\n');
      const result = lint(copy);
      expect(result.findings.map((f) => `${f.label}: ${f.text}`)).toEqual([]);
      expect(copy).not.toMatch(/—/);
    });

    it('links to the other page and tags its waitlist sign-ups', () => {
      const html = read();
      const other = page === 'index.html' ? 'teams.html' : './';
      expect(html).toContain(`href="${other}"`);
      const audience = page === 'index.html' ? 'writers' : 'teams';
      expect(html).toContain(`<input type="hidden" name="audience" value="${audience}">`);
    });
  });

  it('asks teams for role, team size and detector spend', () => {
    const html = readFileSync(join(site, 'teams.html'), 'utf8');
    for (const name of ['email', 'role', 'team_size', 'detector_spend']) expect(html).toContain(`name="${name}"`);
  });
});
