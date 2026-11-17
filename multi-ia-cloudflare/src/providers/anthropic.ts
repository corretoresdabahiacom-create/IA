import { ApiError, requestJson } from "../util.js";
import type { ChatOptions, ChatResult, Provider } from "./types.js";

interface AnthropicResponse {
  model?: string;
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}
type ABlock = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string } };

export class AnthropicProvider implements Provider {
  id = "claude";
  label = "Claude (Anthropic)";
  kind = "cloud" as const;
  strengths = ["codigo", "arquitetura", "raciocinio", "revisao", "visao"];
  vision = true;
  baseUrl: string;
  defaultModel: string;
  constructor(private apiKey: string | undefined, baseUrl: string, model: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.defaultModel = model;
  }
  isConfigured() { return Boolean(this.apiKey); }

  async chat(o: ChatOptions): Promise<ChatResult> {
    const started = Date.now();
    const model = o.model ?? this.defaultModel;
    const system = o.messages.filter(m => m.role === "system").map(m => m.content).join("\n\n");
    const messages = o.messages.filter(m => m.role !== "system").map(m => {
      if (m.images?.length && m.role === "user") {
        const blocks: ABlock[] = [];
        for (const img of m.images) {
          const dm = img.match(/^data:([^;]+);base64,(.+)$/);
          blocks.push(dm ? { type: "image", source: { type: "base64", media_type: dm[1], data: dm[2] } } : { type: "image", source: { type: "url", url: img } });
        }
        blocks.push({ type: "text", text: m.content });
        return { role: m.role, content: blocks };
      }
      return { role: m.role, content: m.content };
    });
    let omitTemp = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const body: Record<string, unknown> = { model, max_tokens: o.maxTokens ?? 8192, messages };
      if (system) body.system = system;
      if (o.temperature !== undefined && !omitTemp) body.temperature = o.temperature;
      try {
        const data = await requestJson<AnthropicResponse>(`${this.baseUrl}/v1/messages`, {
          who: this.label, body, signal: o.signal, timeoutMs: o.timeoutMs,
          headers: { "x-api-key": this.apiKey ?? "", "anthropic-version": "2023-06-01" }
        });
        const textOut = (data.content ?? []).filter(b => b.type === "text").map(b => b.text ?? "").join("").trim();
        if (!textOut) throw new Error(`${this.label} devolveu resposta vazia.`);
        return { provider: this.id, model: data.model ?? model, text: textOut, inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens, ms: Date.now() - started };
      } catch (e) {
        if (e instanceof ApiError && e.status === 400 && !omitTemp && e.body.toLowerCase().includes("temperature")) { omitTemp = true; continue; }
        throw e;
      }
    }
    throw new Error(`${this.label}: não foi possível adaptar os parâmetros da requisição.`);
  }
}
