import { bindings, env } from "../config.js";
import { request, splitThink } from "../util.js";
import type { ChatOptions, ChatResult, Provider } from "./types.js";

export const workersAIConfigured = () => Boolean(bindings().AI) || Boolean(env("CF_ACCOUNT_ID") && env("CF_API_TOKEN"));

function friendly(e: unknown): Error {
  const m = e instanceof Error ? e.message : String(e);
  if (/4006|daily free allocation|neurons/i.test(m)) return new Error("Cota gratuita diária do Workers AI (10 mil neurônios) acabou — renova às 00:00 UTC. Use outra IA (Gemini/Groq/llamafile) ou espere.");
  if (/5007|no such model|model.*not found/i.test(m)) return new Error(`Modelo do Workers AI não encontrado (${m.slice(0, 160)}). Veja o catálogo atual em developers.cloudflare.com/workers-ai/models e ajuste a variável WAI_*_MODEL.`);
  return e instanceof Error ? e : new Error(m);
}

/** Executa um modelo do Workers AI: pelo binding `AI` (produção, sem token) ou pela API REST (CF_ACCOUNT_ID + CF_API_TOKEN). */
export async function runWorkersAI(model: string, input: Record<string, unknown>, o: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
  try {
    const ai = bindings().AI;
    if (ai) return await ai.run(model, input);
    const acc = env("CF_ACCOUNT_ID"), tok = env("CF_API_TOKEN");
    if (!acc || !tok) throw new Error("Workers AI indisponível: binding AI ausente e CF_ACCOUNT_ID/CF_API_TOKEN não definidos.");
    const base = env("CF_AI_BASE_URL", "https://api.cloudflare.com/client/v4")!.replace(/\/+$/, "");
    const res = await request(`${base}/accounts/${acc}/ai/run/${model}`, { who: "Workers AI", headers: { Authorization: `Bearer ${tok}` }, body: input, signal: o.signal, timeoutMs: o.timeoutMs ?? 120_000, retries: 0 });
    if ((res.headers.get("content-type") ?? "").includes("json")) {
      const j = (await res.json()) as { success?: boolean; result?: unknown; errors?: { code?: number; message?: string }[] };
      if (j.success === false) throw new Error(`${j.errors?.[0]?.code ?? ""}: ${j.errors?.[0]?.message ?? "erro do Workers AI"}`);
      return j.result ?? j;
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) { throw friendly(e); }
}

/** Normaliza saídas do Workers AI (objeto, stream ou bytes) para bytes. */
export async function toBytes(out: unknown): Promise<Uint8Array> {
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  if (out && typeof (out as ReadableStream).getReader === "function") return new Uint8Array(await new Response(out as ReadableStream).arrayBuffer());
  throw new Error("Saída binária inesperada do Workers AI.");
}

interface WAIChat { response?: string; choices?: { message?: { content?: string | null; reasoning_content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }

export class WorkersAIProvider implements Provider {
  kind = "cloud" as const;
  vision = false;
  baseUrl = "workers-ai";
  constructor(public id: string, public label: string, public defaultModel: string, public strengths: string[]) {}
  isConfigured() { return workersAIConfigured(); }

  async chat(o: ChatOptions): Promise<ChatResult> {
    const started = Date.now();
    const model = o.model ?? this.defaultModel;
    const r = (await runWorkersAI(model, {
      messages: o.messages.map(m => ({ role: m.role, content: m.content })),
      max_tokens: Math.min(o.maxTokens ?? 4096, 8192),
      ...(o.temperature !== undefined ? { temperature: o.temperature } : {})
    }, { signal: o.signal, timeoutMs: o.timeoutMs })) as WAIChat | string;
    const obj: WAIChat = typeof r === "string" ? { response: r } : r;
    const raw = obj.response ?? obj.choices?.[0]?.message?.content ?? "";
    const split = splitThink(typeof raw === "string" ? raw : JSON.stringify(raw));
    if (!split.answer) throw new Error(`${this.label} devolveu resposta vazia (modelo "thinking" gastou todos os tokens?).`);
    return { provider: this.id, model, text: split.answer, reasoning: obj.choices?.[0]?.message?.reasoning_content || split.reasoning, inputTokens: obj.usage?.prompt_tokens, outputTokens: obj.usage?.completion_tokens, ms: Date.now() - started };
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const r = (await runWorkersAI(env("WAI_EMBED_MODEL", "@cf/baai/bge-m3")!, { text: texts }, { signal })) as { data?: number[][] };
    if (!r.data?.length) throw new Error("Workers AI não devolveu embeddings.");
    return r.data;
  }
}
