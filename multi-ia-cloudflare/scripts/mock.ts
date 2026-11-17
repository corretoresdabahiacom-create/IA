/**
 * Servidor de mentira para testar o Worker sem rede/chaves: imita a API REST do Workers AI (chat, FLUX, SDXL, Whisper,
 * MeloTTS, BGE-M3), Gemini (compatível OpenAI + TTS nativo) e o llamafile (Hugging Face Space).
 */
import http from "node:http";
import zlib from "node:zlib";

export const MOCK_PORT = Number(process.env.MOCK_PORT ?? 9200);
export const mockLog: string[] = [];

function crc32(buf: Buffer): number { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
export function solidPng(w: number, h: number, r: number, g: number, b: number): Buffer {
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
export function wav(seconds: number, rate = 16000): Buffer {
  const n = Math.floor(rate * seconds), data = Buffer.alloc(n * 2), h = Buffer.alloc(44);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), i * 2);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function respondChat(provider: string, model: string, system: string, user: string): string {
  const stage = system.match(/\[\[STAGE:(\w+)\]\]/)?.[1];
  const nScenes = Number(system.match(/EXACTLY (\d+) scenes/)?.[1] ?? 3);
  switch (stage) {
    case "PLAN":
      return JSON.stringify({ summary: "App de tarefas de teste", stack: "Node.js", files: [{ path: "app.js", purpose: "entrada" }, { path: "README.md", purpose: "docs" }], acceptance: ["existe app.js executável", "README explica como rodar", "existe tests.js com testes"], risks: [] });
    case "IMPLEMENT":
      return `<<<FILE: app.js>>>\n// gerado por ${provider}\nconsole.log("olá do ${provider}");\n<<<END>>>\n<<<FILE: README.md>>>\n# App (${provider})\nRode: node app.js\n<<<END>>>\n<<<NOTES>>> candidato ${provider} <<<END>>>`;
    case "REVIEW":
      return JSON.stringify({ score: 6 + (provider.length % 3), issues: [{ severity: "medium", file: "app.js", description: "faltam testes", fix: "criar tests.js" }] });
    case "MERGE":
      return `<<<FILE: app.js>>>\n// MESCLADO\nconsole.log("final");\n<<<END>>>\n<<<FILE: README.md>>>\n# App final\nRode: node app.js\n<<<END>>>\n<<<NOTES>>> mesclado de todos <<<END>>>`;
    case "AUDIT":
      return user.includes("tests.js") && user.includes("<<<FILE: tests.js>>>")
        ? JSON.stringify({ ok: true, missing: [], bugs: [] })
        : JSON.stringify({ ok: false, missing: ["existe tests.js com testes"], bugs: [] });
    case "FIX":
      return `<<<FILE: tests.js>>>\nconsole.assert(true);\n<<<END>>>\n<<<NOTES>>> adicionei tests.js <<<END>>>`;
    case "JUDGE":
      return "Resposta final fundida pelo juiz.\n\n### Notas do juiz\n- IAs concordaram no essencial.";
    case "STORYBOARD":
    case "STORYBOARD_JUDGE":
      return JSON.stringify({
        title: "Vídeo de teste", hook: "Você não vai acreditar", caption: "Legenda de teste", hashtags: ["ia", "teste"], music_mood: "animada",
        scenes: Array.from({ length: nScenes }, (_, i) => ({ narration: `Cena número ${i + 1} do vídeo de teste.`, image_prompt: `cena ${i + 1}, estilo neon`, video_prompt: "câmera avança", seconds: 3 }))
      });
    default:
      return `Resposta de ${provider} (${model}) para: ${user.slice(0, 40)}`;
  }
}


export function startMock(): Promise<http.Server> {
  let n = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const p = new URL(req.url ?? "/", "http://x").pathname;
    mockLog.push(`${req.method} ${p}`);
    const json = (o: unknown, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const parse = () => { try { return JSON.parse(raw.toString()) as Record<string, any>; } catch { return {}; } };
    try {
      // ---- llamafile (HF Space) ----
      if (p === "/llamafile/health") return json({ status: "ok" });
      if (p === "/llamafile/v1/chat/completions") {
        const b = parse(), msgs = (b.messages ?? []) as { role: string; content: string }[];
        const system = msgs.find(m => m.role === "system")?.content ?? "", user = msgs.filter(m => m.role === "user").at(-1)?.content ?? "";
        // modelo "thinking": devolve o raciocínio dentro de <think> (o Worker deve separar)
        return json({ model: "qwen3-4b-thinking-2507", choices: [{ message: { content: `<think>pensando muito sobre isso…</think>${respondChat("llamafile", "qwen3-4b-thinking-2507", system, user)}` } }] });
      }
      // ---- Workers AI (REST) ----
      const wai = p.match(/^\/client\/v4\/accounts\/[^/]+\/ai\/run\/(.+)$/);
      if (wai) {
        const model = wai[1], b = parse();
        if (req.headers.authorization !== "Bearer t") return json({ success: false, errors: [{ code: 10000, message: "bad token" }] }, 401);
        if (/flux/.test(model)) return json({ success: true, result: { image: solidPng(64, 64, 200, 80, 40).toString("base64") } });
        if (/stable-diffusion/.test(model)) { res.writeHead(200, { "content-type": "image/png", "x-size": `${b.width}x${b.height}` }); return void res.end(solidPng(Number(b.width) / 8, Number(b.height) / 8, 20, 120, 220)); }
        if (/whisper/.test(model)) return json({ success: true, result: { text: "texto transcrito de teste", segments: [{ start: 0, end: 1.2, text: " texto transcrito de teste" }, { start: 1.2, end: 2.4, text: " segunda parte" }] } });
        if (/melotts/.test(model)) return json({ success: true, result: { audio: wav(1.2, 22050).toString("base64") } });
        if (/bge/.test(model)) return json({ success: true, result: { data: (b.text as string[]).map(t => [t.length, t.charCodeAt(0), 1, 0.5]) } });
        const msgs = (b.messages ?? []) as { role: string; content: string }[];
        const system = msgs.find(m => m.role === "system")?.content ?? "", user = msgs.filter(m => m.role === "user").at(-1)?.content ?? "";
        return json({ success: true, result: { response: respondChat(model.split("/").slice(-1)[0], model, system, user) } });
      }
      // ---- Gemini (compatível OpenAI) ----
      if (p === "/hf/hf-inference/models/black-forest-labs/FLUX.1-schnell") {
        const b = parse() as { parameters?: { width?: number; height?: number } };
        if (req.headers.authorization !== "Bearer k") return json({ error: "token" }, 401);
        res.writeHead(200, { "content-type": "image/png" }); return void res.end(solidPng(Number(b.parameters?.width) / 8, Number(b.parameters?.height) / 8, 90, 200, 90));
      }
      if (/^\/(gemini|mistral|hf)\/v1\/chat\/completions$/.test(p)) {
        const b = parse(), msgs = (b.messages ?? []) as { role: string; content: unknown }[];
        const system = String(msgs.find(m => m.role === "system")?.content ?? "");
        const last = msgs.filter(m => m.role === "user").at(-1)?.content;
        const user = Array.isArray(last) ? "[imagem] " + JSON.stringify(last).slice(0, 80) : String(last);
        return json({ model: b.model, choices: [{ message: { content: respondChat(p.split("/")[1], b.model, system, user) } }], usage: { prompt_tokens: 3, completion_tokens: 5 } });
      }
      if (p === "/gemini/v1/embeddings") return json({ data: [{ embedding: [1, 0] }] });
      // ---- Gemini TTS nativo ----
      if (/^\/gemini-native\/v1beta\/models\/.+:generateContent$/.test(p)) {
        if (req.headers["x-goog-api-key"] !== "k") return json({ error: "key" }, 403);
        return json({ candidates: [{ content: { parts: [{ inlineData: { data: wav(1.5, 24000).subarray(44).toString("base64") } }] } }] });
      }
      return json({ error: `rota desconhecida no mock: ${req.method} ${p}` }, 404);
    } catch (e) { return json({ error: String(e) }, 500); }
  });
  void n;
  return new Promise(r => server.listen(MOCK_PORT, "127.0.0.1", () => r(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) startMock().then(() => console.error(`mock em :${MOCK_PORT}`));
