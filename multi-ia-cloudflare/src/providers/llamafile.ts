import { env } from "../config.js";
import { request, sleep } from "../util.js";
import { OpenAICompatProvider } from "./openaiCompat.js";

/** llamafile rodando em um Hugging Face Space (Docker, grátis, sem cartão). Dorme após inatividade: use wake(). */
export class LlamafileProvider extends OpenAICompatProvider {
  constructor(private root: string, private key?: string) {
    super({
      id: "llamafile", label: "llamafile na nuvem (Qwen3 4B Thinking · HF Space)", kind: "local", needsKey: false, vision: false,
      baseUrl: `${root.replace(/\/+$/, "")}/v1`, apiKey: key, model: env("LLAMAFILE_MODEL", "qwen3-4b-thinking-2507")!,
      strengths: ["gratis", "sem-cartao", "open-source", "raciocinio"]
    });
  }
  async ping(): Promise<boolean> {
    try {
      const res = await request(`${this.root.replace(/\/+$/, "")}/health`, { who: "llamafile", method: "GET", headers: this.key ? { Authorization: `Bearer ${this.key}` } : {}, timeoutMs: 4000, retries: 0 });
      const j = (await res.json()) as { status?: string };
      return j.status === "ok";
    } catch { return false; }
  }
  /** Espera o Space acordar (pode levar de 1 a 3 minutos na primeira chamada depois de dormir). */
  async wake(maxMs = 25_000): Promise<{ up: boolean; waitedMs: number }> {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      if (await this.ping()) return { up: true, waitedMs: Date.now() - t0 };
      await sleep(3000);
    }
    return { up: false, waitedMs: Date.now() - t0 };
  }
}
