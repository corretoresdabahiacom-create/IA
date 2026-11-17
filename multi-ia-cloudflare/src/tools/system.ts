import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { env } from "../config.js";
import { imageAvailable } from "../media/images.js";
import { sttAvailable, ttsAvailable } from "../media/speech.js";
import { allProviders, isAvailable } from "../providers/registry.js";
import { workersAIConfigured } from "../providers/workersAI.js";
import { RO, ResponseFormat, jsonOrText } from "./shared.js";

export interface Capability { id: string; label: string; ok: boolean; detail: string }

export async function capabilityReport(): Promise<{ capabilities: Capability[]; providers: { id: string; label: string; available: boolean; free: boolean }[] }> {
  const all = allProviders();
  const providers = await Promise.all(all.map(async p => ({ id: p.id, label: p.label, available: await isAvailable(p), free: /grátis|llamafile|plano grátis|créditos grátis/i.test(p.label) })));
  const up = (id: string) => providers.find(p => p.id === id)?.available ?? false;
  const n = providers.filter(p => p.available).length;
  const nFree = providers.filter(p => p.available && p.free).length;
  const lf = all.find(p => p.id === "llamafile");
  const caps: Capability[] = [
    { id: "vibe_code_multi", label: "Vibe code com várias IAs em conjunto", ok: n >= 2, detail: `${n} IA(s) disponível(is), ${nFree} grátis (sem cartão)` },
    { id: "workers_ai", label: "Workers AI (Llama, Qwen, DeepSeek-R1, Gemma, FLUX, Whisper) — grátis", ok: workersAIConfigured(), detail: workersAIConfigured() ? "binding AI ativo (10 mil neurônios/dia)" : "binding [ai] ausente no wrangler.jsonc" },
    { id: "llama", label: "Llama", ok: up("llama"), detail: "Workers AI ou GROQ_API_KEY" },
    { id: "qwen", label: "Qwen", ok: up("qwen"), detail: "Workers AI ou GROQ_API_KEY" },
    { id: "deepseek", label: "DeepSeek", ok: up("deepseek"), detail: "R1 Distill no Workers AI ou DEEPSEEK_API_KEY" },
    { id: "gemma", label: "Gemma", ok: up("gemma"), detail: "Workers AI" },
    { id: "gemini", label: "Gemini (camada grátis)", ok: up("gemini"), detail: "GEMINI_API_KEY (aistudio.google.com, sem cartão)" },
    { id: "mistral", label: "Mistral (plano grátis)", ok: up("mistral"), detail: "MISTRAL_API_KEY (console.mistral.ai, plano Experiment)" },
    { id: "huggingface", label: "Hugging Face (modelos abertos + imagem FLUX)", ok: up("huggingface"), detail: "HF_TOKEN (créditos grátis limitados)" },
    { id: "claude", label: "Claude (opcional, pago)", ok: up("claude"), detail: "ANTHROPIC_API_KEY — sem camada gratuita" },
    { id: "chatgpt", label: "ChatGPT (opcional, pago)", ok: up("chatgpt"), detail: "OPENAI_API_KEY — sem camada gratuita" },
    { id: "grok", label: "Grok (opcional, pago)", ok: up("grok"), detail: "XAI_API_KEY — sem camada gratuita" },
    { id: "llamafile", label: "llamafile na nuvem (Hugging Face Space)", ok: up("llamafile"), detail: lf ? (up("llamafile") ? "respondendo" : "configurado, mas dormindo/iniciando — ia_wake_llamafile") : "defina LLAMAFILE_URL (veja hf-space/)" },
    { id: "image_gen", label: "Criar fotos/imagens por IA", ok: imageAvailable().length > 0, detail: imageAvailable().join(", ") || "ative o Workers AI" },
    { id: "tts_pt", label: "Narração em português", ok: ttsAvailable("pt").length > 0, detail: ttsAvailable("pt").join(", ") || "defina GEMINI_API_KEY (grátis)" },
    { id: "tts_other", label: "Narração en/es/fr/zh/ja/ko", ok: ttsAvailable("en").length > 0, detail: ttsAvailable("en").join(", ") || "Workers AI ou GEMINI_API_KEY" },
    { id: "stt", label: "Transcrição de voz (Whisper)", ok: sttAvailable().length > 0, detail: sttAvailable().join(", ") || "Workers AI ou GROQ_API_KEY" },
    { id: "browser_montage", label: "Montagem de fotos e vídeos (no navegador, painel)", ok: true, detail: "Canvas + MediaRecorder — roda no seu navegador, não gasta cota" },
    { id: "storage", label: "Arquivos no Workers KV (grátis)", ok: true, detail: `expiram em ${env("FILES_TTL_DAYS", "7")} dias · máx. 24 MB por arquivo` },
    { id: "produce_video", label: "Produção de vídeo (roteiro+imagens+voz no servidor, montagem no painel)", ok: n >= 1 && imageAvailable().length > 0, detail: "texto + imagem (+ voz opcional)" }
  ];
  return { capabilities: caps, providers };
}

export function registerSystemTools(server: McpServer): void {
  server.registerTool("ia_health", {
    title: "Diagnóstico geral (o que está pronto e o que falta)",
    description: "Mostra quais IAs, geradores de imagem/voz, transcrição e llamafile estão prontos e o que configurar para ativar o resto. Rode primeiro.",
    inputSchema: z.strictObject({ response_format: ResponseFormat }), annotations: { ...RO, openWorldHint: true }
  }, async ({ response_format }) => {
    const r = await capabilityReport();
    const md = ["# Diagnóstico multi-IA (Cloudflare)", "", ...r.capabilities.map(c => `- ${c.ok ? "✅" : "❌"} **${c.label}** — ${c.detail}`), "", "Para ativar o que está ❌ opcional: `npx wrangler secret put NOME_DA_CHAVE` (nada disso exige cartão, exceto Claude/ChatGPT/Grok)."].join("\n");
    return jsonOrText(response_format, { ...r }, md);
  });
}
