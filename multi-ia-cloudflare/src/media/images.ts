import { env, envList } from "../config.js";
import { b64ToBytes, assertPublicHttpUrl, errMsg, request, requestJson } from "../util.js";
import { newKey, putFile } from "../store.js";
import { runWorkersAI, toBytes, workersAIConfigured } from "../providers/workersAI.js";

export const IMAGE_PROVIDERS = ["workers_ai", "gemini", "huggingface", "openai", "grok"] as const;
export type ImageProvider = (typeof IMAGE_PROVIDERS)[number];
export type Aspect = "1:1" | "9:16" | "16:9" | "4:5" | "3:4" | "4:3";

export function imageConfigured(p: ImageProvider): boolean {
  switch (p) {
    case "workers_ai": return workersAIConfigured();
    case "gemini": return Boolean(env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY"));
    case "huggingface": return Boolean(env("HF_TOKEN"));
    case "openai": return Boolean(env("OPENAI_API_KEY"));
    case "grok": return Boolean(env("XAI_API_KEY"));
  }
}
export const imageOrder = (): ImageProvider[] => envList("IMAGE_PROVIDER_ORDER", "workers_ai,gemini,huggingface,openai,grok").filter((p): p is ImageProvider => (IMAGE_PROVIDERS as readonly string[]).includes(p));
export const imageAvailable = () => imageOrder().filter(imageConfigured);

const SIZES: Record<Aspect, [number, number]> = { "1:1": [1024, 1024], "9:16": [576, 1024], "16:9": [1024, 576], "4:5": [832, 1024], "3:4": [768, 1024], "4:3": [1024, 768] };
const orient = (a: Aspect) => (a === "1:1" ? "square" : ["9:16", "4:5", "3:4"].includes(a) ? "portrait" : "landscape");

async function saveBytes(bytes: Uint8Array, hint: string): Promise<string> {
  const ext = bytes[0] === 0x89 && bytes[1] === 0x50 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : bytes[0] === 0x52 && bytes[1] === 0x49 ? "webp" : "png";
  const key = newKey("images", ext, hint);
  await putFile(key, bytes);
  return key;
}
interface ImgResp { data?: { b64_json?: string; url?: string }[] }
async function openaiStyle(label: string, base: string, key: string, model: string, body: Record<string, unknown>, hint: string, signal?: AbortSignal): Promise<string[]> {
  const d = await requestJson<ImgResp>(`${base.replace(/\/+$/, "")}/images/generations`, { who: label, headers: { Authorization: `Bearer ${key}` }, body: { model, ...body }, signal, timeoutMs: 120_000, retries: 0 });
  const keys: string[] = [];
  for (const it of d.data ?? []) {
    if (it.b64_json) keys.push(await saveBytes(b64ToBytes(it.b64_json), hint));
    else if (it.url) { assertPublicHttpUrl(it.url); keys.push(await saveBytes(new Uint8Array(await (await request(it.url, { who: label, method: "GET", signal })).arrayBuffer()), hint)); }
  }
  if (!keys.length) throw new Error(`${label} não devolveu imagem.`);
  return keys;
}

export async function generateImageWith(p: ImageProvider, a: { prompt: string; aspect: Aspect; n: number; signal?: AbortSignal }): Promise<string[]> {
  const hint = "img";
  switch (p) {
    case "workers_ai": {
      const keys: string[] = [];
      for (let i = 0; i < a.n; i++) {
        let bytes: Uint8Array;
        if (a.aspect === "1:1") {
          const out = (await runWorkersAI(env("WAI_IMAGE_MODEL", "@cf/black-forest-labs/flux-1-schnell")!, { prompt: a.prompt, steps: 4 }, { signal: a.signal })) as { image?: string } | Uint8Array;
          bytes = out instanceof Uint8Array ? out : (out as { image?: string }).image ? b64ToBytes((out as { image: string }).image) : await toBytes(out);
        } else {
          const [width, height] = SIZES[a.aspect];
          const out = await runWorkersAI(env("WAI_IMAGE_MODEL_SIZED", "@cf/bytedance/stable-diffusion-xl-lightning")!, { prompt: a.prompt, width, height, num_steps: 8 }, { signal: a.signal });
          bytes = (out as { image?: string })?.image ? b64ToBytes((out as { image: string }).image) : await toBytes(out);
        }
        keys.push(await saveBytes(bytes, hint));
      }
      return keys;
    }
    case "gemini":
      return openaiStyle("Gemini/Imagen", env("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta/openai")!, (env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY"))!, env("GEMINI_IMAGE_MODEL", "imagen-3.0-generate-002")!, { prompt: a.prompt, n: a.n, response_format: "b64_json" }, hint, a.signal);
    case "huggingface": {
      const model = env("HF_IMAGE_MODEL", "black-forest-labs/FLUX.1-schnell")!;
      const base = env("HF_IMAGE_BASE", "https://router.huggingface.co/hf-inference/models")!.replace(/\/+$/, "");
      const [width, height] = SIZES[a.aspect];
      const keys: string[] = [];
      for (let i = 0; i < a.n; i++) {
        const res = await request(`${base}/${model}`, { who: "Hugging Face (imagem)", headers: { Authorization: `Bearer ${env("HF_TOKEN")}`, Accept: "image/png" }, body: { inputs: a.prompt, parameters: { width, height } }, signal: a.signal, timeoutMs: 120_000, retries: 0 });
        keys.push(await saveBytes(new Uint8Array(await res.arrayBuffer()), hint));
      }
      return keys;
    }
    case "openai": {
      const model = env("OPENAI_IMAGE_MODEL", "gpt-image-1")!;
      const o = orient(a.aspect), dalle3 = model.includes("dall-e-3");
      const size = o === "square" ? "1024x1024" : o === "portrait" ? (dalle3 ? "1024x1792" : "1024x1536") : dalle3 ? "1792x1024" : "1536x1024";
      return openaiStyle("OpenAI Imagens", env("OPENAI_BASE_URL", "https://api.openai.com/v1")!, env("OPENAI_API_KEY")!, model, { prompt: a.prompt, n: a.n, size, ...(model.startsWith("dall-e") ? { response_format: "b64_json" } : {}) }, hint, a.signal);
    }
    case "grok":
      return openaiStyle("Grok Imagine", env("XAI_BASE_URL", "https://api.x.ai/v1")!, env("XAI_API_KEY")!, env("XAI_IMAGE_MODEL", "grok-2-image")!, { prompt: a.prompt, n: a.n, response_format: "b64_json" }, hint, a.signal);
  }
}

export async function generateImage(a: { prompt: string; provider?: ImageProvider | "auto"; aspect: Aspect; n: number; signal?: AbortSignal }): Promise<{ provider: ImageProvider; keys: string[] }> {
  const chain = a.provider && a.provider !== "auto" ? [a.provider] : imageAvailable();
  if (!chain.length) throw new Error("Nenhum gerador de imagem disponível. O Workers AI (grátis) precisa do binding [ai] no wrangler.jsonc; opcionais: GEMINI_API_KEY, OPENAI_API_KEY, XAI_API_KEY.");
  const errors: string[] = [];
  for (const p of chain) {
    if (!imageConfigured(p)) { errors.push(`${p}: não configurado`); continue; }
    try { return { provider: p, keys: await generateImageWith(p, a) }; } catch (e) { errors.push(`${p}: ${errMsg(e)}`); }
  }
  throw new Error(`Falha ao gerar imagem:\n• ${errors.join("\n• ")}`);
}
