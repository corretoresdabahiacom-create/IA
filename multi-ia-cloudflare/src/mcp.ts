import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { allProviders, isAvailable } from "./providers/registry.js";
import { registerIaTools } from "./tools/ia.js";
import { registerMediaTools } from "./tools/media.js";
import { capabilityReport, registerSystemTools } from "./tools/system.js";

const INSTRUCTIONS = `Servidor multi-IA 100% gratuito (Cloudflare Workers, sem cartão). Fluxo recomendado:
1) ia_health. 2) Código: ia_vibe_code (várias IAs planejam, implementam, revisam, fundem e auditam) ou ia_ensemble para qualquer pergunta.
3) Mídia: media_produce_video (roteiro + imagens + voz; a montagem final é feita no painel, no navegador), media_generate_image, media_text_to_speech, media_transcribe.
4) ia_free_catalog lista as IAs grátis (links e como se ligam aqui). 5) O llamafile roda em um Hugging Face Space e dorme quando ocioso: use ia_wake_llamafile.`;

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerSystemTools(server);
  registerIaTools(server);
  registerMediaTools(server);
  server.registerResource("providers", "multi-ia://providers", { title: "Status das IAs", description: "JSON com as IAs e seus status", mimeType: "application/json" }, async uri => {
    const rows = await Promise.all(allProviders().map(async p => ({ id: p.id, label: p.label, model: p.defaultModel, available: await isAvailable(p) })));
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(rows, null, 2) }] };
  });
  server.registerResource("capabilities", "multi-ia://capabilities", { title: "Capacidades", description: "Checklist do que está pronto", mimeType: "application/json" }, async uri => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await capabilityReport(), null, 2) }] }));
  server.registerPrompt("vibe_code_app", { title: "Criar um app com todas as IAs", description: "Roda o pipeline de vibe code multi-IA", argsSchema: z.object({ ideia: z.string().describe("O app/projeto que você quer") }) },
    async ({ ideia }) => ({ messages: [{ role: "user", content: { type: "text", text: `Use a ferramenta ia_vibe_code para construir: ${ideia}\nDepois resuma a estrutura criada, como rodar e o que a auditoria apontou.` } }] }));
  server.registerPrompt("reels_video", { title: "Criar um vídeo/reels completo", description: "Roteiro + imagens + narração; montagem no painel", argsSchema: z.object({ tema: z.string().describe("Tema do vídeo") }) },
    async ({ tema }) => ({ messages: [{ role: "user", content: { type: "text", text: `Primeiro rode media_produce_video com dry_run=true para o tema "${tema}" e me mostre o roteiro. Se eu aprovar, rode de novo com dry_run=false e me passe o link do painel para montar o vídeo.` } }] }));
  return server;
}
