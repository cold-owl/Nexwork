import { GoogleGenAI } from '@google/genai';
import type { ExplanationStyle } from '../src/lib/academy.ts';
import {
  buildAiProviderHealthCheck,
  clampMaxOutputTokens,
  clampTimeoutMs,
  fetchWithRetryPolicy,
  mapHttpStatusToAiError,
  resolveAiProviderConfig,
  toPublicAiDiagnostics,
  validateExternalAiEndpoint,
  type AiConfigDiagnosticCode,
  type AiErrorCode,
  type AiProviderFamily,
  type AiProviderHealthResult,
  type PublicAiProviderDiagnostics,
} from '../src/lib/aiProviderConfig.ts';

export type AcademyAiProviderKind = AiProviderFamily;

export interface ResolvedAcademyAiConfig {
  configured: boolean;
  provider: AcademyAiProviderKind | null;
  providerLabel: string;
  endpoint: string | null;
  model: string | null;
  apiKey: string | null;
  endpointWarning: string | null;
  diagnosticCode: AiConfigDiagnosticCode;
  diagnostics: PublicAiProviderDiagnostics;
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
  errorCode?: AiErrorCode;
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 18;
const userRequestLog = new Map<string, number[]>();

let cachedGeminiKey: string | null = null;
let cachedGeminiClient: GoogleGenAI | null = null;

export { validateExternalAiEndpoint };

export function resolveAcademyAiConfig(): ResolvedAcademyAiConfig {
  const resolved = resolveAiProviderConfig(process.env, 'academy');
  const diagnostics = toPublicAiDiagnostics(resolved);
  return {
    configured: resolved.configured,
    provider: resolved.family,
    providerLabel: resolved.providerLabel,
    endpoint: resolved.endpoint,
    model: resolved.model,
    apiKey: resolved.apiKey,
    endpointWarning: resolved.configured ? null : resolved.diagnosticMessage,
    diagnosticCode: resolved.diagnosticCode,
    diagnostics,
  };
}

export function getAcademyAiHealthCheck(): AiProviderHealthResult {
  const resolved = resolveAiProviderConfig(process.env, 'academy');
  return buildAiProviderHealthCheck(resolved);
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
    hint: 'Do NOT reveal the final solution or any answer key. Give one graduated conceptual hint and ask a guiding Socratic question.',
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
    '- Never reveal private answer keys, MCQ answer indices, or hidden grading rationales.',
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
  errorCode?: AiErrorCode;
}): AcademyAiReply {
  const { mode, prompt, code, lessonTitle, statusNote, errorCode } = params;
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
    body = `${ctxLine}Debugging checklist (local mode):\n1. Trace the exact input before the failing line.\n2. Confirm types match expectations (e.g. string \`"12"\` vs integer \`12\`).\n3. Isolate the smallest reproducible input that still fails.\n4. Check loop boundaries and early returns.`;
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
    errorCode,
    statusNote:
      statusNote ??
      'Live AI teacher is not configured. Explicitly configure ACADEMY_AI_PROVIDER, ACADEMY_AI_MODEL, and provider credentials for live responses.',
  };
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
  if (!config.configured || !config.apiKey || !config.provider || !config.model) {
    return buildLocalSocraticFallback({
      mode: params.mode,
      prompt: params.prompt,
      code: params.code,
      lessonTitle: params.lessonTitle,
      statusNote: config.endpointWarning ?? undefined,
      errorCode: 'AI_NOT_CONFIGURED',
    });
  }

  const systemInstruction = params.systemPrompt || buildTeacherSystemPrompt(params.mode, params.style);
  const parts: string[] = [];
  if (params.lessonContext) parts.push(`Current lesson context:\n${params.lessonContext}`);
  if (params.code?.trim()) parts.push(`Learner code:\n\`\`\`\n${params.code.slice(0, 8000)}\n\`\`\``);
  parts.push(`Learner request:\n${params.prompt.slice(0, params.maxOutputTokens ? 12_000 : 4_000)}`);
  const userMessage = parts.join('\n\n');
  const timeoutMs = clampTimeoutMs(params.timeoutMs ?? 30_000);
  const maxOutputTokens = clampMaxOutputTokens(params.maxOutputTokens ?? 900);

  try {
    if (config.provider === 'gemini') {
      if (!cachedGeminiClient || cachedGeminiKey !== config.apiKey) {
        cachedGeminiKey = config.apiKey;
        cachedGeminiClient = new GoogleGenAI({
          apiKey: config.apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_r, reject) => {
          timer = setTimeout(() => reject(new Error('TIMEOUT')), timeoutMs);
        });
        const result = await Promise.race([
          cachedGeminiClient.interactions.create({
            model: config.model,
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
            errorCode: 'AI_EMPTY_RESPONSE',
            statusNote: 'Live AI returned an empty response. Showing local Socratic guidance instead.',
          });
        }
        return {
          ok: true,
          isLiveAi: true,
          provider: config.providerLabel,
          model: config.model,
          text,
          tokensEstimated: estimateTokens(userMessage + text),
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (config.provider === 'openai_compatible' && config.endpoint) {
      const resp = await fetchWithRetryPolicy(config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.35,
          max_tokens: maxOutputTokens,
        }),
      }, { timeoutMs });
      if (!resp.ok) {
        const mapped = mapHttpStatusToAiError(resp.status, config.providerLabel, config.model);
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          errorCode: mapped.code,
          statusNote: `${mapped.message} Showing local Socratic guidance instead.`,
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
          errorCode: 'AI_EMPTY_RESPONSE',
          statusNote: 'Configured AI endpoint returned no text content.',
        });
      }
      return {
        ok: true,
        isLiveAi: true,
        provider: config.providerLabel,
        model: config.model,
        text,
        tokensEstimated: estimateTokens(userMessage + text),
      };
    }

    if (config.provider === 'anthropic' && config.endpoint) {
      const resp = await fetchWithRetryPolicy(config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: maxOutputTokens,
          system: systemInstruction,
          messages: [{ role: 'user', content: userMessage }],
        }),
      }, { timeoutMs });
      if (!resp.ok) {
        const mapped = mapHttpStatusToAiError(resp.status, config.providerLabel, config.model);
        return buildLocalSocraticFallback({
          mode: params.mode,
          prompt: params.prompt,
          code: params.code,
          lessonTitle: params.lessonTitle,
          errorCode: mapped.code,
          statusNote: `${mapped.message} Showing local Socratic guidance instead.`,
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
          errorCode: 'AI_EMPTY_RESPONSE',
          statusNote: 'Anthropic endpoint returned no text block.',
        });
      }
      return {
        ok: true,
        isLiveAi: true,
        provider: config.providerLabel,
        model: config.model,
        text,
        tokensEstimated: estimateTokens(userMessage + text),
      };
    }
  } catch (err) {
    const isTimeout = err instanceof Error && (err.message === 'TIMEOUT' || err.name === 'AbortError');
    return buildLocalSocraticFallback({
      mode: params.mode,
      prompt: params.prompt,
      code: params.code,
      lessonTitle: params.lessonTitle,
      errorCode: isTimeout ? 'AI_TIMEOUT' : 'AI_UPSTREAM_ERROR',
      statusNote: isTimeout
        ? 'Upstream AI request timed out. Showing local Socratic guidance instead.'
        : 'Upstream AI request failed. Showing local Socratic guidance instead.',
    });
  }

  return buildLocalSocraticFallback({
    mode: params.mode,
    prompt: params.prompt,
    code: params.code,
    lessonTitle: params.lessonTitle,
    errorCode: 'AI_NOT_CONFIGURED',
  });
}
