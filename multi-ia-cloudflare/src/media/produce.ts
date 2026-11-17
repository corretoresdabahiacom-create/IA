import { fanOut } from "../orchestrator/ensemble.js";
import { availableProviders, noProviderHelp, pickByOrder } from "../providers/registry.js";
import type { ChatMessage, Provider } from "../providers/types.js";
import { env } from "../config.js";
import { errMsg, extractJson, mapLimit } from "../util.js";
import { newKey, putFile } from "../store.js";
import { generateImage, imageAvailable, type Aspect, type ImageProvider } from "./images.js";
import { textToSpeech, ttsAvailable, type TtsProvider } from "./speech.js";

export interface Scene { narration: string; image_prompt: string; video_prompt?: string; seconds: number }
export interface Storyboard { title: string; hook?: string; caption?: string; hashtags?: string[]; music_mood?: string; scenes: Scene[] }

const STORY_SYSTEM = (n: number, aspect: string, lang: string) => `[[STAGE:STORYBOARD]] You are a viral short-form video director and scriptwriter.
Create a storyboard with EXACTLY ${n} scenes for a ${aspect} video. Narration language: ${lang}.
Return ONLY JSON: {"title": string, "hook": string, "caption": string, "hashtags": [string], "music_mood": string,
"scenes": [{"narration": string (1-2 short spoken sentences), "image_prompt": string (detailed English visual prompt, no text/letters in image, consistent style/characters across scenes), "video_prompt": string (English: camera + subject motion, 1 sentence), "seconds": number (3-8)}]}.
Scene 1 must be a strong hook. Keep visual style consistent across all scenes.`;

const STORY_JUDGE = (n: number) => `[[STAGE:STORYBOARD_JUDGE]] You receive several storyboard drafts as JSON for the same brief. Merge the best hook, the best scenes and the most coherent visual style into ONE final storyboard with EXACTLY ${n} scenes. Return ONLY the final JSON in the same schema.`;

function normalize(sb: Partial<Storyboard> | undefined, n: number, brief: string): Storyboard {
  const scenes = (Array.isArray(sb?.scenes) ? sb!.scenes! : []).slice(0, n).map(s => ({
    narration: String(s.narration ?? "").trim(),
    image_prompt: String(s.image_prompt ?? brief).trim(),
    video_prompt: s.video_prompt ? String(s.video_prompt) : undefined,
    seconds: Math.min(10, Math.max(2.5, Number(s.seconds) || 4))
  })).filter(s => s.image_prompt);
  if (scenes.length === 0) throw new Error("Nenhuma IA devolveu um storyboard válido (JSON de cenas).");
  return { title: String(sb?.title ?? brief.slice(0, 60)), hook: sb?.hook, caption: sb?.caption, hashtags: sb?.hashtags, music_mood: sb?.music_mood, scenes };
}

export async function makeStoryboard(a: { brief: string; scenes: number; aspect: string; language: string; style?: string; panel: boolean; signal?: AbortSignal }): Promise<{ storyboard: Storyboard; panel: string[]; judge?: string }> {
  const avail = await availableProviders();
  if (avail.length === 0) throw new Error(noProviderHelp());
  const user = `BRIEF:\n${a.brief}${a.style ? `\nVISUAL STYLE: ${a.style}` : ""}`;
  const messages: ChatMessage[] = [{ role: "system", content: STORY_SYSTEM(a.scenes, a.aspect, a.language) }, { role: "user", content: user }];
  const ordered: Provider[] = [];
  const pool = [...avail];
  while (pool.length && ordered.length < (a.panel ? 3 : 1)) { const p = pickByOrder(pool)!; ordered.push(p); pool.splice(pool.indexOf(p), 1); }
  const { ok, failed } = await fanOut(ordered, messages, { json: true, maxTokens: 4000, temperature: 0.8, signal: a.signal });
  if (ok.length === 0) throw new Error(`Falha ao criar o storyboard:\n${failed.map(f => `• ${f.provider}: ${f.error}`).join("\n")}`);
  const drafts = ok.map(r => extractJson<Partial<Storyboard>>(r.text)).filter((d): d is Partial<Storyboard> => Boolean(d));
  if (drafts.length === 0) throw new Error("As IAs não devolveram JSON válido para o storyboard.");
  if (drafts.length === 1) return { storyboard: normalize(drafts[0], a.scenes, a.brief), panel: ok.map(r => r.provider) };
  const judge = pickByOrder(avail)!;
  try {
    const r = await judge.chat({
      messages: [{ role: "system", content: STORY_JUDGE(a.scenes) }, { role: "user", content: `BRIEF:\n${a.brief}\n\nDRAFTS:\n${drafts.map((d, i) => `--- Draft ${i + 1} ---\n${JSON.stringify(d)}`).join("\n")}` }],
      json: true, maxTokens: 4000, temperature: 0.3, signal: a.signal
    });
    const merged = extractJson<Partial<Storyboard>>(r.text);
    return { storyboard: normalize(merged ?? drafts[0], a.scenes, a.brief), panel: ok.map(x => x.provider), judge: judge.id };
  } catch {
    return { storyboard: normalize(drafts[0], a.scenes, a.brief), panel: ok.map(x => x.provider) };
  }
}


export interface KitScene extends Scene { image?: string; audio?: string }
export interface Kit { id: string; title: string; aspect: string; language: string; hook?: string; caption?: string; hashtags?: string[]; music_mood?: string; scenes: KitScene[]; createdAt: string }

export interface ProduceArgs {
  brief: string; scenes: number; aspect: "9:16" | "16:9" | "1:1"; style?: string; language: string; narration: boolean; panel: boolean;
  imageProvider?: ImageProvider | "auto"; ttsProvider?: TtsProvider | "auto"; dryRun: boolean; signal?: AbortSignal;
}
export interface ProduceResult { kit: Kit; kitKey?: string; panel: string[]; judge?: string; warnings: string[]; steps: string[]; dryRun: boolean }

/** Gera roteiro + imagens + narração (tudo no servidor, grátis). A montagem final do vídeo é feita no navegador (painel). */
export async function produceKit(a: ProduceArgs): Promise<ProduceResult> {
  const warnings: string[] = [], steps: string[] = [];
  const n = Math.min(Math.max(a.scenes, 2), 8); // plano gratuito: máx. 50 subrequests por chamada
  if (n !== a.scenes) warnings.push(`Cenas limitadas a ${n} (limite de subrequests do plano gratuito).`);
  const { storyboard, panel, judge } = await makeStoryboard({ brief: a.brief, scenes: n, aspect: a.aspect, language: a.language, style: a.style, panel: a.panel, signal: a.signal });
  steps.push(`roteiro/storyboard: ${panel.join("+")}${judge ? ` (juiz: ${judge})` : ""}`);
  const kit: Kit = { id: newKey("kits", "json").split("/")[1].replace(/\.json$/, ""), title: storyboard.title, aspect: a.aspect, language: a.language, hook: storyboard.hook, caption: storyboard.caption, hashtags: storyboard.hashtags, music_mood: storyboard.music_mood, scenes: storyboard.scenes.map(s => ({ ...s })), createdAt: new Date().toISOString() };
  const result: ProduceResult = { kit, panel, judge, warnings, steps, dryRun: a.dryRun };
  if (a.dryRun) return result;
  if (imageAvailable().length === 0) { warnings.push("Nenhum gerador de imagem disponível — devolvi só o roteiro."); result.dryRun = true; return result; }
  const style = a.style ? `, ${a.style}` : "";
  const imgRuns = await mapLimit(kit.scenes, 2, s => generateImage({ prompt: `${s.image_prompt}${style}. No text, no letters, no watermark.`, provider: a.imageProvider, aspect: a.aspect as Aspect, n: 1, signal: a.signal }));
  imgRuns.forEach((r, i) => { if (r.status === "fulfilled") kit.scenes[i].image = r.value.keys[0]; else warnings.push(`Cena ${i + 1}: imagem falhou (${errMsg(r.reason)})`); });
  steps.push(`imagens: ${kit.scenes.filter(s => s.image).length}/${kit.scenes.length}`);
  if (!kit.scenes.some(s => s.image)) throw new Error(`Nenhuma imagem pôde ser gerada.\n${warnings.join("\n")}`);
  if (a.narration) {
    const lang = a.language.slice(0, 2);
    if (ttsAvailable(lang).length === 0 && a.ttsProvider !== "openai") warnings.push(lang === "pt" ? "Narração desativada: para voz em português defina GEMINI_API_KEY (grátis, sem cartão). O vídeo sai com legendas." : "Narração desativada: nenhuma voz disponível.");
    else {
      const runs = await mapLimit(kit.scenes, 2, s => textToSpeech({ text: s.narration, lang, provider: a.ttsProvider, signal: a.signal }));
      runs.forEach((r, i) => { if (r.status === "fulfilled") kit.scenes[i].audio = r.value.key; else warnings.push(`Cena ${i + 1}: narração falhou (${errMsg(r.reason)})`); });
      steps.push(`narração: ${kit.scenes.filter(s => s.audio).length}/${kit.scenes.length}`);
    }
  }
  const key = `kits/${kit.id}.json`;
  await putFile(key, JSON.stringify(kit), 7 * 86400);
  result.kitKey = key;
  return result;
}
void env;
