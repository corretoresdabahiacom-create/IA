import { ApiError, request, requestJson, splitThink } from "../util.js";
import type { ChatMessage, ChatOptions, ChatResult, Provider, ProviderKind } from "./types.js";

export interface OpenAICompatConfig {
  id: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey?: string;
  model: string;
  strengths: string[];
  vision: boolean;
  /** Provedores de nuvem exigem chave; locais (Ollama, LM Studio…) não. */
  needsKey: boolean;
  /** OpenAI mais novo usa max_completion_tokens; o resto usa max_tokens. */
  tokenParam?: "max_tokens" | "max_completion_tokens";
  embeddingsModel?: string;
  extraHeaders?: Record<string, string>;
}

type OAContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
interface OAResponse {
  model?: string;
  choices?: { message?: { content?: string | { type: string; text?: string }[] | null; reasoning_content?: string; reasoning?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function toOAMessages(messages: ChatMessage[]): { role: string; content: string | OAContentPart[] }[] {
  return messages.map(m => {
    if (m.images?.length && m.role === "user") {
      const parts: OAContentPart[] = [{ type: "text", text: m.content }];
      for (const url of m.images) parts.push({ type: "image_url", image_url: { url } });
      return { role: m.role, content: parts };
    }
    return { role: m.role, content: m.content };
  });
}

export class OpenAICompatProvider implements Provider {
  id: string; label: string; kind: ProviderKind; strengths: string[]; vision: boolean; baseUrl: string; defaultModel: string;
  private tokenParam: "max_tokens" | "max_completion_tokens";
  constructor(private cfg: OpenAICompatConfig) {
    this.id = cfg.id; this.label = cfg.label; this.kind = cfg.kind; this.strengths = cfg.strengths; this.vision = cfg.vision;
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, ""); this.defaultModel = cfg.model;
    this.tokenParam = cfg.tokenParam ?? "max_tokens";
  }

  isConfigured(): boolean {
    return this.cfg.needsKey ? Boolean(this.cfg.apiKey) : Boolean(this.baseUrl);
  }

  private headers(): Record<string, string> {
    return { ...(this.cfg.apiKey ? { Authorization: `Bearer ${this.cfg.apiKey}` } : {}), ...this.cfg.extraHeaders };
  }

  async ping(): Promise<boolean> {
    for (const p of ["/health", "/models", "/v1/models"]) {
      try {
        const root = p === "/health" ? this.baseUrl.replace(/\/v1$/, "") : this.baseUrl;
        const res = await request(`${root}${p}`, { who: this.label, method: "GET", headers: this.headers(), timeoutMs: 2500, retries: 0 });
        if (res.ok) return true;
      } catch { /* tenta o próximo */ }
    }
    return false;
  }

  async chat(o: ChatOptions): Promise<ChatResult> {
    const started = Date.now();
    const model = o.model ?? this.defaultModel;
    let tokenParam = this.tokenParam, omitTemp = false, omitJson = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const body: Record<string, unknown> = { model, messages: toOAMessages(o.messages), stream: false };
      if (o.temperature !== undefined && !omitTemp) body.temperature = o.temperature;
      body[tokenParam] = o.maxTokens ?? 4096;
      if (o.json && !omitJson) body.response_format = { type: "json_object" };
      try {
        const data = await requestJson<OAResponse>(`${this.baseUrl}/chat/completions`, {
          who: this.label, body, headers: this.headers(), signal: o.signal, timeoutMs: o.timeoutMs
        });
        this.tokenParam = tokenParam;
        const msg = data.choices?.[0]?.message;
        let raw = "";
        if (typeof msg?.content === "string") raw = msg.content;
        else if (Array.isArray(msg?.content)) raw = msg.content.map(p => p.text ?? "").join("");
        const split = splitThink(raw);
        const reasoning = msg?.reasoning_content || msg?.reasoning || split.reasoning;
        if (!split.answer) throw new Error(`${this.label} devolveu resposta vazia. Se for modelo "thinking", aumente max_tokens.`);
        return {
          provider: this.id, model: data.model ?? model, text: split.answer, reasoning: reasoning || undefined,
          inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens, ms: Date.now() - started
        };
      } catch (e) {
        // Adaptação automática a modelos que recusam parâmetros (ex.: temperature em modelos de raciocínio).
        if (e instanceof ApiError && e.status === 400) {
          const b = e.body.toLowerCase();
          if (!omitTemp && b.includes("temperature")) { omitTemp = true; continue; }
          if (tokenParam === "max_tokens" && b.includes("max_completion_tokens")) { tokenParam = "max_completion_tokens"; continue; }
          if (tokenParam === "max_completion_tokens" && b.includes("max_tokens")) { tokenParam = "max_tokens"; continue; }
          if (!omitJson && o.json && b.includes("response_format")) { omitJson = true; continue; }
        }
        throw e;
      }
    }
    throw new Error(`${this.label}: não foi possível adaptar os parâmetros da requisição.`);
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const data = await requestJson<{ data: { embedding: number[] }[] }>(`${this.baseUrl}/embeddings`, {
      who: this.label, headers: this.headers(), signal,
      body: { model: this.cfg.embeddingsModel ?? this.defaultModel, input: texts }
    });
    return data.data.map(d => d.embedding);
  }
}
