/** Arquivos gerados ficam no Workers KV (plano gratuito, sem cartão): até 25 MB por arquivo, expiram sozinhos. */
import { bindings, env, envInt } from "./config.js";

export const DIRS = ["images", "audio", "projects", "kits", "uploads"] as const;
const KEY_RE = new RegExp(`^(${DIRS.join("|")})/[\\w.\\-]{3,120}$`);
export const isKey = (k: string) => KEY_RE.test(k);
export const MAX_BYTES = 24 * 1024 * 1024;

export const newKey = (dir: (typeof DIRS)[number], ext: string, hint = "") => {
  const t = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const h = hint.replace(/[^\w-]+/g, "_").slice(0, 30);
  return `${dir}/${h ? h + "_" : ""}${t}_${Math.random().toString(36).slice(2, 6)}.${ext.replace(/^\./, "")}`;
};

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", zip: "application/zip", json: "application/json", srt: "text/plain; charset=utf-8", vtt: "text/vtt; charset=utf-8", txt: "text/plain; charset=utf-8" };
export const mimeFor = (key: string) => MIME[key.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

export async function putFile(key: string, data: Uint8Array | ArrayBuffer | string, ttlSec?: number): Promise<void> {
  const size = typeof data === "string" ? data.length : data.byteLength;
  if (size > MAX_BYTES) throw new Error(`Arquivo de ${(size / 1e6).toFixed(1)} MB excede o limite de 24 MB do KV gratuito.`);
  await bindings().FILES.put(key, data as ArrayBuffer | string, { expirationTtl: Math.max(60, ttlSec ?? envInt("FILES_TTL_DAYS", 7) * 86400) });
}
export async function getFile(key: string): Promise<{ bytes: ArrayBuffer; mime: string } | null> {
  const bytes = await bindings().FILES.get(key, "arrayBuffer");
  return bytes ? { bytes, mime: mimeFor(key) } : null;
}
export async function listFiles(prefix: string, limit = 100): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await bindings().FILES.list({ prefix, limit: Math.min(1000, limit), cursor });
    out.push(...r.keys.map(k => k.name));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor && out.length < limit);
  return out;
}
/** Caminho público (relativo) de um arquivo guardado. Com PUBLIC_URL definido vira URL completa. */
export const fileUrl = (key: string) => `${(env("PUBLIC_URL") ?? "").replace(/\/+$/, "")}/files/${key}`;
