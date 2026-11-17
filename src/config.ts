/** Variáveis e bindings do Worker. `setEnv(env)` é chamado no início de cada requisição. */
export interface Env {
  AI?: { run(model: string, input: unknown, options?: unknown): Promise<unknown> };
  FILES: KVNamespace;
  ASSETS: Fetcher;
  [key: string]: unknown;
}

let ENV: Env | Record<string, unknown> = {};
export const setEnv = (e: Env) => { ENV = e; };
export const bindings = () => ENV as Env;

export function env(name: string, fallback?: string): string | undefined {
  const v = (ENV as Record<string, unknown>)[name];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : fallback;
}
export function envList(name: string, fallback = ""): string[] {
  return (env(name, fallback) ?? "").split(",").map(s => s.trim()).filter(Boolean);
}
export function envInt(name: string, fallback: number): number {
  const n = Number(env(name));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
export function envBool(name: string, fallback = false): boolean {
  const v = env(name);
  return v === undefined ? fallback : ["1", "true", "yes", "sim", "on"].includes(v.toLowerCase());
}
