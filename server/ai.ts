import { GoogleGenAI } from '@google/genai';
import type { Response } from 'express';
import type { AiTaskMode } from '../src/shared/types.ts';

const DEFAULT_MODEL = 'gemini-helium';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildSystemInstruction(mode: AiTaskMode): string {
  const base =
    'You are WeCode Assistant, an expert software engineering collaborator embedded inside the WeCode real-time collaborative IDE. Be concise, accurate, and practical. Always put code inside fenced markdown blocks with the exact language identifier (e.g., ```typescript).';

  switch (mode) {
    case 'generate':
      return `${base} Focus on generating clean, idiomatic, production-ready code matching the active file language and conventions. Briefly explain key decisions after the code block.`;
    case 'explain':
      return `${base} Explain clearly how the code works, its data flow, complexity, and any subtle edge cases in structured, easy-to-scan prose.`;
    case 'debug':
      return `${base} Diagnose bugs, runtime errors, and edge-case failures. Pinpoint root causes and provide a corrected code block that can be applied directly.`;
    case 'optimize':
      return `${base} Suggest concrete performance, readability, and maintainability improvements, and provide an optimized version of the code block.`;
    default:
      return `${base} Answer the developer's question using the provided file and terminal context.`;
  }
}

export interface StreamAiInput {
  mode: AiTaskMode;
  prompt: string;
  fileName?: string;
  language?: string;
  code?: string;
  selectedCode?: string;
  lastError?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export async function streamAiResponse(input: StreamAiInput, res: Response): Promise<void> {
  const ai = getClient();

  const contextParts: string[] = [];
  if (input.fileName) {
    contextParts.push(`Active file: ${input.fileName} (${input.language ?? 'plaintext'})`);
  }
  if (input.selectedCode && input.selectedCode.trim()) {
    contextParts.push(`Selected code:\n\`\`\`${input.language ?? ''}\n${input.selectedCode.slice(0, 8000)}\n\`\`\``);
  } else if (input.code && input.code.trim()) {
    contextParts.push(`Current file content:\n\`\`\`${input.language ?? ''}\n${input.code.slice(0, 12000)}\n\`\`\``);
  }
  if (input.lastError && input.lastError.trim()) {
    contextParts.push(`Recent execution error / output:\n\`\`\`\n${input.lastError.slice(0, 3000)}\n\`\`\``);
  }

  const recentHistory = Array.isArray(input.history)
    ? input.history.slice(-6).map((h) => `${h.role === 'user' ? 'Developer' : 'Assistant'}: ${h.content.slice(0, 2000)}`).join('\n\n')
    : '';

  const userTaskPrompt = [
    contextParts.length > 0 ? contextParts.join('\n\n') : null,
    recentHistory ? `Recent conversation:\n${recentHistory}` : null,
    `Request (${input.mode}): ${input.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const writeEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const stream = await ai.interactions.create({
      model: DEFAULT_MODEL,
      input: userTaskPrompt,
      system_instruction: buildSystemInstruction(input.mode),
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        writeEvent({ type: 'delta', text: event.delta.text });
      }
    }

    writeEvent({ type: 'done' });
    res.end();
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'AI request failed';
    let userMsg = rawMsg;
    if (rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('401') || rawMsg.includes('403')) {
      userMsg = 'Please check your GEMINI_API_KEY configuration in Settings > Secrets.';
    } else if (rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('429')) {
      userMsg = 'Rate limit or quota reached for the Gemini API key. Please try again shortly.';
    }
    writeEvent({ type: 'error', error: userMsg });
    res.end();
  }
}
