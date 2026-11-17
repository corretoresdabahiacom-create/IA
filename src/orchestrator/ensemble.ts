import { MAX_CANDIDATE_CHARS } from "../constants.js";
import type { ChatMessage, ChatResult, Provider } from "../providers/types.js";
import { availableProviders, noProviderHelp, pickByOrder } from "../providers/registry.js";
import { clip, errMsg, mapLimit } from "../util.js";

export interface Failure { provider: string; error: string }
export interface FanOutResult { ok: ChatResult[]; failed: Failure[] }

/** Consulta várias IAs em paralelo; falha de uma não derruba as outras. */
export async function fanOut(
  providers: Provider[],
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal; json?: boolean; concurrency?: number } = {}
): Promise<FanOutResult> {
  const settled = await mapLimit(providers, opts.concurrency ?? 4, p =>
    p.chat({ messages, temperature: opts.temperature, maxTokens: opts.maxTokens, timeoutMs: opts.timeoutMs, signal: opts.signal, json: opts.json })
  );
  const ok: ChatResult[] = [];
  const failed: Failure[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") ok.push(r.value);
    else failed.push({ provider: providers[i].id, error: errMsg(r.reason) });
  });
  return { ok, failed };
}

export interface EnsembleOutput {
  answer: string;
  judge?: string;
  candidates: ChatResult[];
  failed: Failure[];
  mode: "synthesize" | "all" | "single";
}

const JUDGE_SYSTEM = `[[STAGE:JUDGE]] You are the chief editor of a panel of AI assistants.
You receive a question and several anonymous candidate answers (A, B, C...).
Your job: produce ONE final answer that is better than any single candidate.
- Keep what is correct, drop what is wrong or unsupported; resolve disagreements by reasoning, not by majority alone.
- If candidates disagree on a fact you cannot settle, say so briefly.
- Answer in the same language as the question. Do not mention "candidates" unless you add the short section below.
- End with a section "### Notas do juiz" (max 4 bullets): key disagreements and what you chose.`;

export async function synthesize(judge: Provider, question: string, candidates: ChatResult[], signal?: AbortSignal): Promise<ChatResult> {
  const body = candidates
    .map((c, i) => `--- Candidate ${String.fromCharCode(65 + i)} ---\n${clip(c.text, MAX_CANDIDATE_CHARS)}`)
    .join("\n\n");
  return judge.chat({
    messages: [
      { role: "system", content: JUDGE_SYSTEM },
      { role: "user", content: `QUESTION:\n${question}\n\nCANDIDATE ANSWERS:\n${body}` }
    ],
    temperature: 0.2, maxTokens: 6000, signal
  });
}

export async function runEnsemble(args: {
  prompt: string;
  system?: string;
  providers?: string[];
  judge?: string;
  mode?: "synthesize" | "all";
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<EnsembleOutput> {
  const avail = await availableProviders(args.providers);
  if (avail.length === 0) throw new Error(args.providers?.length ? `Nenhum dos provedores pedidos (${args.providers.join(", ")}) está disponível/configurado. Use ia_list_providers.` : noProviderHelp());
  const messages: ChatMessage[] = [
    ...(args.system ? [{ role: "system" as const, content: args.system }] : []),
    { role: "user", content: args.prompt }
  ];
  const { ok, failed } = await fanOut(avail, messages, { temperature: args.temperature ?? 0.4, maxTokens: args.maxTokens ?? 4096, signal: args.signal });
  if (ok.length === 0) throw new Error(`Todas as IAs falharam:\n${failed.map(f => `• ${f.provider}: ${f.error}`).join("\n")}`);
  if (ok.length === 1) return { answer: ok[0].text, candidates: ok, failed, mode: "single" };
  if (args.mode === "all") return { answer: "", candidates: ok, failed, mode: "all" };
  const judgeProv = args.judge ? avail.find(p => p.id === args.judge) : pickByOrder(avail);
  if (!judgeProv) throw new Error(`Juiz "${args.judge}" indisponível. Disponíveis: ${avail.map(p => p.id).join(", ")}.`);
  try {
    const final = await synthesize(judgeProv, args.prompt, ok, args.signal);
    return { answer: final.text, judge: judgeProv.id, candidates: ok, failed, mode: "synthesize" };
  } catch (e) {
    // Juiz falhou: devolve a melhor resposta disponível em vez de perder o trabalho.
    failed.push({ provider: `${judgeProv.id} (juiz)`, error: errMsg(e) });
    const longest = [...ok].sort((a, b) => b.text.length - a.text.length)[0];
    return { answer: longest.text, judge: undefined, candidates: ok, failed, mode: "single" };
  }
}
