import { GoogleGenAI } from '@google/genai';
import type { ExplanationStyle } from '../src/lib/academy.ts';

export type AcademyAiProviderKind = 'openai_compatible' | 'anthropic' | 'gemini';

export interface ResolvedAcademyAiConfig {
  configured: boolean;
  provider: AcademyAiProviderKind | null;
  providerLabel: string;
  endpoint: string | null;
  model: string | null;
  apiKey: string | null;
  endpointWarning: string | null;
}

export type MentorMode =
  | 'explain'
  | 'step_by_step'
  | 'debug'
  | 'line_by_line'
  | 'hint'
  | 'review';

export interface AcademyAiReply {
  ok: boolean;
  isLiveAi: boolean;
  provider: string;
  model: string;
  text: string;
  tokensEstimated: number;
  statusNote?: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 18;
const userRequestLog = new Map<string, number[]>();

let cachedGeminiKey: string | null = null;
let cachedGeminiClient: GoogleGenAI | null = null;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  return false;
}

/** Strict SSRF validation for custom external AI endpoints */
export function validateExternalAiEndpoint(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'ACADEMY_AI_ENDPOINT is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'ACADEMY_AI_ENDPOINT must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'ACADEMY_AI_ENDPOINT must not embed credentials in the URL.' };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, reason: 'ACADEMY_AI_ENDPOINT cannot target loopback, private, or link-local addresses.' };
  }
  return { ok: true, url: parsed.toString() };
}

function normalizeProvider(raw: string | undefined): AcademyAiProviderKind | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'gemini' || v === 'google') return 'gemini';
  if (v === 'anthropic' || v === 'claude') return 'anthropic';
  if (
    v === 'openai' ||
    v === 'openai_compatible' ||
    v === 'openai-compatible' ||
    v === 'custom' ||
    v === 'openrouter' ||
    v === 'groq' ||
    v === 'deepseek'
  ) {
    return 'openai_compatible';
  }
  return null;
}

export function resolveAcademyAiConfig(): ResolvedAcademyAiConfig {
  const academyProviderRaw = process.env.ACADEMY_AI_PROVIDER?.trim();
  const academyEndpointRaw = process.env.ACADEMY_AI_ENDPOINT?.trim();
  const academyModel = process.env.ACADEMY_AI_MODEL?.trim();
  const academyKey = process.env.ACADEMY_AI_API_KEY?.trim();

  if (academyKey || academyProviderRaw || academyEndpointRaw) {
    const provider = normalizeProvider(academyProviderRaw) ?? (academyEndpointRaw ? 'openai_compatible' : 'gemini');
    if (academyKey && provider) {
      if (provider === 'openai_compatible') {
        const endpointCandidate = academyEndpointRaw || DEFAULT_OPENAI_ENDPOINT;
        const validated = validateExternalAiEndpoint(endpointCandidate);
        if (!validated.ok) {
          return {
            configured: false,
            provider,
            providerLabel: 'OpenAI-compatible (endpoint blocked)',
            endpoint: null,
            model: academyModel || null,
            apiKey: null,
            endpointWarning: validated.reason,
          };
        }
        return {
          configured: true,
          provider,
          providerLabel: academyProviderRaw || 'OpenAI-compatible',
          endpoint: validated.url,
          model: academyModel || 'gpt-4o-mini',
          apiKey: academyKey,
          endpointWarning: null,
        };
      }
      if (provider === 'anthropic') {
        const endpointCandidate = academyEndpointRaw || DEFAULT_ANTHROPIC_ENDPOINT;
        const validated = validateExternalAiEndpoint(endpointCandidate);
        if (!validated.ok) {
          return {
            configured: false,
            provider,
            providerLabel: 'Anthropic (endpoint blocked)',
            endpoint: null,
            model: academyModel || null,
            apiKey: null,
            endpointWarning: validated.reason,
          };
        }
        return {
          configured: true,
          provider,
          providerLabel: 'Anthropic',
          endpoint: validated.url,
          model: academyModel || 'claude-3-5-sonnet-latest',
          apiKey: academyKey,
          endpointWarning: null,
        };
      }
      return {
        configured: true,
        provider: 'gemini',
        providerLabel: 'Gemini',
        endpoint: null,
        model: academyModel || DEFAULT_GEMINI_MODEL,
        apiKey: academyKey,
        endpointWarning: null,
      };
    }
  }

  // Optional explicit reuse of existing server AI env vars (never hardcoded)
  const fallbackProvider = normalizeProvider(process.env.AI_PROVIDER);
  const fallbackKey = process.env.AI_API_KEY?.trim();
  const fallbackModel = process.env.AI_MODEL?.trim();
  if (fallbackProvider === 'gemini' && fallbackKey) {
    return {
      configured: true,
      provider: 'gemini',
      providerLabel: 'Gemini (shared server AI)',
      endpoint: null,
      model: fallbackModel || DEFAULT_GEMINI_MODEL,
      apiKey: fallbackKey,
      endpointWarning: null,
    };
  }
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return {
      configured: true,
      provider: 'gemini',
      providerLabel: 'Gemini (shared server AI)',
      endpoint: null,
      model: fallbackModel || DEFAULT_GEMINI_MODEL,
      apiKey: geminiKey,
      endpointWarning: null,
    };
  }

  return {
    configured: false,
    provider: null,
    providerLabel: 'Local Socratic Guide',
    endpoint: null,
    model: null,
    apiKey: null,
    endpointWarning: null,
  };
}

export function checkAcademyRateLimit(userId: string): boolean {
  const now = Date.now();
  const timestamps = (userRequestLog.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    userRequestLog.set(userId, timestamps);
    return false;
  }
  timestamps.push(now);
  userRequestLog.set(userId, timestamps);
  return true;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildTeacherSystemPrompt(mode: MentorMode, style: ExplanationStyle): string {
  const modeGuidance: Record<MentorMode, string> = {
    explain: 'Explain the concept clearly with intuition, core rules, and one concise runnable snippet.',
    step_by_step: 'Guide the learner step by step using numbered reasoning and end with one check-for-understanding question.',
    debug: 'Identify the likely root cause or misconception first, show how to inspect it, and propose a minimal fix.',
    line_by_line: 'Walk through the submitted code line by line explaining state changes, edge cases, and readability.',
    hint: 'Do NOT reveal the final solution. Give one graduated conceptual hint and ask a guiding Socratic question.',
    review: 'Review correctness, edge cases, readability, and architecture boundaries with constructive next steps.',
  };
  const styleGuidance: Record<ExplanationStyle, string> = {
    step_by_step: 'Use patient, sequential scaffolding.',
    visual_analogies: 'Include concise mental models and spatial/structural analogies.',
    concise_technical: 'Keep explanations crisp, precise, and technically dense.',
    code_first: 'Lead with clean minimal code before unpacking the theory.',
  };
  return [
    'You are the personal AI programming teacher inside THE ACADEMY at Draftwork NOCTURNE.',
    `Mode: ${mode}. ${modeGuidance[mode]}`,
    `Style: ${styleGuidance[style]}`,
    'Pedagogical rules:',
    '- Teach directly and accurately without filler or hype.',
    '- Never fabricate URLs, YouTube video IDs, benchmarks, or test execution results you did not observe.',
    '- Encourage learners to reason through edge cases and invariants.',
  ].join('\n');
}

function buildLocalSocraticFallback(params: {
  mode: MentorMode;
  prompt: string;
  code?: string;
  lessonTitle?: string | null;
  statusNote?: string;
}): AcademyAiReply {
  const { mode, prompt, code, lessonTitle, statusNote } = params;
  const ctxLine = lessonTitle ? `Lesson context: **${lessonTitle}**\n\n` : '';
  const codeLines = code
    ? code
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean)
    : [];

  let body = '';
  if (mode === 'line_by_line' && codeLines.length > 0) {
    const preview = codeLines.slice(0, 10).map((ln, idx) => `${idx + 1}. \`${ln}\` — trace what value or state changes here and check empty/null inputs.`);
    body = `${ctxLine}Local line-by-line study checklist:\n${preview.join('\n')}${codeLines.length > 10 ? `\n\n(${codeLines.length - 10} more lines omitted from local summary.)` : ''}`;
  } else if (mode === 'hint') {
    body = `${ctxLine}Socratic hint (local mode):\n1. Restate the expected input type and output contract for: "${prompt.slice(0, 180)}".\n2. Test one smallest edge case by hand first (empty collection, zero, or invalid value).\n3. Check whether your condition uses inclusive (\`>=\`) vs strict (\`>\`) bounds.`;
  } else if (mode === 'debug') {
    body = `${ctxLine}Debugging checklist (local mode):\n1. Print or trace the exact input before the failing line.\n2. Confirm types match expectations (e.g. string \`"12"\` vs integer \`12\`).\n3. Isolate the smallest reproducible input that still fails.\n4. Check loop boundaries and early returns.`;
  } else if (mode === 'review') {
    body = `${ctxLine}Code & architecture review checklist (local mode):\n- **Correctness**: Does it handle empty, zero, and malformed inputs?\n- **Boundaries**: Are pure rules separated from I/O and formatting?\n- **Clarity**: Can a teammate read each function name and immediately predict its return value?\n- **Tests**: Add one happy-path test and one boundary test.`;
  } else {
    body = `${ctxLine}Local Socratic guidance for your question ("${prompt.slice(0, 200)}"):\n\n1. **Core mental model**: Break the problem into Input → Rule/Invariant → Output before writing syntax.\n2. **Verify assumptions**: Write down the exact data types and one edge case that could break the naive path.\n3. **Practice step**: Try expressing the rule as a single pure function and trace two inputs manually.`;
  }

  return {
    ok: true,
    isLiveAi: false,
    provider: 'local-socratic-guide',
    model: 'deterministic-local',
    text: body,
    tokensEstimated: 0,
    statusNote:
      statusNote ??
      'Live AI teacher is not configured yet. Configure ACADEMY_AI_API_KEY (and optional ACADEMY_AI_PROVIDER / ACADEMY_AI_ENDPOINT / ACADEMY_AI_MODEL) in server environment secrets for personalized live LLM responses.',
  };
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  timeoutMs = 30_000,
): Promise<Response> {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  const first = await attempt();
  if (first.status === 502 || first.status === 503) {
    return attempt();
  }
  return first;
}

export async function runAcademyAi(params: {
  mode: MentorMode;
  style: ExplanationStyle;
  prompt: string;
  code?: string;
  lessonContext?: string | null;
  lessonTitle?: string | null;
  systemPrompt?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
}): Promise<AcademyAiReply> {
  const config = resolveAcademyAiConfig();
  if (!config.configured || !config.apiKey || !config.provider) {
    return buildLocalSocraticFallback({
      mode: params.mode,
      prompt: params.prompt,
      code: params.code,
      lessonTitle: params.lessonTitle,
      statusNote: config.endpointWarning ?? undefined,
    });
  }

  const systemInstruction = params.systemPrompt || buildTeacherSystemPrompt(params.mode, params.style);
  const parts: string[] = [];
  if (params.lessonContext) parts.push(`Current lesson context:\n${params.lessonContext}`);
  if (params.code?.trim()) parts.push(`Learner code:\n\`\`\`\n${params.code.slice(0, 8000)}\n\`\`\``);
  parts.push(`Learner request:\n${params.prompt.slice(0, params.maxOutputTokens ? 12_000 : 4_000)}`);
  const userMessage = parts.join('\n\n');

  try {
    if (config.provider === 'gemini') {
      if (!cachedGeminiClient || cachedGeminiKey !== config.apiKey) {
        cachedGeminiKey = config.apiKey;
        cachedGeminiClient = new GoogleGenAI({
          apiKey: config.apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
      }
      const model = config.model || DEFAULT_GEMINI_MODEL;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_r, reject) => {
          timer = setTimeout(() => reject(new Error('TIMEOUT')), params.timeoutMs ?? 30_000);
        });
        const result = await Promise.race([
          cachedGeminiClient.interactions.create({
            model,
            input: userMessage,
            system_instruction: systemInstruction,
            store: false,
          }),
          timeoutPromise,
        ]);
        const text = result.output_text?.trim();
        if (!text) {
          return buildLocalSocraticFallback({
            mode: params.mode,
            prompt: params.prompt,
            code: params.code,
            lessonTitle: params.lessonTitle,
            statusNote: 'Live AI returned an empty response. Showing local Socratic guidance instead.',
          });
        }
        return {
          ok: true,
          isLiveAi: true,
          provider: config.providerLabel,
          model,
          text,
          tokensEstimated: estimateTokens(userMessage + text),
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (config.provider === 'openai_compatible' && config.endpoint) {
      const model = config.model || 'gpt-4o-mini';
      const resp = await fetchWithTimeoutAndRetry(config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.35,
          max_tokens: params.maxOutputTokens ?? 900,
        }),
      }, params.timeoutMs ?? 30_000);
      if (!resp.ok) {
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          statusNote: `Configured AI endpoint returned HTTP ${resp.status}. Showing local Socratic guidance instead.`,
        });
      }
      const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) {
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          statusNote: 'Configured AI endpoint returned no text content.',
        });
      }
      return {
        ok: true,
        isLiveAi: true,
        provider: config.providerLabel,
        model,
        text,
        tokensEstimated: estimateTokens(userMessage + text),
      };
    }

    if (config.provider === 'anthropic' && config.endpoint) {
      const model = config.model || 'claude-3-5-sonnet-latest';
      const resp = await fetchWithTimeoutAndRetry(config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: params.maxOutputTokens ?? 900,
          system: systemInstruction,
          messages: [{ role: 'user', content: userMessage }],
        }),
      }, params.timeoutMs ?? 30_000);
      if (!resp.ok) {
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          statusNote: `Configured Anthropic endpoint returned HTTP ${resp.status}. Showing local Socratic guidance instead.`,
        });
      }
      const data = (await resp.json()) as { content?: Array<{ type?: string; text?: string }> };
      const text = data.content?.find((c) => c.type === 'text')?.text?.trim();
      if (!text) {
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          statusNote: 'Anthropic endpoint returned no text block.',
        });
      }
      return {
        ok: true,
        isLiveAi: true,
        provider: config.providerLabel,
        model,
        text,
        tokensEstimated: estimateTokens(userMessage + text),
      };
    }
  } catch {
    return buildLocalSocraticFallback({
      mode: params.mode,
      prompt: params.prompt,
      code: params.code,
      lessonTitle: params.lessonTitle,
      statusNote: 'Upstream AI request failed or timed out. Showing local Socratic guidance instead.',
    });
  }

  return buildLocalSocraticFallback({
    mode: params.mode,
    prompt: params.prompt,
    code: params.code,
    lessonTitle: params.lessonTitle,
  });
}
