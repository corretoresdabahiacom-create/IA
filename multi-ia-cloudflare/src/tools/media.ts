import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { IMAGE_PROVIDERS, generateImage } from "../media/images.js";
import { produceKit } from "../media/produce.js";
import { loadAudio, textToSpeech, transcribe } from "../media/speech.js";
import { fileUrl, listFiles } from "../store.js";
import { text, type ToolContent, type ToolResult } from "../util.js";
import { RO, ResponseFormat, WRITE_NET, jsonOrText, previewBlock } from "./shared.js";
import { env } from "../config.js";

const Aspect = z.enum(["1:1", "9:16", "16:9", "4:5", "3:4", "4:3"]);

export function registerMediaTools(server: McpServer): void {
  server.registerTool("media_generate_image", {
    title: "Gerar foto/imagem por IA (grátis no Workers AI)",
    description: "Gera imagens com IA: Workers AI (FLUX.1 schnell / SDXL Lightning — grátis, sem cartão), Gemini/Imagen, OpenAI ou Grok. provider='auto' tenta os configurados em ordem. Salva no KV (7 dias) e devolve o link + miniatura. Para montar colagens/vídeos use o painel.",
    inputSchema: z.strictObject({
      prompt: z.string().min(3).max(2000), provider: z.union([z.enum(IMAGE_PROVIDERS), z.literal("auto")]).default("auto"),
      aspect: Aspect.default("1:1").describe("9:16 (reels), 16:9, 1:1… (formatos não quadrados usam SDXL Lightning)"), n: z.number().int().min(1).max(3).default(1)
    }), annotations: WRITE_NET
  }, async (a, ctx) => {
    const r = await generateImage({ prompt: a.prompt, provider: a.provider, aspect: a.aspect, n: a.n, signal: ctx.mcpReq.signal });
    const content: ToolContent[] = [{ type: "text", text: `Imagem(ns) gerada(s) por **${r.provider}**:\n${r.keys.map(k => `- ${k} → ${fileUrl(k)}`).join("\n")}\n\nAbra o painel para montar colagens, editar fotos ou fazer vídeos com elas.` }];
    const pv = await previewBlock(r.keys[0]);
    if (pv) content.push(pv);
    return { content } as ToolResult;
  });

  server.registerTool("media_text_to_speech", {
    title: "Narração por voz (texto → áudio)",
    description: "Gera narração: Gemini TTS (grátis com chave do AI Studio, fala português), MeloTTS do Workers AI (grátis; en/es/fr/zh/ja/ko, não fala português) ou OpenAI. Devolve o link do áudio.",
    inputSchema: z.strictObject({ text: z.string().min(1).max(1800), language: z.string().max(10).default("pt"), voice: z.string().max(30).optional(), provider: z.enum(["auto", "gemini", "workers_ai", "openai"]).default("auto") }), annotations: WRITE_NET
  }, async (a, ctx) => {
    const r = await textToSpeech({ text: a.text, lang: a.language, voice: a.voice, provider: a.provider, signal: ctx.mcpReq.signal });
    return text(`Áudio gerado por **${r.provider}**: ${r.key} → ${fileUrl(r.key)}`);
  });

  server.registerTool("media_transcribe", {
    title: "Transcrever áudio (Whisper grátis no Workers AI)",
    description: "Transcreve áudio para texto, SRT, VTT ou JSON com o Whisper large-v3-turbo do Workers AI (grátis; fallback Groq/OpenAI). 'file' = chave do KV (uploads/… ou audio/…, enviada pelo painel) ou URL https. Prefira WAV 16 kHz mono (o painel converte vídeo/áudio para isso) e até ~2 min por chamada.",
    inputSchema: z.strictObject({ file: z.string().min(3).max(500), language: z.string().max(10).optional().describe("ex.: 'pt'"), format: z.enum(["text", "srt", "vtt", "json"]).default("text"), provider: z.enum(["auto", "workers_ai", "groq", "openai"]).default("auto") }), annotations: WRITE_NET
  }, async (a, ctx) => {
    const t = await transcribe({ audio: await loadAudio(a.file, ctx.mcpReq.signal), language: a.language, format: a.format, provider: a.provider, signal: ctx.mcpReq.signal });
    return text(`${t.text}\n\n— ${t.provider}`);
  });

  server.registerTool("media_produce_video", {
    title: "Produzir vídeo completo (todas as IAs juntas)",
    description: "Um painel de IAs escreve o roteiro (um juiz funde) → IA de imagem cria uma imagem por cena → voz narra. Devolve um KIT (roteiro + imagens + áudios) e um link do painel que MONTA o vídeo no navegador (movimento, transições, narração, legendas) e baixa o arquivo — o plano gratuito do Cloudflare não roda FFmpeg. dry_run=true devolve só o roteiro. Máx. 8 cenas.",
    inputSchema: z.strictObject({
      brief: z.string().min(10).max(3000), scenes: z.number().int().min(2).max(8).default(5), aspect: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
      style: z.string().max(300).optional(), language: z.string().max(20).default("pt-BR"), narration: z.boolean().default(true), panel: z.boolean().default(true),
      image_provider: z.union([z.enum(IMAGE_PROVIDERS), z.literal("auto")]).default("auto"), tts_provider: z.enum(["auto", "gemini", "workers_ai", "openai"]).default("auto"), dry_run: z.boolean().default(false)
    }), annotations: WRITE_NET
  }, async (a, ctx) => {
    const r = await produceKit({ brief: a.brief, scenes: a.scenes, aspect: a.aspect, style: a.style, language: a.language, narration: a.narration, panel: a.panel, imageProvider: a.image_provider, ttsProvider: a.tts_provider, dryRun: a.dry_run, signal: ctx.mcpReq.signal });
    const k = r.kit;
    const link = r.kitKey ? `${(env("PUBLIC_URL") ?? "").replace(/\/+$/, "")}/?kit=${k.id}` : "";
    const lines = [
      `# ${k.title}`, k.hook ? `**Gancho:** ${k.hook}` : "", k.caption ? `**Legenda:** ${k.caption}` : "", k.hashtags?.length ? k.hashtags.map(h => (h.startsWith("#") ? h : `#${h}`)).join(" ") : "", k.music_mood ? `**Clima da trilha:** ${k.music_mood}` : "",
      "", "## Cenas", ...k.scenes.map((s, i) => `${i + 1}. (${s.seconds}s) _${s.narration}_\n   imagem: ${s.image ? fileUrl(s.image) : s.image_prompt}${s.audio ? `\n   áudio: ${fileUrl(s.audio)}` : ""}`),
      "", r.kitKey ? `## ✅ Kit pronto\n**Abra para montar e baixar o vídeo:** ${link}  _(entre com o token no painel)_` : r.dryRun ? "## Roteiro pronto (nenhuma mídia gerada)" : "",
      "", `Etapas: ${r.steps.join(" → ")}`, r.warnings.length ? `\n⚠️ ${r.warnings.join("\n⚠️ ")}` : ""
    ].filter(x => x !== "").join("\n");
    const content: ToolContent[] = [{ type: "text", text: lines }];
    const first = k.scenes.find(s => s.image)?.image;
    if (first) { const pv = await previewBlock(first); if (pv) content.push(pv); }
    return { content } as ToolResult;
  });

  server.registerTool("media_list_files", {
    title: "Listar arquivos gerados (KV)",
    description: "Lista o que as IAs geraram/enviaram e ainda não expirou: imagens, áudios, projetos (.zip), kits de vídeo e uploads.",
    inputSchema: z.strictObject({ dir: z.enum(["images", "audio", "projects", "kits", "uploads"]).default("images"), limit: z.number().int().min(1).max(100).default(30), response_format: ResponseFormat }), annotations: RO
  }, async (a) => {
    const keys = await listFiles(`${a.dir}/`, a.limit);
    const data = { dir: a.dir, count: keys.length, files: keys.map(k => ({ key: k, url: fileUrl(k) })) };
    return jsonOrText(a.response_format, data, keys.length ? `# ${a.dir} (${keys.length})\n${keys.map(k => `- ${k} → ${fileUrl(k)}`).join("\n")}` : `Nada em ${a.dir}/ (os arquivos expiram em ${env("FILES_TTL_DAYS", "7")} dias).`);
  });
}
