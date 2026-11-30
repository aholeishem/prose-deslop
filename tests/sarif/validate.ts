/**
 * Hand-written checks for the parts of the SARIF 2.1.0 schema this tool uses.
 * Required properties and enums follow the official schema
 * (oasis-tcs/sarif-spec, sarif-2.1/schema/sarif-schema-2.1.0.json):
 * root needs version + runs, run needs tool, tool needs driver, toolComponent
 * needs name, reportingDescriptor needs id, result needs message, message
 * needs text or id, physicalLocation needs address or artifactLocation, region
 * needs startLine, charOffset or byteOffset, fix needs artifactChanges,
 * artifactChange needs artifactLocation + replacements, replacement needs
 * deletedRegion, multiformatMessageString needs text.
 */

type Json = Record<string, unknown>;

const LEVELS = ['none', 'note', 'warning', 'error'];
const COLUMN_KINDS = ['utf16CodeUnits', 'unicodeCodePoints'];
// RFC 3986 uri-reference characters (no spaces, no raw non-ASCII, % only as an escape).
const URI_REFERENCE = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/?#[\]]|%[0-9A-F]{2})*$/;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateSarif(log: unknown): string[] {
  const errors: string[] = [];
  const need = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg);
  };
  const positiveInt = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 1);
  const nonNegInt = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 0);

  const mfms = (v: unknown, where: string) => need(isObject(v) && typeof v.text === 'string', `${where}: needs text`);
  const message = (v: unknown, where: string) =>
    need(isObject(v) && (typeof v.text === 'string' || typeof v.id === 'string'), `${where}: needs text or id`);
  const artifactLocation = (v: unknown, where: string) => {
    if (!isObject(v)) return errors.push(`${where}: not an object`);
    if (v.uri !== undefined) need(typeof v.uri === 'string' && URI_REFERENCE.test(v.uri), `${where}.uri: not a uri-reference: ${String(v.uri)}`);
    need(nonNegInt(v.index), `${where}.index`);
  };
  const region = (v: unknown, where: string) => {
    if (!isObject(v)) return errors.push(`${where}: not an object`);
    need(v.startLine !== undefined || v.charOffset !== undefined || v.byteOffset !== undefined, `${where}: needs startLine, charOffset or byteOffset`);
    for (const k of ['startLine', 'startColumn', 'endLine', 'endColumn']) need(positiveInt(v[k]), `${where}.${k} must be >= 1`);
    for (const k of ['charOffset', 'charLength']) need(nonNegInt(v[k]), `${where}.${k} must be >= 0`);
    if (typeof v.startLine === 'number' && typeof v.endLine === 'number') need(v.endLine >= v.startLine, `${where}: endLine before startLine`);
  };
  const location = (v: unknown, where: string) => {
    if (!isObject(v)) return errors.push(`${where}: not an object`);
    if (v.message !== undefined) message(v.message, `${where}.message`);
    if (v.physicalLocation !== undefined) {
      const p = v.physicalLocation;
      if (!isObject(p)) return errors.push(`${where}.physicalLocation: not an object`);
      need(p.address !== undefined || p.artifactLocation !== undefined, `${where}.physicalLocation: needs address or artifactLocation`);
      if (p.artifactLocation !== undefined) artifactLocation(p.artifactLocation, `${where}.physicalLocation.artifactLocation`);
      if (p.region !== undefined) region(p.region, `${where}.physicalLocation.region`);
    }
  };

  if (!isObject(log)) return ['root: not an object'];
  need(log.version === '2.1.0', 'root.version must be "2.1.0"');
  need(Array.isArray(log.runs), 'root.runs must be an array');
  if (log.$schema !== undefined) need(typeof log.$schema === 'string', 'root.$schema');
  for (const [ri, run] of ((log.runs as unknown[]) ?? []).entries()) {
    const w = `runs[${ri}]`;
    if (!isObject(run)) {
      errors.push(`${w}: not an object`);
      continue;
    }
    if (run.columnKind !== undefined) need(COLUMN_KINDS.includes(run.columnKind as string), `${w}.columnKind`);
    const tool = run.tool;
    if (!isObject(tool) || !isObject(tool.driver)) {
      errors.push(`${w}.tool.driver required`);
      continue;
    }
    const driver = tool.driver;
    need(typeof driver.name === 'string', `${w}.tool.driver.name required`);
    if (driver.informationUri !== undefined) need(typeof driver.informationUri === 'string', `${w}.tool.driver.informationUri`);
    const rules = (driver.rules as unknown[]) ?? [];
    need(Array.isArray(rules), `${w}.tool.driver.rules must be an array`);
    for (const [i, rule] of rules.entries()) {
      const rw = `${w}.tool.driver.rules[${i}]`;
      if (!isObject(rule)) {
        errors.push(`${rw}: not an object`);
        continue;
      }
      need(typeof rule.id === 'string', `${rw}.id required`);
      for (const k of ['shortDescription', 'fullDescription', 'help']) if (rule[k] !== undefined) mfms(rule[k], `${rw}.${k}`);
      const dc = rule.defaultConfiguration;
      if (dc !== undefined) need(isObject(dc) && (dc.level === undefined || LEVELS.includes(dc.level as string)), `${rw}.defaultConfiguration.level`);
    }
    if (run.artifacts !== undefined) {
      for (const [i, a] of (run.artifacts as unknown[]).entries()) {
        if (isObject(a) && a.location !== undefined) artifactLocation(a.location, `${w}.artifacts[${i}].location`);
      }
    }
    for (const [i, result] of ((run.results as unknown[]) ?? []).entries()) {
      const rw = `${w}.results[${i}]`;
      if (!isObject(result)) {
        errors.push(`${rw}: not an object`);
        continue;
      }
      message(result.message, `${rw}.message`);
      if (result.level !== undefined) need(LEVELS.includes(result.level as string), `${rw}.level`);
      if (result.ruleIndex !== undefined) {
        need(nonNegInt(result.ruleIndex) && (result.ruleIndex as number) < rules.length, `${rw}.ruleIndex out of range`);
        const r = rules[result.ruleIndex as number];
        need(isObject(r) && r.id === result.ruleId, `${rw}.ruleIndex points at another rule`);
      }
      for (const key of ['locations', 'relatedLocations'] as const) {
        if (result[key] === undefined) continue;
        need(Array.isArray(result[key]), `${rw}.${key} must be an array`);
        for (const [li, loc] of (result[key] as unknown[]).entries()) location(loc, `${rw}.${key}[${li}]`);
      }
      if (result.partialFingerprints !== undefined) {
        const pf = result.partialFingerprints;
        need(isObject(pf) && Object.values(pf).every((v) => typeof v === 'string'), `${rw}.partialFingerprints values must be strings`);
      }
      for (const [fi, fix] of ((result.fixes as unknown[]) ?? []).entries()) {
        const fw = `${rw}.fixes[${fi}]`;
        if (!isObject(fix) || !Array.isArray(fix.artifactChanges)) {
          errors.push(`${fw}.artifactChanges required`);
          continue;
        }
        if (fix.description !== undefined) message(fix.description, `${fw}.description`);
        for (const [ci, change] of fix.artifactChanges.entries()) {
          const cw = `${fw}.artifactChanges[${ci}]`;
          if (!isObject(change) || !Array.isArray(change.replacements) || change.artifactLocation === undefined) {
            errors.push(`${cw}: needs artifactLocation and replacements`);
            continue;
          }
          artifactLocation(change.artifactLocation, `${cw}.artifactLocation`);
          for (const [pi, rep] of change.replacements.entries()) {
            if (!isObject(rep) || rep.deletedRegion === undefined) errors.push(`${cw}.replacements[${pi}].deletedRegion required`);
            else region(rep.deletedRegion, `${cw}.replacements[${pi}].deletedRegion`);
          }
        }
      }
    }
  }
  return errors;
}
