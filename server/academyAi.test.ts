import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAcademyAiConfig } from './academyAi.ts';

const CONFIG_KEYS = [
  'ACADEMY_AI_PROVIDER',
  'ACADEMY_AI_ENDPOINT',
  'ACADEMY_AI_MODEL',
  'ACADEMY_AI_API_KEY',
  'AI_PROVIDER',
  'AI_MODEL',
  'AI_API_KEY',
  'GEMINI_API_KEY',
] as const;

function withEnv(values: Partial<Record<(typeof CONFIG_KEYS)[number], string>>, run: () => void): void {
  const saved = new Map<string, string | undefined>();
  for (const key of CONFIG_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const key of CONFIG_KEYS) {
      const previous = saved.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  }
}

test('Academy preview never reuses Gemini-only credentials for a selected custom provider', () => {
  withEnv({ AI_PROVIDER: 'openai', GEMINI_API_KEY: 'gemini-only-secret' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, false);
    assert.equal(config.provider, 'openai_compatible');
    assert.equal(config.apiKey, null);
  });

  withEnv({ ACADEMY_AI_PROVIDER: 'anthropic', GEMINI_API_KEY: 'gemini-only-secret' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, false);
    assert.equal(config.provider, 'anthropic');
    assert.equal(config.apiKey, null);
  });

  withEnv({ ACADEMY_AI_ENDPOINT: 'https://ai.example.test/v1/chat/completions', GEMINI_API_KEY: 'gemini-only-secret' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, false);
    assert.equal(config.provider, null);
    assert.equal(config.diagnosticCode, 'MISSING_PROVIDER');
    assert.equal(config.apiKey, null);
  });
});

test('Academy preview accepts credentials explicitly matched to their selected provider and explicit model', () => {
  withEnv({ AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini-explicit', AI_API_KEY: 'openai-key' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, true);
    assert.equal(config.provider, 'openai_compatible');
    assert.equal(config.model, 'gpt-4o-mini-explicit');
    assert.equal(config.apiKey, 'openai-key');
  });

  withEnv({ ACADEMY_AI_PROVIDER: 'gemini', ACADEMY_AI_MODEL: 'gemini-explicit-model', GEMINI_API_KEY: 'gemini-key' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, true);
    assert.equal(config.provider, 'gemini');
    assert.equal(config.model, 'gemini-explicit-model');
    assert.equal(config.apiKey, 'gemini-key');
  });
});

test('Academy preview refuses unconfigured model defaults instead of falling back to gemini-helium', () => {
  withEnv({ ACADEMY_AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'gemini-key' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, false);
    assert.equal(config.model, null);
    assert.equal(config.diagnosticCode, 'MISSING_MODEL');
  });

  withEnv({ AI_PROVIDER: 'openai', AI_API_KEY: 'openai-key' }, () => {
    const config = resolveAcademyAiConfig();
    assert.equal(config.configured, false);
    assert.equal(config.model, null);
    assert.equal(config.diagnosticCode, 'MISSING_MODEL');
  });
});
