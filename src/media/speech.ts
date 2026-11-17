import { env, envList } from "../config.js";
import { ApiError, assertPublicHttpUrl, b64ToBytes, bytesToB64, errMsg, request, requestJson } from "../util.js";
import { getFile, isKey, newKey, putFile, MAX_BYTES } from "../store.js";
import { runWorkersAI, workersAIConfigured } from "../providers/workersAI.js";
import { toSrt, toVtt } from "./subtitles.js";

// ======================= TTS (voz) =======================
export type TtsProvider = "gemini" | "workers_ai" | "openai";
export function ttsConfigured(p: TtsProvider): boolean {
  return p === "gemini" ? Boolean(env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY")) : p === "workers_ai" ? workersAIConfigured() : Boolean(env("OPENAI_API_KEY"));
}
export const ttsOrder = (): TtsProvider[] => envList("TTS_PROVIDER_ORDER", "gemini,workers_ai,openai").filter((p): p is TtsProvider => ["gemini", "workers_ai", "openai"].includes(p));
export const ttsAvailable = (lang = "pt") => ttsOrder().filter(p => ttsConfigured(p) && !(p === "workers_ai" && !meloLang(lang)));

const MELO: Record<string, string> = { en: "en", es: "es", fr: "fr", zh: "zh", ja: "jp", jp: "jp", ko: "kr", kr: "kr" };
const meloLang = (lang: string) => MELO[lang.toLowerCase().slice(0, 2)];

function pcmToWav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o: number, s: string) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); h.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, "data"); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44);
  return out;
}

async function ttsWith(p: TtsProvider, a: { text: string; lang: string; voice?: string; signal?: AbortSignal }): Promise<{ bytes: Uint8Array; ext: string }> {
  if (p === "gemini") {
    const key = (env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY"))!;
    const model = env("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts")!;
    const base = env("GEMINI_NATIVE_BASE_URL", "https://generativelanguage.googleapis.com/v1beta")!.replace(/\/+$/, "");
    const j = await requestJson<{ candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] }>(`${base}/models/${model}:generateContent`, {
      who: "Gemini TTS", headers: { "x-goog-api-key": key }, signal: a.signal, timeoutMs: 90_000, retries: 0,
      body: { contents: [{ parts: [{ text: a.text }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: a.voice ?? env("GEMINI_TTS_VOICE", "Kore") } } } } }
    });
    const b64 = j.candidates?.[0]?.content?.parts?.find(x => x.inlineData?.data)?.inlineData?.data;
    if (!b64) throw new Error("Gemini TTS não devolveu áudio.");
    return { bytes: pcmToWav(b64ToBytes(b64)), ext: "wav" };
  }
  if (p === "workers_ai") {
    const lang = meloLang(a.lang);
    if (!lang) throw new Error("O MeloTTS do Workers AI não fala português. Para narrar em português use GEMINI_API_KEY (grátis, sem cartão).");
    const r = (await runWorkersAI(env("WAI_TTS_MODEL", "@cf/myshell-ai/melotts")!, { prompt: a.text, lang }, { signal: a.signal })) as { audio?: string };
    if (!r?.audio) throw new Error("Workers AI não devolveu áudio.");
    return { bytes: b64ToBytes(r.audio), ext: "mp3" };
  }
  const model = env("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")!;
  const res = await request(`${env("OPENAI_BASE_URL", "https://api.openai.com/v1")!.replace(/\/+$/, "")}/audio/speech`, {
    who: "OpenAI TTS", headers: { Authorization: `Bearer ${env("OPENAI_API_KEY")}` }, signal: a.signal, retries: 0,
    body: { model, voice: a.voice ?? env("OPENAI_TTS_VOICE", "alloy"), input: a.text, response_format: "mp3" }
  });
  return { bytes: new Uint8Array(await res.arrayBuffer()), ext: "mp3" };
}

export async function textToSpeech(a: { text: string; lang?: string; voice?: string; provider?: TtsProvider | "auto"; signal?: AbortSignal }): Promise<{ provider: TtsProvider; key: string }> {
  const lang = a.lang ?? "pt";
  const chain = a.provider && a.provider !== "auto" ? [a.provider] : ttsAvailable(lang);
  if (!chain.length) throw new Error(lang.startsWith("pt") ? "Narração em português precisa de GEMINI_API_KEY (grátis, sem cartão, em aistudio.google.com)." : "Nenhuma voz disponível: ative o Workers AI ou defina GEMINI_API_KEY.");
  const errors: string[] = [];
  for (const p of chain) {
    if (!ttsConfigured(p)) { errors.push(`${p}: não configurado`); continue; }
    try {
      const { bytes, ext } = await ttsWith(p, { text: a.text.slice(0, 1800), lang, voice: a.voice, signal: a.signal });
      const key = newKey("audio", ext, "voz");
      await putFile(key, bytes);
      return { provider: p, key };
    } catch (e) { errors.push(`${p}: ${errMsg(e)}`); }
  }
  throw new Error(`Falha ao gerar voz:\n• ${errors.join("\n• ")}`);
}

// ======================= STT (transcrição) =======================
export type SttProvider = "workers_ai" | "groq" | "openai";
export type SttFormat = "text" | "srt" | "vtt" | "json";
export const sttOrder = (): SttProvider[] => envList("STT_PROVIDER_ORDER", "workers_ai,groq,openai").filter((p): p is SttProvider => ["workers_ai", "groq", "openai"].includes(p));
export const sttConfigured = (p: SttProvider) => (p === "workers_ai" ? workersAIConfigured() : p === "groq" ? Boolean(env("GROQ_API_KEY")) : Boolean(env("OPENAI_API_KEY")));
export const sttAvailable = () => sttOrder().filter(sttConfigured);

/** Lê o áudio de uma chave do KV (uploads/…, audio/…) ou de uma URL https pública. */
export async function loadAudio(ref: string, signal?: AbortSignal): Promise<Uint8Array> {
  if (isKey(ref)) {
    const f = await getFile(ref);
    if (!f) throw new Error(`Arquivo "${ref}" não encontrado (expira em ${env("FILES_TTL_DAYS", "7")} dias).`);
    return new Uint8Array(f.bytes);
  }
  assertPublicHttpUrl(ref);
  const res = await request(ref, { who: "download do áudio", method: "GET", signal, timeoutMs: 60_000 });
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("Áudio acima de 24 MB.");
  return buf;
}

interface Seg { start: number; end: number; text: string }
interface SttOut { text: string; segments: Seg[]; raw: unknown }

async function sttWith(p: SttProvider, audio: Uint8Array, language: string | undefined, signal?: AbortSignal): Promise<SttOut> {
  if (p === "workers_ai") {
    const r = (await runWorkersAI(env("WAI_STT_MODEL", "@cf/openai/whisper-large-v3-turbo")!, { audio: bytesToB64(audio), ...(language ? { language } : {}) }, { signal, timeoutMs: 180_000 })) as { text?: string; segments?: Seg[] };
    return { text: (r.text ?? "").trim(), segments: (r.segments ?? []).map(s => ({ start: s.start, end: s.end, text: String(s.text).trim() })), raw: r };
  }
  const cfg = p === "groq"
    ? { who: "Groq Whisper", base: env("GROQ_BASE_URL", "https://api.groq.com/openai/v1")!, key: env("GROQ_API_KEY")!, model: env("GROQ_STT_MODEL", "whisper-large-v3-turbo")! }
    : { who: "OpenAI Whisper", base: env("OPENAI_BASE_URL", "https://api.openai.com/v1")!, key: env("OPENAI_API_KEY")!, model: env("OPENAI_STT_MODEL", "whisper-1")! };
  const f = new FormData();
  f.set("file", new Blob([audio], { type: "audio/wav" }), "audio.wav");
  f.set("model", cfg.model); f.set("response_format", "verbose_json");
  if (language) f.set("language", language);
  const res = await request(`${cfg.base.replace(/\/+$/, "")}/audio/transcriptions`, { who: cfg.who, headers: { Authorization: `Bearer ${cfg.key}` }, form: f, signal, timeoutMs: 180_000, retries: 0 });
  const j = (await res.json()) as { text?: string; segments?: Seg[] };
  return { text: (j.text ?? "").trim(), segments: (j.segments ?? []).map(s => ({ start: s.start, end: s.end, text: String(s.text).trim() })), raw: j };
}

export async function transcribe(a: { audio: Uint8Array; language?: string; format: SttFormat; provider: "auto" | SttProvider; signal?: AbortSignal }): Promise<{ provider: SttProvider; format: SttFormat; text: string }> {
  const chain = (a.provider === "auto" ? sttOrder() : [a.provider]).filter(sttConfigured);
  if (!chain.length) throw new Error("Transcrição indisponível: ative o Workers AI (binding [ai]) ou defina GROQ_API_KEY.");
  const errors: string[] = [];
  for (const p of chain) {
    try {
      const o = await sttWith(p, a.audio, a.language, a.signal);
      const cues = (o.segments.length ? o.segments : [{ start: 0, end: 5, text: o.text }]);
      const text = a.format === "srt" ? toSrt(cues) : a.format === "vtt" ? toVtt(cues) : a.format === "json" ? JSON.stringify(o.raw, null, 2) : o.text;
      return { provider: p, format: a.format, text };
    } catch (e) { errors.push(`${p}: ${e instanceof ApiError ? e.message : errMsg(e)}`); }
  }
  throw new Error(`Falha na transcrição:\n• ${errors.join("\n• ")}`);
}
