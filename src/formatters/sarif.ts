import { builtinRules } from '../rules/index.js';
import type { Finding, LintResult, Rule, Span } from '../core/types.js';

/**
 * SARIF 2.1.0 output, for GitHub code scanning and other SARIF viewers.
 *
 * Pure: no file system, no network. Line and column numbers are 1-based and
 * counted in UTF-16 code units, which the run declares with `columnKind`.
 * End columns point one past the last character, as SARIF specifies.
 */

export const SARIF_VERSION = '2.1.0';
export const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json';
/** The artifact uri used for text read from stdin, which has no path. */
export const STDIN_URI = 'stdin';
/** Key of the fingerprint in `partialFingerprints`. Bump the suffix if the hash input ever changes. */
export const FINGERPRINT_KEY = 'proseDeslopMatch/v1';

export interface SarifOptions {
  tool: { name: string; version: string };
  /** Link to the project, once one exists. Left out of the output when not given. */
  informationUri?: string;
  /** Plugin rules, described alongside the built-ins. */
  rules?: readonly Rule[];
  /**
   * The text of each result, in the same order as `results`. Needed for
   * line and column numbers of the second and later passages of an
   * aggregated finding, and of fixes. Without it those regions carry only
   * `charOffset`/`charLength`, which is still valid SARIF.
   */
  sources?: readonly (string | undefined)[];
}

type Level = 'error' | 'warning';

interface SarifRegion {
  startLine?: number;
  startColumn?: number;
  endLine?: number;
  endColumn?: number;
  charOffset: number;
  charLength: number;
}

interface SarifLocation {
  id?: number;
  physicalLocation: { artifactLocation: { uri: string; index: number }; region: SarifRegion };
  message?: { text: string };
}

export interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: Level;
  message: { text: string };
  locations: SarifLocation[];
  relatedLocations?: SarifLocation[];
  partialFingerprints: Record<string, string>;
  fixes?: {
    description: { text: string };
    artifactChanges: {
      artifactLocation: { uri: string; index: number };
      replacements: { deletedRegion: SarifRegion; insertedContent: { text: string } }[];
    }[];
  }[];
  properties: { category: string; label: string; summary?: string };
}

export interface SarifReportingDescriptor {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string };
  defaultConfiguration: { enabled: boolean; level: Level | 'none' };
  properties: { category: string; fixable?: boolean; weight?: number };
}

export interface SarifLog {
  $schema: string;
  version: typeof SARIF_VERSION;
  runs: [
    {
      tool: {
        driver: {
          name: string;
          version: string;
          semanticVersion: string;
          informationUri?: string;
          rules: SarifReportingDescriptor[];
        };
      };
      columnKind: 'utf16CodeUnits';
      artifacts: { location: { uri: string }; length?: number; properties: FileScore }[];
      results: SarifResult[];
      properties: { scores: FileScore[] };
    },
  ];
}

export interface FileScore {
  uri: string;
  score: number;
  band: string;
  lowConfidence: boolean;
  wordCount: number;
}

/** Characters RFC 3986 allows unescaped in a path segment. */
const SEGMENT_SAFE = /[A-Za-z0-9\-._~!$&'()*+,;=:@]/;

function encodeSegment(segment: string): string {
  let out = '';
  for (const ch of segment) {
    if (SEGMENT_SAFE.test(ch)) out += ch;
    else for (const byte of new TextEncoder().encode(ch)) out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * Turn a file path into a SARIF artifact uri: forward slashes, each segment
 * percent-encoded. Relative paths stay relative (code scanning resolves them
 * against the repository root); absolute ones become file:// uris.
 */
export function toArtifactUri(filePath: string | undefined | null): string {
  if (filePath === undefined || filePath === null) return STDIN_URI;
  let p = filePath.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):\//.exec(p);
  if (drive) return `file:///${drive[1]}:/${p.slice(3).split('/').map(encodeSegment).join('/')}`;
  if (p.startsWith('/')) return `file://${p.split('/').map(encodeSegment).join('/')}`;
  while (p.startsWith('./')) p = p.slice(2);
  // A first segment with a colon would read as a uri scheme.
  const segments = p.split('/').map(encodeSegment);
  if (segments[0]!.includes(':')) segments[0] = segments[0]!.replace(/:/g, '%3A');
  return segments.join('/');
}

/** Lowercase, whitespace collapsed: so a reflowed paragraph keeps its fingerprints. */
export function normaliseMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** cyrb53-style 53-bit hash, as 14 hex digits. Pure JS so the formatter runs anywhere. */
export function hash53(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

/**
 * The text a fingerprint is built from. Aggregated findings (a count over the
 * whole file, such as em dash density) occur once per rule per file, so the
 * rule id alone identifies them; their first passage would change as the
 * text is edited.
 */
function fingerprintInput(f: Finding): string {
  return f.spans && f.spans.length > 0 ? `${f.ruleId}\u0000*` : `${f.ruleId}\u0000${normaliseMatch(f.text)}`;
}

class Positions {
  private readonly starts: number[] = [0];
  constructor(text: string) {
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
  }
  at(offset: number): { line: number; column: number } {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - this.starts[lo]! + 1 };
  }
}

function region(span: Span, positions: Positions | undefined): SarifRegion {
  const r: SarifRegion = { charOffset: span.start, charLength: span.end - span.start };
  if (!positions) return r;
  const from = positions.at(span.start);
  const to = positions.at(span.end);
  return { startLine: from.line, startColumn: from.column, endLine: to.line, endColumn: to.column, ...r };
}

function levelOf(severity: string): Level {
  return severity === 'error' ? 'error' : 'warning';
}

function describeRule(rule: Rule): SarifReportingDescriptor {
  const m = rule.meta;
  return {
    id: m.id,
    name: m.id,
    shortDescription: { text: m.label },
    fullDescription: { text: m.description },
    help: { text: m.explanation },
    defaultConfiguration:
      m.defaultSeverity === 'off' ? { enabled: false, level: 'none' } : { enabled: true, level: levelOf(m.defaultSeverity) },
    properties: { category: m.category, fixable: m.fixable, weight: m.weight },
  };
}

/** A rule seen only through its findings (a plugin the caller did not pass in). */
function describeFromFinding(f: Finding): SarifReportingDescriptor {
  return {
    id: f.ruleId,
    name: f.ruleId,
    shortDescription: { text: f.label },
    fullDescription: { text: f.label },
    help: { text: f.explanation },
    defaultConfiguration: { enabled: true, level: levelOf(f.severity) },
    properties: { category: f.category },
  };
}

function messageOf(f: Finding): string {
  const detail = f.summary ?? f.message;
  return detail ? `${f.label}: ${detail}. ${f.explanation}` : `${f.label}. ${f.explanation}`;
}

export function toSarif(results: readonly LintResult[], options: SarifOptions): SarifLog {
  const descriptors: SarifReportingDescriptor[] = [];
  const indexById = new Map<string, number>();
  for (const rule of [...builtinRules, ...(options.rules ?? [])]) {
    if (indexById.has(rule.meta.id)) continue;
    indexById.set(rule.meta.id, descriptors.length);
    descriptors.push(describeRule(rule));
  }
  for (const r of results) {
    for (const f of r.findings) {
      if (indexById.has(f.ruleId)) continue;
      indexById.set(f.ruleId, descriptors.length);
      descriptors.push(describeFromFinding(f));
    }
  }

  const scores: FileScore[] = [];
  const artifacts: SarifLog['runs'][0]['artifacts'] = [];
  const sarifResults: SarifResult[] = [];

  results.forEach((r, fileIndex) => {
    const uri = toArtifactUri(r.filePath);
    const source = options.sources?.[fileIndex];
    const positions = source === undefined ? undefined : new Positions(source);
    const fileScore: FileScore = {
      uri,
      score: r.score.value,
      band: r.score.band,
      lowConfidence: r.score.lowConfidence,
      wordCount: r.wordCount,
    };
    scores.push(fileScore);
    const artifact: SarifLog['runs'][0]['artifacts'][0] = { location: { uri }, properties: fileScore };
    if (source !== undefined) artifact.length = source.length;
    artifacts.push(artifact);
    const artifactLocation = () => ({ uri, index: fileIndex });

    // Same rule and same normalised text twice in one file: number them in order.
    const seen = new Map<string, number>();
    for (const f of r.findings) {
      const key = hash53(fingerprintInput(f));
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);

      const first: SarifRegion = {
        startLine: f.line,
        startColumn: f.column,
        endLine: f.endLine,
        endColumn: f.endColumn,
        charOffset: f.start,
        charLength: f.end - f.start,
      };
      const result: SarifResult = {
        ruleId: f.ruleId,
        ruleIndex: indexById.get(f.ruleId)!,
        level: levelOf(f.severity),
        message: { text: messageOf(f) },
        locations: [{ physicalLocation: { artifactLocation: artifactLocation(), region: first } }],
        partialFingerprints: { [FINGERPRINT_KEY]: `${key}:${occurrence}` },
        properties: { category: f.category, label: f.label },
      };
      if (f.summary !== undefined) result.properties.summary = f.summary;

      if (f.spans && f.spans.length > 1) {
        // The finding's own range is the first passage; the rest are related.
        const rest = f.spans.filter((s) => s.start !== f.start || s.end !== f.end);
        if (rest.length > 0) {
          result.relatedLocations = rest.map((s, i) => ({
            id: i + 1,
            physicalLocation: { artifactLocation: artifactLocation(), region: region(s, positions) },
            message: { text: `Another ${f.label}` },
          }));
        }
      }

      if (f.fix) {
        const deletedRegion = region(f.fix, positions);
        result.fixes = [
          {
            description: { text: f.fix.text === '' ? `Remove the ${f.label}` : `Replace with "${f.fix.text}"` },
            artifactChanges: [
              { artifactLocation: { uri, index: fileIndex }, replacements: [{ deletedRegion, insertedContent: { text: f.fix.text } }] },
            ],
          },
        ];
      }
      sarifResults.push(result);
    }
  });

  const driver: SarifLog['runs'][0]['tool']['driver'] = {
    name: options.tool.name,
    version: options.tool.version,
    semanticVersion: options.tool.version,
    rules: descriptors,
  };
  if (options.informationUri) driver.informationUri = options.informationUri;

  return {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [{ tool: { driver }, columnKind: 'utf16CodeUnits', artifacts, results: sarifResults, properties: { scores } }],
  };
}

export function formatSarif(results: readonly LintResult[], options: SarifOptions): string {
  return `${JSON.stringify(toSarif(results, options), null, 2)}\n`;
}
