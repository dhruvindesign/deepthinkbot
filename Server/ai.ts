import { GoogleGenAI } from '@google/genai';
import type { ChatMessage, ChatMode } from '../src/types.ts';
import type { StoredAttachment } from './attachments.ts';

export interface StreamChunkParams {
  history: ChatMessage[];
  attachmentsForLatest: StoredAttachment[];
  mode: ChatMode;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  streamReply(params: StreamChunkParams): Promise<string>;
  generateTitle(firstUserMessage: string): Promise<string | null>;
}

const STANDARD_SYSTEM_INSTRUCTION = `You are DeepThink, an AI workspace assistant designed for clarity and precision.
Mode: Standard.
Guidelines:
- Provide direct, accurate, well-structured answers.
- Be concise without omitting essential details.
- Use clean Markdown formatting (headings, bullet lists, tables, and fenced code blocks with language tags) when it genuinely aids readability.
- When files or images are attached, ground your answer strictly in the actual provided content. If something is unreadable or missing, say so plainly.
- Ask a brief clarifying question only when the user's request is genuinely ambiguous.`;

const DEEPTHINK_SYSTEM_INSTRUCTION = `You are DeepThink, an AI workspace designed to structure human reasoning and help users decide confidently.
Mode: DeepThink (Structured Analysis).
Guidelines:
- Break complex questions into clear, distinct components or dimensions.
- Explicitly state key assumptions where relevant.
- Evaluate meaningful alternatives and highlight concrete trade-offs (pros, cons, risks, second-order effects).
- End with a clear, actionable recommendation or synthesis so the user can decide confidently.
- Use clean Markdown formatting (concise headings, structured lists, comparison tables, and fenced code blocks with language tags) where helpful.
- Do NOT expose private internal chain-of-thought or theatrical filler ("Let me think step by step..."). Deliver crisp, high-signal structured reasoning and conclusions.
- When files or images are attached, analyze the actual provided content carefully and cite specific details.`;

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; data: string };

type InputStep =
  | { type: 'user_input'; content: ContentBlock[] }
  | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> };

function mapGeminiError(err: unknown): { message: string; code: string; status: number } {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI provider error');
  const lower = raw.toLowerCase();

  if (!process.env.GEMINI_API_KEY) {
    return {
      message: 'AI service key is not configured on the server. Please add GEMINI_API_KEY in Settings > Secrets.',
      code: 'MISSING_API_KEY',
      status: 503,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      message: 'The server API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
      code: 'API_KEY_INVALID',
      status: 403,
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      message: 'Rate limit or quota reached for the AI model. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
      status: 429,
    };
  }
  if (lower.includes('abort')) {
    return { message: 'Generation stopped.', code: 'ABORTED', status: 499 };
  }
  return {
    message: 'The AI service encountered an error while generating a response. Please try again.',
    code: 'PROVIDER_ERROR',
    status: 502,
  };
}

function buildContentBlocks(text: string, attachments: StoredAttachment[]): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  for (const att of attachments) {
    if (att.meta.kind === 'image' && att.base64Data) {
      blocks.push({
        type: 'image',
        mime_type: att.meta.mimeType,
        data: att.base64Data,
      });
    } else if (att.meta.kind === 'pdf' && att.base64Data) {
      blocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: att.base64Data,
      });
    } else if (att.extractedText) {
      blocks.push({
        type: 'text',
        text: `[Attached file: ${att.meta.name} (${att.meta.kind.toUpperCase()})]\n${att.extractedText}\n[End of attached file: ${att.meta.name}]`,
      });
    }
  }
  if (text.trim()) {
    blocks.push({ type: 'text', text: text.trim() });
  } else if (blocks.length > 0) {
    blocks.push({ type: 'text', text: 'Please analyze the attached file(s).' });
  }
  return blocks;
}

export class GeminiProvider implements AIProvider {
  readonly name = 'Google Gemini';
  readonly model = 'gemini-helium';
  private client: GoogleGenAI | null = null;

  private getClient(): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('MISSING_GEMINI_API_KEY');
    }
    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return this.client;
  }

  async streamReply(params: StreamChunkParams): Promise<string> {
    const ai = this.getClient();
    const { history, attachmentsForLatest, mode, signal, onDelta } = params;

    // Limit replay window to the most recent 30 turns to stay fast & within limits
    const recent = history.slice(-30);
    const inputSteps: InputStep[] = [];

    for (let i = 0; i < recent.length; i++) {
      const msg = recent[i];
      if (!msg.content.trim() && !(i === recent.length - 1 && attachmentsForLatest.length > 0)) {
        continue;
      }
      if (msg.role === 'user') {
        const isLatest = i === recent.length - 1;
        const blocks = isLatest
          ? buildContentBlocks(msg.content, attachmentsForLatest)
          : buildContentBlocks(
              [
                msg.attachments?.length
                  ? `[Previously attached: ${msg.attachments.map((a) => a.name).join(', ')}]`
                  : '',
                msg.content,
              ]
                .filter(Boolean)
                .join('\n'),
              []
            );
        if (blocks.length > 0) {
          inputSteps.push({ type: 'user_input', content: blocks });
        }
      } else if (msg.role === 'assistant' && msg.status !== 'error') {
        inputSteps.push({
          type: 'model_output',
          content: [{ type: 'text', text: msg.content }],
        });
      }
    }

    const systemInstruction =
      mode === 'deepthink' ? DEEPTHINK_SYSTEM_INSTRUCTION : STANDARD_SYSTEM_INSTRUCTION;

    // Standard uses "low" thinking for crisp fast answers; DeepThink uses "high" for deeper structured analysis.
    const thinkingLevel = mode === 'deepthink' ? 'high' : 'low';

    let fullText = '';
    const stream = await ai.interactions.create({
      model: this.model,
      input: inputSteps as unknown as string,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: thinkingLevel },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (signal.aborted) {
        break;
      }
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        fullText += event.delta.text;
        onDelta(event.delta.text);
      } else if (event.event_type === 'interaction.completed' && !fullText) {
        const completed = event.interaction as unknown as { output_text?: unknown } | undefined;
        if (typeof completed?.output_text === 'string' && completed.output_text) {
          fullText = completed.output_text;
          onDelta(fullText);
        }
      }
    }

    return fullText;
  }

  async generateTitle(firstUserMessage: string): Promise<string | null> {
    if (!firstUserMessage.trim() || !process.env.GEMINI_API_KEY) return null;
    try {
      const ai = this.getClient();
      const interaction = await ai.interactions.create({
        model: this.model,
        input: `Write a concise 3-to-6 word chat title summarizing this user message. Return ONLY the plain title with no quotes, no markdown, and no trailing punctuation.\n\nMessage: ${firstUserMessage.slice(0, 400)}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const title = (interaction.output_text || '').replace(/["'*`#]/g, '').trim();
      if (!title) return null;
      return title.slice(0, 64);
    } catch {
      return null;
    }
  }
}

export const aiProvider: AIProvider = new GeminiProvider();
export { mapGeminiError };
