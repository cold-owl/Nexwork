import { GoogleGenAI } from '@google/genai';
import type { AiCapabilitySpec } from '../src/lib/v3AiAutomation.ts';

export interface ResolvedAiConfig {
  configured: boolean;
  adapterReady: boolean;
  provider: string | null;
  model: string | null;
  apiKey: string | null;
}

const DEFAULT_GEMINI_MODEL = 'gemini-helium';

let cachedKey: string | null = null;
let cachedClient: GoogleGenAI | null = null;

export function resolveAiConfig(): ResolvedAiConfig {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const customProvider = process.env.AI_PROVIDER?.trim();
  const customKey = process.env.AI_API_KEY?.trim();
  const configuredModel = process.env.AI_MODEL?.trim();

  if (customProvider && customKey) {
    if (customProvider.toLowerCase() === 'gemini') {
      return {
        configured: true,
        adapterReady: true,
        provider: 'gemini',
        model: configuredModel || DEFAULT_GEMINI_MODEL,
        apiKey: customKey,
      };
    }
    return {
      configured: true,
      adapterReady: false,
      provider: customProvider,
      model: configuredModel || 'configured-server-default',
      apiKey: customKey,
    };
  }

  if (geminiKey) {
    return {
      configured: true,
      adapterReady: true,
      provider: 'gemini',
      model: configuredModel || DEFAULT_GEMINI_MODEL,
      apiKey: geminiKey,
    };
  }

  return {
    configured: false,
    adapterReady: false,
    provider: null,
    model: null,
    apiKey: null,
  };
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedClient && cachedKey === apiKey) {
    return cachedClient;
  }
  cachedKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedClient;
}

function mapGeminiError(err: unknown, model: string): { status: number; error: string } {
  const message = err instanceof Error ? err.message : String(err);
  const upper = message.toUpperCase();
  const statusProp =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : null;

  if (
    statusProp === 401 ||
    statusProp === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('API KEY')
  ) {
    return {
      status: 502,
      error: 'Gemini API rejected the configured key. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  if (statusProp === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    return {
      status: 429,
      error: 'Gemini API quota or rate limit reached. Try again shortly or attach a billing-enabled key in Settings > Secrets.',
    };
  }

  if (statusProp === 404 || upper.includes('NOT_FOUND')) {
    return {
      status: 502,
      error: `Model "${model}" was not found by the Gemini API. Verify AI_MODEL or unset it to use the default.`,
    };
  }

  return {
    status: 502,
    error: 'Upstream Gemini request failed. Please try again in a moment.',
  };
}

export async function runGeminiCapability(params: {
  spec: AiCapabilitySpec;
  prompt: string;
  projectContext?: string | null;
  apiKey: string;
  model: string;
}): Promise<{ ok: true; text: string; model: string; provider: 'gemini' } | { ok: false; status: number; error: string }> {
  const { spec, prompt, projectContext, apiKey, model } = params;
  const ai = getGeminiClient(apiKey);

  const systemInstruction = [
    `You are the Draftwork Engineering Assistant performing the "${spec.label}" workflow (${spec.group}).`,
    `Task objective: ${spec.description}`,
    'Mandatory rules:',
    '- Respond in concise, structured Markdown ready for an engineer to review.',
    '- Never fabricate verified contributions, commit SHAs, review approvals, dates, or user permissions.',
    '- If key details are missing from the user prompt or authorized context, state assumptions and list open questions explicitly.',
    '- Remind briefly at the end only when helpful that the output is a draft requiring human review.',
  ].join('\n');

  const inputParts: string[] = [];
  if (projectContext) {
    inputParts.push(`Authorized project context:\n${projectContext}`);
  }
  inputParts.push(`User request:\n${prompt}`);

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), 45_000);
    });
    const interaction = await Promise.race([
      ai.interactions.create({
        model,
        input: inputParts.join('\n\n'),
        system_instruction: systemInstruction,
        store: false,
      }),
      timeoutPromise,
    ]);
    const text = interaction.output_text?.trim();
    if (!text) {
      return {
        ok: false,
        status: 502,
        error: 'Gemini returned an empty response for this request. Please refine your prompt and try again.',
      };
    }
    return {
      ok: true,
      text,
      model,
      provider: 'gemini',
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'GEMINI_TIMEOUT') {
      return {
        ok: false,
        status: 504,
        error: 'Gemini request timed out. Please try again with a shorter prompt.',
      };
    }
    return {
      ok: false,
      ...mapGeminiError(err, model),
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
