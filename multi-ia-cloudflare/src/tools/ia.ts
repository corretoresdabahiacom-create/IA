import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { CHARACTER_LIMIT } from "../constants.js";
import { runEnsemble } from "../orchestrator/ensemble.js";
import { zipFiles, type CodeFile } from "../orchestrator/files.js";
import { runCodeReview, runVibeCode } from "../orchestrator/vibecode.js";
import { LlamafileProvider } from "../providers/llamafile.js";
import { PROVIDER_IDS, allProviders, availableProviders, getProvider, isAvailable, noProviderHelp, pickByOrder } from "../providers/registry.js";
import { CATALOG, CATALOG_NOTE } from "../catalog.js";
import { fileUrl, newKey, putFile } from "../store.js";
import { fmtMs, slug, text } from "../util.js";
import { RO, RO_NET, ResponseFormat, WRITE_NET, fitBlocks, jsonOrText, toVisionInput } from "./shared.js";

const ProviderPick = z.enum([...PROVIDER_IDS]);

export function registerIaTools(server: McpServer): void {
  server.registerTool("ia_list_providers", {
    title: "Listar IAs de texto/código",
    description: "Lista as IAs (Claude, ChatGPT, DeepSeek, Grok, Llama, Qwen, Gemma, Gemini, llamafile na nuvem, OpenRouter, personalizada) com status, modelo e se são grátis. Llama/Qwen/DeepSeek/Gemma rodam no Workers AI sem cartão; o llamafile roda num Hugging Face Space.",
    inputSchema: z.strictObject({ response_format: ResponseFormat }), annotations: { ...RO, openWorldHint: true }
  }, async ({ response_format }) => {
    const rows = await Promise.all(allProviders().map(async p => ({ id: p.id, label: p.label, kind: p.kind, configured: p.isConfigured(), available: await isAvailable(p), model: p.defaultModel, vision: p.vision, strengths: p.strengths })));
    const md = ["# IAs de texto/código", "", ...rows.map(r => `- **${r.id}** — ${r.label} · ${r.available ? "✅ disponível" : r.configured ? "⚠️ configurada, mas não responde (llamafile dormindo? use ia_wake_llamafile)" : "❌ não configurada"} · \`${r.model}\``), "", `${rows.filter(r => r.available).length} de ${rows.length} disponíveis.`].join("\n");
    return jsonOrText(response_format, { providers: rows }, md);
  });

  server.registerTool("ia_chat", {
    title: "Conversar com uma IA específica",
    description: "Envia um prompt para UMA IA (claude, chatgpt, deepseek, grok, llama, qwen, gemma, gemini, llamafile, openrouter, custom) ou 'auto'. Aceita imagens (https, data URL ou chave do KV) em modelos com visão. Para combinar várias IAs use ia_ensemble; para projetos use ia_vibe_code.",
    inputSchema: z.strictObject({
      prompt: z.string().min(1).max(60_000), provider: z.union([ProviderPick, z.literal("auto")]).default("auto"),
      system: z.string().max(10_000).optional(), model: z.string().max(120).optional(), images: z.array(z.string()).max(4).optional(),
      temperature: z.number().min(0).max(2).default(0.4), max_tokens: z.number().int().min(16).max(8192).default(2048), show_reasoning: z.boolean().default(false)
    }), annotations: RO_NET
  }, async (a, ctx) => {
    const p = a.provider === "auto" ? pickByOrder(await availableProviders()) : getProvider(a.provider);
    if (!p) throw new Error(noProviderHelp());
    if (!(await isAvailable(p))) throw new Error(`${p.label} não está disponível agora. Use ia_list_providers${p.id === "llamafile" ? " ou ia_wake_llamafile" : ""}.`);
    const images = a.images ? await Promise.all(a.images.map(toVisionInput)) : undefined;
    if (images?.length && !p.vision) throw new Error(`${p.label} não aceita imagens. Use claude, chatgpt, gemini, grok ou openrouter.`);
    const r = await p.chat({ messages: [...(a.system ? [{ role: "system" as const, content: a.system }] : []), { role: "user", content: a.prompt, images }], model: a.model, temperature: a.temperature, maxTokens: a.max_tokens, signal: ctx.mcpReq.signal });
    const reasoning = a.show_reasoning && r.reasoning ? `\n\n<details><summary>Raciocínio</summary>\n\n${r.reasoning}\n\n</details>` : "";
    return text(`${r.text}${reasoning}\n\n— ${p.label} · \`${r.model}\` · ${fmtMs(r.ms)}`);
  });

  server.registerTool("ia_ensemble", {
    title: "Painel de IAs (todas trabalhando juntas)",
    description: "Pergunta a TODAS as IAs disponíveis em paralelo e um juiz funde as respostas numa só (com notas de divergência). mode='all' devolve cada resposta separada. Falha de uma IA não derruba as demais.",
    inputSchema: z.strictObject({
      prompt: z.string().min(1).max(30_000), providers: z.array(ProviderPick).max(13).optional(), judge: ProviderPick.optional(),
      mode: z.enum(["synthesize", "all"]).default("synthesize"), system: z.string().max(6000).optional(), max_tokens: z.number().int().min(64).max(8192).default(2048)
    }), annotations: RO_NET
  }, async (a, ctx) => {
    const r = await runEnsemble({ prompt: a.prompt, system: a.system, providers: a.providers, judge: a.judge, mode: a.mode, maxTokens: a.max_tokens, signal: ctx.mcpReq.signal });
    const blocks = r.mode === "all" ? r.candidates.map(c => `### ${c.provider} (${c.model}, ${fmtMs(c.ms)})\n${c.text}`) : [];
    const { shown, omitted } = fitBlocks(blocks);
    const meta = `— Painel: ${r.candidates.map(c => c.provider).join(", ")}${r.judge ? ` · juiz: ${r.judge}` : ""}${r.failed.length ? `\n— Falharam: ${r.failed.map(f => `${f.provider} (${f.error.slice(0, 120)})`).join("; ")}` : ""}`;
    return text(`${r.mode === "all" ? "" : r.answer + "\n\n"}${shown.join("\n\n")}${omitted ? `\n\n(+${omitted} respostas omitidas)` : ""}\n\n${meta}`);
  });

  server.registerTool("ia_vibe_code", {
    title: "Vibe code com várias IAs (Claude + ChatGPT + DeepSeek + Grok + Llama + Qwen…)",
    description: "Pipeline de 'vibe coding': arquiteto planeja + checklist de aceite → várias IAs implementam em paralelo → revisão cruzada → fusão → auditoria do que ficou de fora com correção automática. Devolve os arquivos e um .zip para baixar (guardado 7 dias). Plano gratuito: no máx. ~14 chamadas de IA por execução.",
    inputSchema: z.strictObject({
      task: z.string().min(10).max(20_000), project_name: z.string().min(1).max(60).optional(), language: z.string().max(20).default("pt-BR"),
      context_files: z.array(z.strictObject({ path: z.string().max(200), content: z.string().max(30_000) })).max(10).optional().describe("Arquivos existentes para dar contexto"),
      implementers: z.array(ProviderPick).max(8).optional(), planner: ProviderPick.optional(),
      max_implementers: z.number().int().min(1).max(5).default(3), audit_rounds: z.number().int().min(0).max(2).default(1)
    }), annotations: WRITE_NET
  }, async (a, ctx) => {
    const r = await runVibeCode({ task: a.task, language: a.language, contextFiles: a.context_files as CodeFile[] | undefined, implementers: a.implementers, planner: a.planner, maxImplementers: a.max_implementers, auditRounds: a.audit_rounds, signal: ctx.mcpReq.signal });
    const name = slug(a.project_name ?? a.task.slice(0, 40));
    const key = newKey("projects", "zip", name);
    await putFile(key, zipFiles(r.files, name), 7 * 86400);
    const audit = r.audits.map(x => `- Rodada ${x.round}: ${x.ok ? "✅ aprovado" : `⚠️ faltava: ${[...x.missing, ...x.bugs].slice(0, 6).join("; ") || "—"}${x.fixed ? " → corrigido" : " → sem correção"}`}`).join("\n") || "- (auditoria desativada)";
    const head = [
      `# Projeto gerado: ${r.plan.summary}`, r.plan.stack ? `**Stack:** ${r.plan.stack}` : "",
      `**Arquiteto/juiz:** ${r.planner} · **Implementaram:** ${r.implementers.map(i => `${i.provider} (${i.files} arq.)`).join(", ")}${r.merger ? ` · **Mescla:** ${r.merger}` : ""}`,
      `**Download (.zip):** ${fileUrl(key)}  _(exige o token; expira em 7 dias)_`, "", "## Checklist de aceite", ...r.plan.acceptance.map(x => `- ${x}`), "", "## Auditoria", audit,
      r.failed.length ? `\n## Avisos\n${r.failed.map(f => `- ${f.provider} (${f.stage}): ${f.error.slice(0, 200)}`).join("\n")}` : "", r.notes ? `\n## Notas\n${r.notes}` : "", "", "## Arquivos"
    ].filter(Boolean).join("\n");
    const { shown, omitted } = fitBlocks(r.files.map(f => `### ${f.path}\n\`\`\`\n${f.content}\`\`\``), head.length + 400);
    const out = `${head}\n${shown.join("\n\n")}${omitted ? `\n\n(+${omitted} arquivo(s) só no .zip: ${r.files.slice(shown.length).map(f => f.path).join(", ")})` : ""}`;
    return text(out.length > CHARACTER_LIMIT * 1.2 ? out.slice(0, CHARACTER_LIMIT) : out);
  });

  server.registerTool("ia_code_review", {
    title: "Revisão de código por várias IAs",
    description: "Envia um código para várias IAs revisarem em paralelo e devolve os problemas por IA, com severidade e correção sugerida.",
    inputSchema: z.strictObject({ code: z.string().min(1).max(60_000), goal: z.string().max(2000).optional(), reviewers: z.array(ProviderPick).max(8).optional() }), annotations: RO_NET
  }, async (a, ctx) => {
    const r = await runCodeReview({ code: a.code, goal: a.goal, reviewers: a.reviewers, signal: ctx.mcpReq.signal });
    const { shown, omitted } = fitBlocks(r.reviews.map(v => `### ${v.reviewer}${v.score !== undefined ? ` — nota ${v.score}/10` : ""}\n${v.issues.length ? v.issues.map(i => `- **${i.severity}** ${i.file ? `\`${i.file}\` ` : ""}${i.description}${i.fix ? `\n  ↳ correção: ${i.fix}` : ""}`).join("\n") : v.raw ?? "Sem problemas relevantes."}`));
    return text(`${shown.join("\n\n")}${omitted ? `\n\n(+${omitted} revisões omitidas)` : ""}${r.failed.length ? `\n\nFalharam: ${r.failed.map(f => f.provider).join(", ")}` : ""}`);
  });

  server.registerTool("ia_vision_describe", {
    title: "Analisar imagem com IA de visão",
    description: "Descreve ou responde perguntas sobre uma imagem usando a melhor IA com visão disponível (Gemini grátis, Claude, ChatGPT, Grok, OpenRouter). 'image' = URL https, data URL ou chave do KV (images/…).",
    inputSchema: z.strictObject({ image: z.string().max(3_000_000), question: z.string().max(4000).default("Descreva esta imagem em detalhes e aponte qualquer problema visual."), provider: z.union([ProviderPick, z.literal("auto")]).default("auto") }), annotations: RO_NET
  }, async (a, ctx) => {
    const avail = (await availableProviders()).filter(p => p.vision);
    const p = a.provider === "auto" ? pickByOrder(avail, ["gemini", "claude", "chatgpt", "grok", "openrouter"]) : getProvider(a.provider);
    if (!p || !p.vision) throw new Error("Nenhuma IA com visão disponível. Defina GEMINI_API_KEY (grátis, sem cartão) ou outra chave com visão.");
    const r = await p.chat({ messages: [{ role: "user", content: a.question, images: [await toVisionInput(a.image)] }], maxTokens: 1500, signal: ctx.mcpReq.signal });
    return text(`${r.text}\n\n— ${p.label} · ${fmtMs(r.ms)}`);
  });

  server.registerTool("ia_embed", {
    title: "Embeddings e similaridade (Workers AI grátis)",
    description: "Gera embeddings multilíngues (BGE-M3 no Workers AI, grátis; ou ChatGPT/Gemini) e devolve a matriz de similaridade por cosseno.",
    inputSchema: z.strictObject({ texts: z.array(z.string().min(1).max(4000)).min(2).max(10), provider: z.enum(["workers_ai", "chatgpt", "gemini"]).default("workers_ai"), response_format: ResponseFormat }), annotations: RO_NET
  }, async (a, ctx) => {
    const p = a.provider === "workers_ai" ? allProviders().find(x => x.id === "gemma")! : getProvider(a.provider);
    if (!p.embed || !p.isConfigured()) throw new Error(`${p.label} indisponível para embeddings.`);
    const vecs = await p.embed(a.texts, ctx.mcpReq.signal);
    const cos = (x: number[], y: number[]) => { let d = 0, nx = 0, ny = 0; for (let i = 0; i < x.length; i++) { d += x[i] * y[i]; nx += x[i] * x[i]; ny += y[i] * y[i]; } return d / (Math.sqrt(nx * ny) || 1); };
    const m = vecs.map(v => vecs.map(w => Number(cos(v, w).toFixed(4))));
    const md = [`Dimensão: ${vecs[0]?.length ?? 0} · provedor: ${a.provider}`, "", "| |" + a.texts.map((_, i) => ` T${i + 1} |`).join(""), "|---|" + a.texts.map(() => "---|").join(""), ...m.map((row, i) => `| T${i + 1} |` + row.map(v => ` ${v} |`).join(""))].join("\n");
    return jsonOrText(a.response_format, { provider: a.provider, dimension: vecs[0]?.length ?? 0, similarity: m }, md);
  });

  server.registerTool("ia_free_catalog", {
    title: "Catálogo de IAs grátis (chat, imagem, vídeo)",
    description: "Lista as IAs grátis (a sua lista): link, se pede cadastro, limites e como cada uma se liga a este projeto — 'integrada' (API oficial grátis), 'equivalente' (mesmo modelo por outro caminho grátis), 'opcional-paga' ou 'sem-api' (só o site; não dá para automatizar sem violar os termos).",
    inputSchema: z.strictObject({ category: z.enum(["all", "chat", "imagem", "video"]).default("all"), only_integrated: z.boolean().default(false).describe("Só as que funcionam via API neste projeto"), response_format: ResponseFormat }), annotations: RO
  }, async (a) => {
    const rows = CATALOG.filter(c => (a.category === "all" || c.categories.includes(a.category)) && (!a.only_integrated || ["integrada", "equivalente"].includes(c.api.status)));
    const badge = { integrada: "✅ integrada", equivalente: "🟰 equivalente", "opcional-paga": "💳 opcional (paga)", "sem-api": "🔗 só o site" } as const;
    const md = [`# IAs grátis (${rows.length})`, "", ...rows.map(c => `- **${c.name}** (${c.categories.join("/")}) — ${c.login === "sem" ? "sem cadastro" : c.login === "gratis" ? "cadastro grátis" : "exige conta"} · ${badge[c.api.status]}\n  ${c.note}\n  ${c.api.detail}\n  ${c.url}`), "", CATALOG_NOTE].join("\n");
    return jsonOrText(a.response_format, { entries: rows, note: CATALOG_NOTE }, md);
  });

  server.registerTool("ia_wake_llamafile", {
    title: "Acordar o llamafile (Hugging Face Space)",
    description: "O Space gratuito dorme após dias sem uso. Esta ferramenta chama o /health e espera até ~25 s o llamafile responder (o carregamento do modelo pode levar 1–3 min: se não subir, chame de novo).",
    inputSchema: z.strictObject({ wait_sec: z.number().int().min(3).max(28).default(25) }), annotations: RO_NET
  }, async ({ wait_sec }) => {
    const p = allProviders().find(x => x.id === "llamafile");
    if (!(p instanceof LlamafileProvider)) throw new Error("llamafile não configurado: defina a variável LLAMAFILE_URL (URL do seu Hugging Face Space) e, se criou, o secret LLAMAFILE_API_KEY.");
    const r = await p.wake(wait_sec * 1000);
    return text(r.up ? `✅ llamafile no ar (${(r.waitedMs / 1000).toFixed(1)}s).` : `⏳ Ainda acordando após ${(r.waitedMs / 1000).toFixed(0)}s — o Space está iniciando/carregando o modelo. Tente de novo em ~1 minuto.`);
  });
}
