import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");

/** Sobe o Worker de verdade no runtime workerd (wrangler dev --local) com as variáveis de teste. */
export async function startWorker(port: number, vars: Record<string, string>): Promise<{ base: string; stop: () => void; log: () => string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mia-wrangler-"));
  const cfg = path.join(dir, "wrangler.json");
  fs.writeFileSync(cfg, JSON.stringify({
    name: "multi-ia-test", main: path.join(ROOT, "src/worker.ts"), compatibility_date: "2025-09-01", compatibility_flags: ["nodejs_compat"],
    assets: { directory: path.join(ROOT, "public"), binding: "ASSETS", run_worker_first: true },
    kv_namespaces: [{ binding: "FILES", id: "test-kv" }], vars
  }));
  const child: ChildProcess = spawn(path.join(ROOT, "node_modules/.bin/wrangler"), ["dev", "-c", cfg, "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", path.join(dir, "state")], {
    cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  child.stdout?.on("data", d => (log += d)); child.stderr?.on("data", d => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* aguardando subir */ }
    if (child.exitCode !== null) throw new Error(`wrangler dev saiu cedo:\n${log.slice(-1500)}`);
    await new Promise(r => setTimeout(r, 500));
    if (i === 119) throw new Error(`wrangler dev não subiu:\n${log.slice(-1500)}`);
  }
  return { base, stop: () => { child.kill("SIGKILL"); fs.rmSync(dir, { recursive: true, force: true }); }, log: () => log };
}

export function testVars(mock: string): Record<string, string> {
  return {
    FILES_TTL_DAYS: "1", MCP_AUTH_TOKEN: "test-token",
    CF_ACCOUNT_ID: "acc", CF_API_TOKEN: "t", CF_AI_BASE_URL: `${mock}/client/v4`,
    GEMINI_API_KEY: "k", GEMINI_BASE_URL: `${mock}/gemini/v1`, GEMINI_NATIVE_BASE_URL: `${mock}/gemini-native/v1beta`,
    LLAMAFILE_URL: `${mock}/llamafile`, PUBLIC_URL: "https://multi-ia.exemplo.workers.dev",
    MISTRAL_API_KEY: "k", MISTRAL_BASE_URL: `${mock}/mistral/v1`, HF_TOKEN: "k", HF_BASE_URL: `${mock}/hf/v1`, HF_IMAGE_BASE: `${mock}/hf/hf-inference/models`,
    IMAGE_PROVIDER_ORDER: "workers_ai"
  };
}
