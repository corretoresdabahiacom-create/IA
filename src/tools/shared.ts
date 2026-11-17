import * as z from "zod/v4";
import { CHARACTER_LIMIT } from "../constants.js";
import { getFile, mimeFor } from "../store.js";
import { bytesToB64, type ToolContent } from "../util.js";

export const ResponseFormat = z.enum(["markdown", "json"]).default("markdown").describe("'markdown' para leitura, 'json' para dados estruturados");
export const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
export const RO_NET = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
export const WRITE_NET = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;

export const jsonOrText = (fmt: "markdown" | "json", data: Record<string, unknown>, md: string) =>
  fmt === "json" ? { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], structuredContent: data } : { content: [{ type: "text" as const, text: md }] };

/** Miniatura inline para o cliente MCP (só se couber: imagens grandes ficam só no link). */
export async function previewBlock(key: string, maxBytes = 900_000): Promise<ToolContent | undefined> {
  try {
    const f = await getFile(key);
    if (!f || f.bytes.byteLength > maxBytes) return undefined;
    return { type: "image", data: bytesToB64(new Uint8Array(f.bytes)), mimeType: mimeFor(key) };
  } catch { return undefined; }
}

/** Entrada de visão: URL https, data URL ou chave de arquivo do KV (images/…, uploads/…). */
export async function toVisionInput(p: string): Promise<string> {
  if (/^(https:\/\/|data:image\/)/i.test(p)) return p;
  const f = await getFile(p);
  if (!f) throw new Error(`Imagem "${p}" não encontrada. Passe uma URL https, um data URL ou uma chave do KV (ex.: images/…).`);
  return `data:${f.mime};base64,${bytesToB64(new Uint8Array(f.bytes))}`;
}

export function fitBlocks(blocks: string[], reserve = 1500): { shown: string[]; omitted: number } {
  const shown: string[] = [];
  let used = reserve;
  for (const b of blocks) { if (used + b.length > CHARACTER_LIMIT && shown.length > 0) break; shown.push(b); used += b.length; }
  return { shown, omitted: blocks.length - shown.length };
}
