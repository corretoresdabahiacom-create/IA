/** Teste de ponta a ponta do Worker (runtime workerd real) com IAs simuladas: todas as ferramentas MCP, segurança e erros. */
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { MOCK_PORT, startMock, wav } from "./mock.js";
import { startWorker, testVars } from "./lib.js";

const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const mock = await startMock();
const worker = await startWorker(8799, testVars(MOCK));
const AUTH = { Authorization: "Bearer test-token" };
let passed = 0;
const ok = (n: string, c: unknown, extra = "") => { assert.ok(c, `${n} ${extra}`); passed++; console.log(`  ✔ ${n}`); };

const client = new Client({ name: "test", version: "1" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${worker.base}/mcp`), { requestInit: { headers: AUTH } }));
type R = Awaited<ReturnType<typeof client.callTool>>;
const txt = (r: R) => (r.content as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text).join("\n");
const call = (name: string, args: Record<string, unknown> = {}): Promise<R> => client.callTool({ name, arguments: args });
const must = async (name: string, args: Record<string, unknown> = {}) => { const r = await call(name, args); assert.ok(!r.isError, `${name} falhou: ${txt(r).slice(0, 700)}`); return r; };
const mustFail = async (label: string, name: string, args: Record<string, unknown>, re: RegExp) => { const r = await call(name, args); assert.ok(r.isError, `${label} deveria falhar`); assert.match(txt(r), re, `${label}: ${txt(r).slice(0, 300)}`); passed++; console.log(`  ✔ ${label}`); };
const get = (p: string, h: Record<string, string> = AUTH) => fetch(`${worker.base}${p}`, { headers: h });

try {
  console.log("\n[1] Segurança do Worker");
  const health = await (await fetch(`${worker.base}/api/health`)).json() as { ok: boolean; tokenConfigured: boolean };
  ok("/api/health é público e informa token configurado", health.ok && health.tokenConfigured);
  ok("/mcp sem token → 401", (await fetch(`${worker.base}/mcp`, { method: "POST", body: "{}" })).status === 401);
  ok("/mcp com token errado → 401", (await fetch(`${worker.base}/mcp`, { method: "POST", headers: { Authorization: "Bearer x" }, body: "{}" })).status === 401);
  ok("/files sem token → 401", (await fetch(`${worker.base}/files/images/x.png`)).status === 401);
  ok("/api/upload sem token → 401", (await fetch(`${worker.base}/api/upload?name=a.wav`, { method: "PUT", body: "x" })).status === 401);
  const evil = await fetch(`${worker.base}/mcp`, { method: "POST", headers: { ...AUTH, Origin: "https://site-malicioso.com", "Content-Type": "application/json" }, body: "{}" });
  ok("origem de outro site → 403 mesmo com token", evil.status === 403);
  const t = await fetch(`${worker.base}/files/images/nao-existe.png?t=test-token`);
  ok("token também aceito via ?t= (para <img>/<audio>)", t.status === 404);
  ok("chave de arquivo inválida (path traversal) → 404", (await get("/files/..%2f..%2fetc%2fpasswd")).status === 404 && (await get("/files/images/..%2fsecret")).status === 404);
  const page = await get("/", {});
  ok("painel é servido sem token (para digitar o token) com CSP", page.ok && (page.headers.get("content-security-policy") ?? "").includes("default-src 'self'"));

  console.log("\n[2] Ferramentas registradas");
  const { tools } = await client.listTools();
  const expected = ["ia_health", "ia_list_providers", "ia_chat", "ia_ensemble", "ia_vibe_code", "ia_code_review", "ia_vision_describe", "ia_embed", "ia_wake_llamafile", "media_generate_image", "media_text_to_speech", "media_transcribe", "media_produce_video", "media_list_files", "ia_free_catalog"];
  for (const n of expected) ok(`tool ${n}`, tools.some(x => x.name === n));
  ok("todas com título, descrição e annotations", tools.every(x => x.title && x.description && x.annotations));
  ok("resources e prompts", (await client.listResources()).resources.length === 2 && (await client.listPrompts()).prompts.length === 2);

  console.log("\n[3] IAs de texto (Workers AI grátis + llamafile + Gemini)");
  const lp = await must("ia_list_providers", { response_format: "json" });
  const prov = (lp.structuredContent as { providers: { id: string; available: boolean }[] }).providers;
  for (const id of ["llama", "qwen", "deepseek", "gemma", "gemini", "mistral", "huggingface", "llamafile"]) ok(`provedor ${id} disponível sem cartão`, prov.find(p => p.id === id)?.available);
  for (const id of ["claude", "chatgpt", "grok"]) ok(`${id} indisponível sem chave (pago, opcional)`, prov.find(p => p.id === id)?.available === false);
  ok("ia_chat llama (Workers AI)", /llama/i.test(txt(await must("ia_chat", { prompt: "oi", provider: "llama" }))));
  ok("ia_chat qwen", /qwen/i.test(txt(await must("ia_chat", { prompt: "oi", provider: "qwen" }))));
  ok("ia_chat deepseek (R1 distill)", /deepseek/i.test(txt(await must("ia_chat", { prompt: "oi", provider: "deepseek" }))));
  const lfChat = txt(await must("ia_chat", { prompt: "oi", provider: "llamafile", show_reasoning: true }));
  ok("ia_chat llamafile (Space): resposta limpa, raciocínio <think> separado", /Resposta de llamafile/.test(lfChat) && !/^<think>/.test(lfChat) && /Raciocínio/.test(lfChat) && /pensando muito/.test(lfChat), lfChat);
  const ens = txt(await must("ia_ensemble", { prompt: "Qual a melhor arquitetura?" }));
  ok("ia_ensemble funde com juiz", /Resposta final fundida/.test(ens), ens.slice(-300));
  ok("painel com 8 IAs grátis (inclui Mistral e Hugging Face)", (ens.match(/Painel: (.*)/)?.[1].split(",").length ?? 0) >= 8 && /mistral/.test(ens) && /huggingface/.test(ens), ens.slice(-300));
  ok("ia_chat mistral (API oficial grátis)", /Resposta de mistral/.test(txt(await must("ia_chat", { prompt: "oi", provider: "mistral" }))));
  ok("ia_chat huggingface (modelos abertos)", /Resposta de hf/.test(txt(await must("ia_chat", { prompt: "oi", provider: "huggingface" }))));
  ok("ia_ensemble mode=all", /### llama/.test(txt(await must("ia_ensemble", { prompt: "x", mode: "all" }))));

  console.log("\n[4] Vibe code");
  const vibe = txt(await must("ia_vibe_code", { task: "Criar um app de tarefas simples em Node com testes", project_name: "app-teste", audit_rounds: 1 }));
  ok("vibe: planeja, implementa em paralelo e funde", /Arquiteto\/juiz:\*\* gemini/.test(vibe) && /Implementaram:/.test(vibe) && /Mescla:/.test(vibe), vibe.slice(0, 600));
  ok("vibe: auditoria achou o que faltava e corrigiu", /faltava: existe tests\.js.*corrigido/.test(vibe), vibe);
  const zipUrl = vibe.match(/Download \(\.zip\):\*\* (\S+)/)?.[1] ?? "";
  const zipPath = new URL(zipUrl).pathname;
  const zres = await get(`${zipPath}`);
  ok("zip é entregue pelo /files com token", zres.ok && (zres.headers.get("content-type") ?? "").includes("zip") && /attachment/.test(zres.headers.get("content-disposition") ?? ""));
  const zf = path.join(os.tmpdir(), `mia-${Date.now()}.zip`);
  fs.writeFileSync(zf, Buffer.from(await zres.arrayBuffer()));
  const listing = execFileSync("unzip", ["-l", zf]).toString();
  ok("ZIP válido (unzip real): app.js, README.md e tests.js", ["app-teste/app.js", "app-teste/README.md", "app-teste/tests.js"].every(f => listing.includes(f)), listing);
  execFileSync("unzip", ["-tq", zf]);
  ok("ZIP passa no teste de integridade (CRC)", true);
  ok("ia_code_review", /### llama/.test(txt(await must("ia_code_review", { code: "function a(){return 1}", reviewers: ["llama", "qwen"] }))));
  ok("ia_vision_describe (Gemini, data URL)", /imagem|Resposta/.test(txt(await must("ia_vision_describe", { image: "data:image/png;base64,iVBORw0KGgo=" }))));
  const emb = await must("ia_embed", { texts: ["gato", "cachorro"], response_format: "json" });
  ok("ia_embed (BGE-M3 grátis)", (emb.structuredContent as { similarity: number[][] }).similarity.length === 2);
  ok("ia_wake_llamafile", /no ar/.test(txt(await must("ia_wake_llamafile", { wait_sec: 5 }))));

  console.log("\n[5] Imagem, voz, transcrição");
  const img1 = await must("media_generate_image", { prompt: "gato astronauta", aspect: "1:1" });
  const k1 = txt(img1).match(/(images\/\S+\.(?:png|jpg))/)?.[1] ?? "";
  const r1 = await get(`/files/${k1}`);
  const b1 = Buffer.from(await r1.arrayBuffer());
  ok("imagem 1:1 (FLUX) salva e servida com magic bytes de PNG", r1.ok && b1[0] === 0x89 && b1[1] === 0x50, k1);
  ok("devolve miniatura inline ao cliente MCP", (img1.content as { type: string }[]).some(c => c.type === "image"));
  const img2 = await must("media_generate_image", { prompt: "praia", aspect: "9:16" });
  const k2 = txt(img2).match(/(images\/\S+\.png)/)?.[1] ?? "";
  const b2 = Buffer.from(await (await get(`/files/${k2}`)).arrayBuffer());
  ok("imagem 9:16 usa SDXL com tamanho 576x1024 (mock devolve 72x128)", b2.readUInt32BE(16) === 72 && b2.readUInt32BE(20) === 128, `${b2.readUInt32BE(16)}x${b2.readUInt32BE(20)}`);
  const hfImg = await must("media_generate_image", { prompt: "casa", aspect: "9:16", provider: "huggingface" });
  const kh = txt(hfImg).match(/(images\/\S+\.png)/)?.[1] ?? "";
  const bh = Buffer.from(await (await get(`/files/${kh}`)).arrayBuffer());
  ok("imagem pelo Hugging Face (FLUX) com tamanho 576x1024 pedido (mock 72x128)", /huggingface/.test(txt(hfImg)) && bh.readUInt32BE(16) === 72 && bh.readUInt32BE(20) === 128, kh);
  const cat = await must("ia_free_catalog", { response_format: "json" });
  const entries = (cat.structuredContent as { entries: { name: string; categories: string[]; url: string; api: { status: string; provider?: string } }[] }).entries;
  const by = (n: string) => entries.find(e => e.name === n)!;
  ok("catálogo com as 25 IAs da lista", entries.length >= 25, String(entries.length));
  ok("todas com link https", entries.every(e => /^https:\/\//.test(e.url)));
  ok("Gemini e Mistral marcadas como integradas; Perplexity como só o site", by("Gemini").api.status === "integrada" && by("Mistral Le Chat").api.status === "integrada" && by("Perplexity").api.status === "sem-api");
  ok("Claude/ChatGPT/Grok marcadas como opcional paga; Meta AI/DeepSeek/HuggingChat/Raphael como equivalente", ["Claude", "ChatGPT", "Grok"].every(n => by(n).api.status === "opcional-paga") && ["Meta AI", "DeepSeek", "HuggingChat", "Raphael AI"].every(n => by(n).api.status === "equivalente"));
  const provIds = (prov as { id: string }[]).map(p => p.id);
  const imgIds = ["workers_ai", "gemini", "huggingface", "openai", "grok"];
  ok("todo provedor citado no catálogo existe (texto ou imagem)", entries.filter(e => e.api.provider).every(e => provIds.includes(e.api.provider!) || imgIds.includes(e.api.provider!)));
  ok("filtro por categoria vídeo", ((await must("ia_free_catalog", { category: "video", response_format: "json" })).structuredContent as { entries: { categories: string[] }[] }).entries.every(e => e.categories.includes("video")));
  const tts = txt(await must("media_text_to_speech", { text: "Olá mundo, isto é um teste.", language: "pt" }));
  ok("TTS em português usa Gemini e gera WAV", /gemini/.test(tts) && (Buffer.from(await (await get(`/files/${tts.match(/(audio\/\S+\.wav)/)?.[1]}`)).arrayBuffer())).subarray(0, 4).toString() === "RIFF", tts);
  const tts2 = txt(await must("media_text_to_speech", { text: "Hello world", language: "en", provider: "workers_ai" }));
  ok("TTS em inglês pelo MeloTTS grátis", /workers_ai/.test(tts2));
  await mustFail("MeloTTS recusa português com instrução clara", "media_text_to_speech", { text: "Olá", language: "pt", provider: "workers_ai" }, /não fala português|GEMINI_API_KEY/);
  const up = await fetch(`${worker.base}/api/upload?name=${encodeURIComponent("minha fala.wav")}`, { method: "PUT", headers: AUTH, body: wav(2) });
  const upj = await up.json() as { key: string };
  ok("upload de áudio vai para o KV", up.ok && /^uploads\/.+\.wav$/.test(upj.key), JSON.stringify(upj));
  ok("upload .exe recusado (415)", (await fetch(`${worker.base}/api/upload?name=a.exe`, { method: "PUT", headers: AUTH, body: "x" })).status === 415);
  const tr = txt(await must("media_transcribe", { file: upj.key, language: "pt" }));
  ok("media_transcribe (Whisper grátis)", /texto transcrito de teste/.test(tr) && /workers_ai/.test(tr), tr);
  const srt = txt(await must("media_transcribe", { file: upj.key, format: "srt" }));
  ok("transcrição em SRT com tempos", /1\n00:00:00,000 --> 00:00:01,200\ntexto transcrito de teste/.test(srt), srt);
  ok("transcrição em VTT", /^WEBVTT/.test(txt(await must("media_transcribe", { file: upj.key, format: "vtt" }))));
  await mustFail("transcrever arquivo inexistente → erro claro", "media_transcribe", { file: "uploads/nao_existe_123.wav" }, /não encontrado/);
  await mustFail("URL privada bloqueada (SSRF)", "media_transcribe", { file: "http://127.0.0.1/x.wav" }, /bloqueada/);

  console.log("\n[6] Produção de vídeo (kit) e arquivos");
  const dry = txt(await must("media_produce_video", { brief: "Como economizar energia em casa, dicas rápidas", scenes: 3, dry_run: true }));
  ok("dry_run devolve só o roteiro", /Cena número 1/.test(dry) && /Roteiro pronto/.test(dry) && !/Kit pronto/.test(dry), dry);
  const prod = txt(await must("media_produce_video", { brief: "Como economizar energia em casa, dicas rápidas", scenes: 3 }));
  ok("kit pronto com link do painel", /Kit pronto/.test(prod) && /https:\/\/multi-ia\.exemplo\.workers\.dev\/\?kit=/.test(prod), prod);
  ok("etapas: roteiro por painel, 3 imagens, 3 narrações", /roteiro\/storyboard: .*\+.*juiz/.test(prod) && /imagens: 3\/3/.test(prod) && /narração: 3\/3/.test(prod), prod);
  const kitId = prod.match(/\?kit=(\S+)/)?.[1]?.replace(/[)_*]+$/, "") ?? "";
  const kit = await (await get(`/files/kits/${kitId}.json`)).json() as { scenes: { image: string; audio: string; narration: string }[]; aspect: string };
  ok("kit no KV: 3 cenas com imagem e áudio acessíveis", kit.scenes.length === 3 && (await Promise.all(kit.scenes.flatMap(s => [get(`/files/${s.image}`), get(`/files/${s.audio}`)]))).every(r => r.ok));
  const lf = await must("media_list_files", { dir: "images", response_format: "json" });
  ok("media_list_files lista o KV", (lf.structuredContent as { count: number }).count >= 5);

  console.log("\n[7] Diagnóstico");
  const h = await must("ia_health", { response_format: "json" });
  const caps = (h.structuredContent as { capabilities: { id: string; ok: boolean }[] }).capabilities;
  for (const id of ["vibe_code_multi", "workers_ai", "llama", "qwen", "deepseek", "gemma", "gemini", "llamafile", "image_gen", "tts_pt", "stt", "browser_montage", "storage", "produce_video"]) ok(`capacidade ${id}`, caps.find(c => c.id === id)?.ok, JSON.stringify(caps.find(c => c.id === id)));
  ok("Claude/ChatGPT/Grok aparecem como opcionais pagos", caps.filter(c => ["claude", "chatgpt", "grok"].includes(c.id)).every(c => !c.ok));
  await mustFail("input inválido vira erro legível", "ia_chat", { prompt: "" }, /validation|Too small|>=1|too_small/i);

  console.log("\n[8] Modo degradado (sem Workers AI e sem chaves)");
  const bare = await startWorker(8798, { MCP_AUTH_TOKEN: "test-token", FILES_TTL_DAYS: "1" });
  const c2 = new Client({ name: "bare", version: "1" });
  await c2.connect(new StreamableHTTPClientTransport(new URL(`${bare.base}/mcp`), { requestInit: { headers: AUTH } }));
  const chat = await c2.callTool({ name: "ia_chat", arguments: { prompt: "oi" } });
  ok("sem nenhuma IA → ajuda cita o binding [ai] e wrangler secret", chat.isError && /binding \[ai\]/.test(txt(chat)) && /wrangler secret put/.test(txt(chat)), txt(chat));
  const noTok = await startWorker(8797, {});
  const nt = await fetch(`${noTok.base}/mcp`, { method: "POST", headers: AUTH, body: "{}" });
  ok("sem MCP_AUTH_TOKEN configurado o Worker recusa tudo (503), não fica aberto", nt.status === 503 && /wrangler secret put MCP_AUTH_TOKEN/.test(await nt.text()));
  await c2.close(); bare.stop(); noTok.stop();

  console.log(`\n✅ ${passed} verificações passaram`);
} catch (e) {
  console.error("\n❌ FALHOU:", e instanceof Error ? e.message : e, "\n--- log do wrangler (final) ---\n", worker.log().slice(-1800));
  process.exitCode = 1;
} finally {
  await client.close().catch(() => undefined);
  worker.stop(); mock.close();
}
