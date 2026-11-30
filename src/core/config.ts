import type {
  Config,
  FeedbackConfig,
  FixConfig,
  Preset,
  ProviderName,
  Rule,
  RuleSetting,
  Severity,
  SeveritySetting,
} from './types.js';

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

const CONFIG_KEYS = ['$schema', 'extends', 'lang', 'rules', 'score', 'ignore', 'overrides', 'plugins', 'fix', 'feedback'];

export const PROVIDER_NAMES: readonly ProviderName[] = ['openai', 'anthropic', 'gemini', 'openai-compatible'];
const FIX_KEYS = ['provider', 'model', 'baseUrl', 'apiKeyEnv', 'mode'];
const FEEDBACK_KEYS = ['enabled', 'path'];
/** Shapes of real API keys, so a key pasted where a variable name belongs is caught. */
function looksLikeKey(value: string): boolean {
  if (/^(?:sk-|sk_|AIza|xai-|gsk_|ghp_|key-)/.test(value)) return true;
  // Long mixed-case strings with digits are keys; variable names are short or upper case.
  return value.length >= 24 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
}
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const typeName = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value === 'object' ? 'an object' : typeof value;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkStrings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v.trim() === '')) {
    throw new ConfigError(`"${where}" must be a list of non-empty strings, got ${typeName(value)}.`);
  }
  return value as string[];
}

function checkRules(value: unknown, where: string, preset: Preset | undefined, registry: readonly Rule[]) {
  if (!isPlainObject(value)) throw new ConfigError(`"${where}" must be an object, got ${typeName(value)}.`);
  // resolveRules names the unknown rule or the bad severity.
  resolveRules({ extends: preset, rules: value as Record<string, RuleSetting> }, registry);
  return value as Record<string, RuleSetting>;
}

/**
 * Check a parsed config file and return it typed. Throws ConfigError with one
 * plain sentence on the first problem: an unknown key, a wrong type, an
 * unknown rule id or preset, or a bad severity. `registry` must include any
 * plugin rules so their ids are accepted.
 */
export function validateConfig(raw: unknown, registry: readonly Rule[]): Config {
  if (!isPlainObject(raw)) throw new ConfigError(`The config must be an object, got ${typeName(raw)}.`);
  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.includes(key)) {
      throw new ConfigError(`Unknown key "${key}"; allowed keys are ${CONFIG_KEYS.slice(1).map((k) => `"${k}"`).join(', ')}.`);
    }
  }
  const config: Config = {};
  if (raw.extends !== undefined) {
    if (typeof raw.extends !== 'string' || !PRESETS.includes(raw.extends)) {
      throw new ConfigError(
        `Unknown preset ${JSON.stringify(raw.extends)}; use one of ${PRESETS.map((p) => `"${p}"`).join(', ')}.`,
      );
    }
    config.extends = raw.extends as Preset;
  }
  if (raw.lang !== undefined) {
    if (typeof raw.lang !== 'string' || !/^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(raw.lang)) {
      throw new ConfigError(`"lang" must be a language code such as "en", got ${JSON.stringify(raw.lang)}.`);
    }
    config.lang = raw.lang;
  }
  if (raw.rules !== undefined) config.rules = checkRules(raw.rules, 'rules', config.extends, registry);
  if (raw.score !== undefined) {
    if (!isPlainObject(raw.score)) throw new ConfigError(`"score" must be an object, got ${typeName(raw.score)}.`);
    for (const key of Object.keys(raw.score)) {
      if (key !== 'max') throw new ConfigError(`Unknown key "score.${key}"; the only one is "max".`);
    }
    const max = raw.score.max;
    if (max !== undefined && (typeof max !== 'number' || !Number.isInteger(max) || max < 0 || max > 100)) {
      throw new ConfigError(`"score.max" must be a whole number from 0 to 100, got ${JSON.stringify(max)}.`);
    }
    config.score = max === undefined ? {} : { max };
  }
  if (raw.ignore !== undefined) config.ignore = checkStrings(raw.ignore, 'ignore');
  if (raw.plugins !== undefined) config.plugins = checkStrings(raw.plugins, 'plugins');
  if (raw.overrides !== undefined) {
    if (!Array.isArray(raw.overrides)) {
      throw new ConfigError(`"overrides" must be a list, got ${typeName(raw.overrides)}.`);
    }
    config.overrides = raw.overrides.map((entry: unknown, i) => {
      const where = `overrides[${i}]`;
      if (!isPlainObject(entry)) throw new ConfigError(`"${where}" must be an object, got ${typeName(entry)}.`);
      for (const key of Object.keys(entry)) {
        if (key !== 'files' && key !== 'rules') {
          throw new ConfigError(`Unknown key "${where}.${key}"; use "files" and "rules".`);
        }
      }
      if (entry.files === undefined || entry.rules === undefined) {
        throw new ConfigError(`"${where}" needs both "files" and "rules".`);
      }
      return {
        files: checkStrings(entry.files, `${where}.files`),
        rules: checkRules(entry.rules, `${where}.rules`, config.extends, registry),
      };
    });
  }
  if (raw.fix !== undefined) config.fix = checkFix(raw.fix);
  if (raw.feedback !== undefined) config.feedback = checkFeedback(raw.feedback);
  return config;
}

function checkKeys(value: Record<string, unknown>, section: string, allowed: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new ConfigError(`Unknown key "${section}.${key}"; allowed keys are ${allowed.map((k) => `"${k}"`).join(', ')}.`);
    }
  }
}

function checkString(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigError(`"${where}" must be a non-empty string, got ${typeName(value)}.`);
  }
  return value;
}

function checkFix(raw: unknown): FixConfig {
  if (!isPlainObject(raw)) throw new ConfigError(`"fix" must be an object, got ${typeName(raw)}.`);
  checkKeys(raw, 'fix', FIX_KEYS);
  const fix: FixConfig = {};
  if (raw.provider !== undefined) {
    if (typeof raw.provider !== 'string' || !PROVIDER_NAMES.includes(raw.provider as ProviderName)) {
      throw new ConfigError(
        `Unknown provider ${JSON.stringify(raw.provider)} in "fix.provider"; use one of ${PROVIDER_NAMES.map((p) => `"${p}"`).join(', ')}.`,
      );
    }
    fix.provider = raw.provider as ProviderName;
  }
  if (raw.model !== undefined) fix.model = checkString(raw.model, 'fix.model');
  if (raw.baseUrl !== undefined) {
    const url = checkString(raw.baseUrl, 'fix.baseUrl');
    if (!/^https?:\/\/[^\s]+$/.test(url)) {
      throw new ConfigError(`"fix.baseUrl" must be an http(s) URL, got ${JSON.stringify(url)}.`);
    }
    fix.baseUrl = url;
  }
  if (raw.apiKeyEnv !== undefined) {
    // Never echo the value back: it may be a real key.
    if (typeof raw.apiKeyEnv !== 'string' || looksLikeKey(raw.apiKeyEnv) || !ENV_NAME.test(raw.apiKeyEnv)) {
      throw new ConfigError(
        '"fix.apiKeyEnv" must be the NAME of an environment variable, such as "ANTHROPIC_API_KEY", never the key itself. ' +
          'Put the key in that variable and its name here.',
      );
    }
    fix.apiKeyEnv = raw.apiKeyEnv;
  }
  if (raw.mode !== undefined) {
    if (raw.mode !== 'spans' && raw.mode !== 'full') {
      throw new ConfigError(`"fix.mode" must be "spans" or "full", got ${JSON.stringify(raw.mode)}.`);
    }
    fix.mode = raw.mode;
  }
  return fix;
}

function checkFeedback(raw: unknown): FeedbackConfig {
  if (!isPlainObject(raw)) throw new ConfigError(`"feedback" must be an object, got ${typeName(raw)}.`);
  checkKeys(raw, 'feedback', FEEDBACK_KEYS);
  const feedback: FeedbackConfig = {};
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') {
      throw new ConfigError(`"feedback.enabled" must be true or false, got ${JSON.stringify(raw.enabled)}.`);
    }
    feedback.enabled = raw.enabled;
  }
  if (raw.path !== undefined) feedback.path = checkString(raw.path, 'feedback.path');
  return feedback;
}
