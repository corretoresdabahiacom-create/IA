import { DEFAULT_TIMEOUT_MS } from "./constants.js";

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: string = "") {
    super(message);
    this.name = "ApiError";
  }
}

export function httpErrorMessage(status: number, who: string, body = ""): string {
  const snippet = body.replace(/\s+/g, " ").slice(0, 500);
  switch (status) {
    case 400: return `${who} rejeitou a requisição (400). Detalhe: ${snippet}`;
    case 401: return `${who}: chave de API ausente ou inválida (401). Confira o secret correspondente (wrangler secret put).`;
    case 402: return `${who}: saldo/crédito insuficiente (402).`;
    case 403: return `${who}: acesso negado (403). ${snippet}`;
    case 404: return `${who}: endpoint ou modelo não encontrado (404). Confira o nome do modelo nas variáveis. ${snippet}`;
    case 413: return `${who}: entrada grande demais (413).`;
    case 429: return `${who}: limite de requisições da camada gratuita atingido (429). Aguarde um pouco ou use outra IA.`;
    default:
      return status >= 500
        ? `${who}: erro no servidor do provedor (${status}). ${snippet}`
        : `${who}: erro HTTP ${status}. ${snippet}`;
  }
}

export interface ReqOpts {
  who: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
}

/** Combina um timeout com um AbortSignal externo (sem depender de AbortSignal.any). */
function withTimeout(ms: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void; timedOut: () => boolean } {
  const ctl = new AbortController();
  let timed = false;
  const timer = setTimeout(() => { timed = true; ctl.abort(); }, ms);
  const onAbort = () => ctl.abort();
  outer?.addEventListener("abort", onAbort);
  if (outer?.aborted) ctl.abort();
  return { signal: ctl.signal, done: () => { clearTimeout(timer); outer?.removeEventListener("abort", onAbort); }, timedOut: () => timed };
}

export async function request(url: string, o: ReqOpts): Promise<Response> {
  const retries = o.retries ?? 1;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  for (let attempt = 0; ; attempt++) {
    const t = withTimeout(timeoutMs, o.signal);
    let res: Response;
    try {
      const hasJson = o.body !== undefined && !o.form;
      res = await fetch(url, {
        method: o.method ?? (o.body !== undefined || o.form ? "POST" : "GET"),
        headers: { ...(hasJson ? { "Content-Type": "application/json" } : {}), ...o.headers },
        body: o.form ?? (hasJson ? JSON.stringify(o.body) : undefined),
        signal: t.signal
      });
    } catch (e) {
      t.done();
      if (t.timedOut()) throw new Error(`${o.who}: sem resposta em ${Math.round(timeoutMs / 1000)}s.`);
      if (o.signal?.aborted) throw new Error(`${o.who}: chamada cancelada.`);
      if (attempt < retries) { await sleep(500 * 2 ** attempt); continue; }
      throw new Error(`${o.who}: falha de conexão (${(e as Error).message}).`);
    }
    t.done();
    if (res.ok) return res;
    const body = await res.text().catch(() => "");
    if ((res.status === 429 || res.status >= 500) && attempt < retries) { await sleep(700 * 2 ** attempt); continue; }
    throw new ApiError(res.status, httpErrorMessage(res.status, o.who, body), body);
  }
}

export async function requestJson<T>(url: string, o: ReqOpts): Promise<T> {
  return (await (await request(url, o)).json()) as T;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try { out[i] = { status: "fulfilled", value: await fn(items[i], i) }; }
      catch (reason) { out[i] = { status: "rejected", reason }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function extractJson<T = unknown>(text: string): T | undefined {
  const cleaned = text.replace(/```(?:json)?/gi, "```");
  const candidates: string[] = [];
  const fence = cleaned.match(/```([\s\S]*?)```/);
  if (fence) candidates.push(fence[1]);
  candidates.push(cleaned);
  for (const c of candidates) {
    for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
      let start = c.indexOf(open);
      while (start !== -1) {
        let depth = 0, inStr = false, esc = false;
        for (let i = start; i < c.length; i++) {
          const ch = c[i];
          if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
          if (ch === '"') inStr = true;
          else if (ch === open) depth++;
          else if (ch === close && --depth === 0) { try { return JSON.parse(c.slice(start, i + 1)) as T; } catch { break; } }
        }
        start = c.indexOf(open, start + 1);
      }
    }
  }
  return undefined;
}

export function splitThink(text: string): { answer: string; reasoning?: string } {
  const m = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (m) return { answer: text.replace(m[0], "").trim(), reasoning: m[1].trim() };
  const close = text.indexOf("</think>");
  if (close !== -1) return { answer: text.slice(close + 8).trim(), reasoning: text.slice(0, close).trim() };
  return { answer: text.trim() };
}

export const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}\n…[truncado: ${text.length - max} caracteres omitidos]`);
export const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "projeto";
export const fmtMs = (ms: number) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);

/** Bloqueia URLs de hosts locais/privados (proteção SSRF básica). */
export function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`URL inválida: ${raw}`); }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Só são aceitas URLs http(s).");
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  // ::ffff:… (IPv4 embutido em IPv6) e 100.64/10 (CGNAT) também são internos.
  const priv = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
    || /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/.test(host) || /^(::1?$|::ffff:|fc|fd|fe80)/i.test(host);
  if (priv) throw new Error(`URL bloqueada (host local/privado): ${host}`);
  return u;
}

// ---- base64 rápido (blocos nativos; evita laços JS longos por causa do limite de CPU do plano gratuito) ----
export function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[]);
  return btoa(bin);
}
export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^,]+,/, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type ToolResult = { content: ToolContent[]; isError?: boolean; structuredContent?: Record<string, unknown> };
export const text = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });
export const fail = (t: string): ToolResult => ({ content: [{ type: "text", text: t }], isError: true });
