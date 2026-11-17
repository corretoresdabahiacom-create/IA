/** Auditoria do critério de aceite — "ficou algo de fora?" (requisitos × ferramentas × variáveis × README × painel × deploy). */
import fs from "node:fs";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { MOCK_PORT, startMock } from "./mock.js";
import { ROOT, startWorker, testVars } from "./lib.js";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
let problems = 0, checks = 0;
const check = (label: string, cond: unknown, detail = "") => { checks++; if (cond) console.log(`  ✔ ${label}`); else { problems++; console.log(`  ✘ ${label} ${detail}`); } };

const mock = await startMock();
const worker = await startWorker(8802, testVars(`http://127.0.0.1:${MOCK_PORT}`));
const client = new Client({ name: "verify", version: "1" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${worker.base}/mcp`), { requestInit: { headers: { Authorization: "Bearer test-token" } } }));
try {
  const tools = (await client.listTools()).tools.map(t => t.name);
  const src = walk(path.join(ROOT, "src")).map(f => fs.readFileSync(f, "utf8")).join("\n");
  const readme = read("README.md"), ui = read("public/index.html"), wr = read("wrangler.jsonc"), dev = read(".dev.vars.example");

  console.log("\n[1] Requisitos do pedido");
  const req: [string, string[]][] = [
    ["Llamafile na nuvem (Space) + acordar", ["ia_wake_llamafile", "ia_chat"]],
    ["Vibe code estilo Claude/ChatGPT/DeepSeek/Grok/Llama (+Qwen/Gemma/Gemini)", ["ia_vibe_code", "ia_chat", "ia_ensemble", "ia_code_review"]],
    ["Todas as IAs trabalhando em conjunto", ["ia_ensemble", "ia_vibe_code", "media_produce_video"]],
    ["Criar fotos/imagens", ["media_generate_image"]],
    ["Criar vídeos (roteiro+imagens+voz no servidor; montagem no painel)", ["media_produce_video"]],
    ["Voz: narração e transcrição (Whisper do repositório do vídeo)", ["media_text_to_speech", "media_transcribe"]],
    ["Visão e embeddings", ["ia_vision_describe", "ia_embed"]],
    ["Diagnóstico e arquivos", ["ia_health", "ia_list_providers", "media_list_files"]],
    ["Catálogo das IAs grátis (lista do usuário)", ["ia_free_catalog"]]
  ];
  for (const [label, need] of req) check(label, need.every(n => tools.includes(n)), `faltando: ${need.filter(n => !tools.includes(n)).join(", ")}`);
  for (const id of ["claude", "chatgpt", "deepseek", "grok", "llama", "qwen", "gemma", "gemini", "mistral", "huggingface", "llamafile", "openrouter"]) check(`provedor registrado: ${id}`, src.includes(`"${id}"`));
  check("montagem de fotos no painel (colagem 4 layouts + edição)", ["makeCollage", "polaroid", "strip_h", "strip_v", "editPhoto"].every(k => ui.includes(k)));
  check("montagem de vídeo no painel (transições, Ken Burns, áudio, legendas)", ["renderVideo", "MediaRecorder", "drawTransition", "srtToCues", "drawSubtitle"].every(k => ui.includes(k)));

  const cat = fs.readFileSync(path.join(ROOT, "src/catalog.ts"), "utf8");
  const names = ["ChatGPT", "Gemini", "Perplexity", "Duck.ai", "HuggingChat", "Copilot", "Claude", "DeepSeek", "Meta AI", "Mistral Le Chat", "Grok", "Perchance", "Raphael AI", "Craiyon", "Microsoft Designer", "Ideogram", "Adobe Firefly", "Leonardo", "Upsampler", "Vidnoz", "Google Flow", "Kling", "PixVerse", "HeyGen", "Runway"];
  for (const n of names) check(`catálogo inclui ${n} (da lista do usuário)`, cat.includes(`name: "${n}"`));
  console.log("\n[2] Sem cartão / sem pago");
  check("sem resquício de Firebase/Cloud Run/pendrive no código, painel e config", !/firebase|cloud run|pendrive|gcloud|Blaze/i.test(src + ui + wr + dev + read("deploy-cloudflare.ps1")));
  check("wrangler: Workers AI + KV + assets + cron, sem R2/D1/Containers/Queues pagos", wr.includes('"ai"') && wr.includes("kv_namespaces") && wr.includes("assets") && wr.includes("crons") && !/r2_buckets|containers|queues|hyperdrive|vectorize/i.test(wr));
  check("llamafile exige chave (start.sh recusa subir sem LLAMAFILE_API_KEY)", read("hf-space/start.sh").includes("LLAMAFILE_API_KEY") && read("hf-space/start.sh").includes("exit 1"));
  check("start.sh só usa flags validados no binário v0.10.1", ["--server", "-m model.gguf", "--host", "--port", "--api-key", "-c ", "-np", "-t "].every(f => read("hf-space/start.sh").includes(f)));
  check("Space: Dockerfile, README com sdk docker e app_port", fs.existsSync(path.join(ROOT, "hf-space/Dockerfile")) && /sdk: docker/.test(read("hf-space/README.md")) && /app_port: 7860/.test(read("hf-space/README.md")));
  check("deploy: login, wrangler deploy, secrets", ["wrangler login", "wrangler deploy", "secret put MCP_AUTH_TOKEN"].every(k => read("deploy-cloudflare.ps1").includes(k)));

  console.log("\n[3] Variáveis documentadas");
  const used = [...new Set([...src.matchAll(/env(?:Int|Bool|List)?\("([A-Z0-9_]+)"/g)].map(m => m[1]))];
  for (const v of used) check(`${v} documentada (README, wrangler ou .dev.vars.example)`, readme.includes(v) || wr.includes(v) || dev.includes(v));

  console.log("\n[4] README e painel cobrem as ferramentas");
  for (const t of tools) check(`README documenta ${t}`, readme.includes(t));
  for (const t of ["ia_health", "ia_vibe_code", "ia_code_review", "ia_chat", "ia_ensemble", "ia_vision_describe", "ia_wake_llamafile", "media_generate_image", "media_produce_video", "media_text_to_speech", "media_transcribe", "media_list_files", "ia_free_catalog"]) check(`painel usa ${t}`, ui.includes(`"${t}"`));
} catch (e) { problems++; console.error("erro:", e instanceof Error ? e.message : e); }
finally { await client.close().catch(() => undefined); worker.stop(); mock.close(); }
console.log(`\n${problems === 0 ? "✅" : "❌"} ${checks - problems}/${checks} itens OK${problems ? ` — ${problems} pendência(s)` : " — nada ficou de fora"}`);
process.exitCode = problems ? 1 : 0;
