/**
 * multi-ia no Cloudflare Workers (plano gratuito, sem cartão).
 *  /mcp         → servidor MCP (Streamable HTTP)         — exige token
 *  /files/<key> → arquivos gerados/enviados (Workers KV) — exige token
 *  /api/upload  → envio de áudio/imagem do painel        — exige token
 *  /*           → painel (assets estáticos)
 */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { setEnv, env, bindings, type Env } from "./config.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { createServer } from "./mcp.js";
import { LlamafileProvider } from "./providers/llamafile.js";
import { allProviders } from "./providers/registry.js";
import { getFile, isKey, mimeFor, newKey, putFile, MAX_BYTES } from "./store.js";

const mcp = createMcpHandler(createServer);
const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'";
const UPLOAD_EXT = /\.(wav|mp3|m4a|ogg|png|jpe?g|webp|srt)$/i;

const json = (o: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...extra } });

function safeEq(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  if (!origin) return {};
  const allowed = (env("MCP_CORS_ORIGINS") ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (!(allowed.includes(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return {};
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS", "Access-Control-Expose-Headers": "mcp-session-id" };
}

function authorized(req: Request, url: URL): boolean {
  const token = env("MCP_AUTH_TOKEN");
  if (!token) return false;
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  return safeEq(bearer, token) || safeEq(url.searchParams.get("t") ?? "", token);
}

// Freia tentativas de token (brute force / gasto de cota) sem precisar de serviço pago:
// no plano gratuito do Cloudflare não há WAF/rate limit por IP, então usamos o próprio KV.
const AUTH_FAIL_LIMIT = 20;
const AUTH_FAIL_WINDOW_SEC = 300;
async function authFailRateLimited(req: Request): Promise<boolean> {
  const ip = req.headers.get("CF-Connecting-IP") ?? "sem-ip";
  const key = `ratelimit/auth_${ip}`;
  const raw = await bindings().FILES.get(key);
  const n = raw ? Number(raw) || 0 : 0;
  if (n >= AUTH_FAIL_LIMIT) return true;
  await bindings().FILES.put(key, String(n + 1), { expirationTtl: AUTH_FAIL_WINDOW_SEC });
  return false;
}

async function handle(req: Request, e: Env): Promise<Response> {
  const url = new URL(req.url);
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const origin = req.headers.get("Origin");
  // Escritas/chamadas só do próprio site (ou origens liberadas): bloqueia CSRF de outros sites.
  if (origin && req.method !== "GET" && req.method !== "HEAD" && !cors["Access-Control-Allow-Origin"] && URL.parse(origin)?.host !== url.host) return json({ error: "origem não permitida" }, 403);

  if (url.pathname === "/api/health") return json({ ok: true, name: SERVER_NAME, version: SERVER_VERSION, tokenConfigured: Boolean(env("MCP_AUTH_TOKEN")) });

  const protectedRoute = url.pathname === "/mcp" || url.pathname.startsWith("/files/") || url.pathname.startsWith("/api/");
  if (protectedRoute) {
    if (!env("MCP_AUTH_TOKEN")) return json({ error: "MCP_AUTH_TOKEN não configurado: rode `npx wrangler secret put MCP_AUTH_TOKEN` (o servidor recusa tudo sem token para ninguém gastar sua cota grátis)." }, 503);
    if (!authorized(req, url)) {
      if (await authFailRateLimited(req)) return json({ error: "muitas tentativas; aguarde alguns minutos" }, 429, cors);
      return json({ error: "token inválido ou ausente" }, 401, cors);
    }
  }

  if (url.pathname === "/mcp") {
    const res = await mcp.fetch(req);
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(res.body, { status: res.status, headers: h });
  }

  if (url.pathname.startsWith("/files/")) {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405 });
    let key: string;
    try { key = decodeURIComponent(url.pathname.slice(7)); } catch { return new Response(null, { status: 400 }); }
    if (!isKey(key)) return new Response(null, { status: 404 });
    const f = await getFile(key);
    if (!f) return new Response("não encontrado (arquivos expiram)", { status: 404 });
    return new Response(req.method === "HEAD" ? null : f.bytes, { headers: { "Content-Type": f.mime, "Content-Length": String(f.bytes.byteLength), "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Referrer-Policy": "no-referrer", ...(key.endsWith(".zip") ? { "Content-Disposition": `attachment; filename="${key.split("/").pop()}"` } : {}) } });
  }

  if (url.pathname === "/api/upload" && req.method === "PUT") {
    const name = (url.searchParams.get("name") ?? "arquivo").split(/[\\/]/).pop()!.normalize("NFKD").replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, "_").slice(-80);
    if (!UPLOAD_EXT.test(name)) return json({ error: "tipo não permitido (aceito: wav, mp3, m4a, ogg, png, jpg, webp, srt)" }, 415);
    const len = Number(req.headers.get("Content-Length") ?? 0);
    if (len > MAX_BYTES) return json({ error: "arquivo acima de 24 MB (limite do KV gratuito)" }, 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) return json({ error: "arquivo vazio" }, 400);
    if (bytes.length > MAX_BYTES) return json({ error: "arquivo acima de 24 MB (limite do KV gratuito)" }, 413);
    const ext = name.split(".").pop()!;
    const key = newKey("uploads", ext, name.replace(/\.[^.]+$/, ""));
    await putFile(key, bytes);
    return json({ key, url: `/files/${key}`, mime: mimeFor(key), bytes: bytes.length });
  }

  if (url.pathname.startsWith("/api/")) return json({ error: "rota desconhecida" }, 404);

  // Painel (assets estáticos) + cabeçalhos de segurança
  const res = await e.ASSETS.fetch(req);
  const h = new Headers(res.headers);
  h.set("Content-Security-Policy", CSP); h.set("X-Content-Type-Options", "nosniff"); h.set("Referrer-Policy", "no-referrer"); h.set("Strict-Transport-Security", "max-age=31536000"); h.set("X-Frame-Options", "DENY");
  return new Response(res.body, { status: res.status, headers: h });
}

export default {
  async fetch(req: Request, e: Env): Promise<Response> {
    setEnv(e);
    try { return await handle(req, e); }
    catch (err) { return json({ error: err instanceof Error ? err.message : String(err) }, 500); }
  },
  /** Cron gratuito (a cada 12 h): mantém o Hugging Face Space do llamafile acordado. */
  async scheduled(_evt: ScheduledController, e: Env, ctx: ExecutionContext): Promise<void> {
    setEnv(e);
    const p = allProviders().find(x => x.id === "llamafile");
    if (p instanceof LlamafileProvider) ctx.waitUntil(p.ping().then(() => undefined));
  }
} satisfies ExportedHandler<Env>;
