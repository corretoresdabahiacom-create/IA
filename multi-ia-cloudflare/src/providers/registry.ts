import { env, envList } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { LlamafileProvider } from "./llamafile.js";
import { OpenAICompatProvider } from "./openaiCompat.js";
import type { Provider } from "./types.js";
import { WorkersAIProvider } from "./workersAI.js";

/**
 * 100% utilizável sem cartão: Llama, Qwen, DeepSeek-R1 e Gemma rodam no Workers AI (grátis, 10 mil neurônios/dia);
 * o llamafile roda em um Hugging Face Space. Claude/ChatGPT/Grok (sem API gratuita) e Gemini/Groq/OpenRouter
 * (camada grátis com chave) entram automaticamente se você configurar a chave.
 */
export const PROVIDER_IDS = ["claude", "chatgpt", "deepseek", "grok", "llama", "qwen", "gemma", "gemini", "mistral", "huggingface", "llamafile", "openrouter", "custom"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

function build(): Provider[] {
  const groqKey = env("GROQ_API_KEY");
  const groq = env("GROQ_BASE_URL", "https://api.groq.com/openai/v1")!;
  const llamaKey = env("LLAMA_API_KEY") ?? groqKey ?? env("TOGETHER_API_KEY");
  const llamaBase = env("LLAMA_BASE_URL") ?? (env("TOGETHER_API_KEY") && !groqKey && !env("LLAMA_API_KEY") ? "https://api.together.xyz/v1" : groq);
  const qwenKey = env("QWEN_API_KEY") ?? groqKey;
  const customBase = env("CUSTOM_BASE_URL") ?? "";
  const lf = env("LLAMAFILE_URL");

  const out: Provider[] = [
    new AnthropicProvider(env("ANTHROPIC_API_KEY"), env("ANTHROPIC_BASE_URL", "https://api.anthropic.com")!, env("CLAUDE_MODEL", "claude-sonnet-5-5")!),
    new OpenAICompatProvider({
      id: "chatgpt", label: "ChatGPT (OpenAI)", kind: "cloud", needsKey: true, vision: true,
      baseUrl: env("OPENAI_BASE_URL", "https://api.openai.com/v1")!, apiKey: env("OPENAI_API_KEY"), model: env("OPENAI_MODEL", "gpt-4.1")!,
      tokenParam: "max_completion_tokens", embeddingsModel: env("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"),
      strengths: ["codigo", "geral", "visao"]
    }),
    env("DEEPSEEK_API_KEY")
      ? new OpenAICompatProvider({ id: "deepseek", label: "DeepSeek", kind: "cloud", needsKey: true, vision: false, baseUrl: env("DEEPSEEK_BASE_URL", "https://api.deepseek.com")!, apiKey: env("DEEPSEEK_API_KEY"), model: env("DEEPSEEK_MODEL", "deepseek-chat")!, strengths: ["codigo", "raciocinio", "algoritmos"] })
      : new WorkersAIProvider("deepseek", "DeepSeek R1 Distill (Workers AI · grátis)", env("WAI_DEEPSEEK_MODEL", "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b")!, ["codigo", "raciocinio", "gratis"]),
    new OpenAICompatProvider({
      id: "grok", label: "Grok (xAI)", kind: "cloud", needsKey: true, vision: true,
      baseUrl: env("XAI_BASE_URL", "https://api.x.ai/v1")!, apiKey: env("XAI_API_KEY"), model: env("GROK_MODEL", "grok-4")!,
      strengths: ["codigo", "raciocinio", "criatividade"]
    }),
    llamaKey
      ? new OpenAICompatProvider({ id: "llama", label: "Llama (API)", kind: "cloud", needsKey: true, vision: false, baseUrl: llamaBase, apiKey: llamaKey, model: env("LLAMA_MODEL") ?? (llamaBase.includes("together") ? "meta-llama/Llama-3.3-70B-Instruct-Turbo" : "llama-3.3-70b-versatile"), strengths: ["codigo", "geral", "velocidade"] })
      : new WorkersAIProvider("llama", "Llama 3.3 70B (Workers AI · grátis)", env("WAI_LLAMA_MODEL", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")!, ["codigo", "geral", "gratis"]),
    qwenKey
      ? new OpenAICompatProvider({ id: "qwen", label: "Qwen (API)", kind: "cloud", needsKey: true, vision: false, baseUrl: env("QWEN_BASE_URL", groq)!, apiKey: qwenKey, model: env("QWEN_MODEL", "qwen/qwen3-32b")!, strengths: ["codigo", "raciocinio", "multilingue"] })
      : new WorkersAIProvider("qwen", "Qwen3 (Workers AI · grátis)", env("WAI_QWEN_MODEL", "@cf/qwen/qwen3-30b-a3b-fp8")!, ["codigo", "raciocinio", "multilingue", "gratis"]),
    new WorkersAIProvider("gemma", "Gemma 3 (Workers AI · grátis)", env("WAI_GEMMA_MODEL", "@cf/google/gemma-3-12b-it")!, ["geral", "multilingue", "gratis"]),
    new OpenAICompatProvider({
      id: "gemini", label: "Gemini (Google · camada grátis)", kind: "cloud", needsKey: true, vision: true,
      baseUrl: env("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta/openai")!, apiKey: env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY"),
      model: env("GEMINI_MODEL", "gemini-2.5-flash")!, embeddingsModel: env("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001"),
      strengths: ["contexto-longo", "visao", "geral"]
    }),
    new OpenAICompatProvider({
      id: "mistral", label: "Mistral (plano grátis)", kind: "cloud", needsKey: true, vision: false,
      baseUrl: env("MISTRAL_BASE_URL", "https://api.mistral.ai/v1")!, apiKey: env("MISTRAL_API_KEY"), model: env("MISTRAL_MODEL", "mistral-small-latest")!,
      strengths: ["geral", "multilingue", "codigo"]
    }),
    new OpenAICompatProvider({
      id: "huggingface", label: "Hugging Face (créditos grátis)", kind: "cloud", needsKey: true, vision: false,
      baseUrl: env("HF_BASE_URL", "https://router.huggingface.co/v1")!, apiKey: env("HF_TOKEN"), model: env("HF_MODEL", "meta-llama/Llama-3.3-70B-Instruct")!,
      strengths: ["modelos-abertos", "gratis"]
    }),
    new OpenAICompatProvider({
      id: "openrouter", label: "OpenRouter (modelos :free)", kind: "cloud", needsKey: true, vision: true,
      baseUrl: env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")!, apiKey: env("OPENROUTER_API_KEY"),
      model: env("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct:free")!, strengths: ["qualquer-modelo", "fallback"]
    })
  ];
  if (lf) out.push(new LlamafileProvider(lf, env("LLAMAFILE_API_KEY")));
  if (customBase) out.push(new OpenAICompatProvider({ id: "custom", label: `Personalizado (${env("CUSTOM_LABEL", "OpenAI-compatível")})`, kind: "cloud", needsKey: false, vision: false, baseUrl: customBase, apiKey: env("CUSTOM_API_KEY"), model: env("CUSTOM_MODEL", "default")!, strengths: ["customizado"] }));
  return out;
}

export const allProviders = (): Provider[] => build(); // barato; o env pode mudar por requisição
export function getProvider(id: string): Provider {
  const p = allProviders().find(x => x.id === id);
  if (!p) throw new Error(`Provedor "${id}" indisponível. Configurados: ${allProviders().filter(x => x.isConfigured()).map(x => x.id).join(", ") || "nenhum"}.`);
  return p;
}

const pingCache = new Map<string, { at: number; ok: boolean }>();
export async function isAvailable(p: Provider): Promise<boolean> {
  if (!p.isConfigured()) return false;
  if (p.kind === "cloud" || !p.ping) return true;
  const hit = pingCache.get(p.id);
  if (hit && Date.now() - hit.at < 8000) return hit.ok;
  const ok = await p.ping();
  pingCache.set(p.id, { at: Date.now(), ok });
  return ok;
}
export async function availableProviders(only?: string[]): Promise<Provider[]> {
  const pool = only?.length ? only.map(getProvider) : allProviders();
  const flags = await Promise.all(pool.map(isAvailable));
  return pool.filter((_, i) => flags[i]);
}

export const judgeOrder = () => envList("JUDGE_ORDER", "claude,chatgpt,gemini,mistral,qwen,llama,deepseek,grok,gemma,huggingface,openrouter,custom,llamafile");
export function pickByOrder(avail: Provider[], order: string[] = judgeOrder(), exclude: string[] = []): Provider | undefined {
  for (const id of order) { const p = avail.find(a => a.id === id && !exclude.includes(a.id)); if (p) return p; }
  return avail.find(a => !exclude.includes(a.id));
}

export function noProviderHelp(): string {
  return [
    "Nenhuma IA de texto está disponível. O deploy padrão já inclui o Workers AI (Llama, Qwen, DeepSeek-R1, Gemma — grátis).",
    "Confira se o binding [ai] está no wrangler.jsonc e rode `npx wrangler deploy`. Opcionais (chaves com camada grátis): GEMINI_API_KEY, MISTRAL_API_KEY, HF_TOKEN, GROQ_API_KEY, OPENROUTER_API_KEY — `npx wrangler secret put NOME`."
  ].join("\n");
}
