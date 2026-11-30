import type { Config, Rule, Severity, SeveritySetting } from './types.js';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export interface ActiveRule {
  rule: Rule;
  severity: Severity;
  options: Record<string, unknown>;
}

const PRESETS = ['recommended', 'strict', 'all', 'none'];
const SEVERITIES = ['error', 'warn', 'off'];

function checkSeverity(value: unknown, ruleId: string): SeveritySetting {
  if (typeof value !== 'string' || !SEVERITIES.includes(value)) {
    throw new ConfigError(
      `Rule "${ruleId}" has an invalid severity ${JSON.stringify(value)}; use "error", "warn" or "off".`,
    );
  }
  return value as SeveritySetting;
}

/** Turn a config into the list of rules to run, with their severity and merged options. */
export function resolveRules(config: Config, registry: readonly Rule[]): ActiveRule[] {
  const preset = config.extends ?? 'recommended';
  if (!PRESETS.includes(preset)) {
    throw new ConfigError(
      `Unknown preset "${String(preset)}"; use one of ${PRESETS.map((p) => `"${p}"`).join(', ')}.`,
    );
  }
  const byId = new Map(registry.map((rule) => [rule.meta.id, rule]));
  const settings = new Map<string, { severity: SeveritySetting; options?: Record<string, unknown> }>();
  for (const rule of registry) {
    let severity: SeveritySetting = rule.meta.defaultSeverity;
    if (preset === 'none') severity = 'off';
    else if ((preset === 'strict' || preset === 'all') && severity === 'off') severity = 'warn';
    settings.set(rule.meta.id, { severity });
  }

  for (const [id, setting] of Object.entries(config.rules ?? {})) {
    if (!byId.has(id)) throw new ConfigError(`Unknown rule "${id}" in config.`);
    if (Array.isArray(setting)) {
      const [severity, options] = setting;
      if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
        throw new ConfigError(`Rule "${id}" options must be an object.`);
      }
      settings.set(id, { severity: checkSeverity(severity, id), options });
    } else {
      settings.set(id, { severity: checkSeverity(setting, id) });
    }
  }

  const active: ActiveRule[] = [];
  for (const rule of registry) {
    const setting = settings.get(rule.meta.id)!;
    if (setting.severity === 'off') continue;
    active.push({
      rule,
      severity: setting.severity,
      options: { ...(rule.meta.defaultOptions as Record<string, unknown>), ...setting.options },
    });
  }
  return active;
}
