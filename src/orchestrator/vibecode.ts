import { MAX_CANDIDATE_CHARS } from "../constants.js";
import type { ChatMessage, Provider } from "../providers/types.js";
import { availableProviders, noProviderHelp, pickByOrder } from "../providers/registry.js";
import { clip, errMsg, extractJson, mapLimit } from "../util.js";
import { fanOut } from "./ensemble.js";
import { FILE_FORMAT_RULES, filesToPrompt, mergeFiles, parseFiles, type CodeFile } from "./files.js";

export interface Plan {
  summary: string;
  stack?: string;
  files: { path: string; purpose: string }[];
  acceptance: string[];
  risks?: string[];
}
export interface ReviewIssue { severity: string; file?: string; description: string; fix?: string }
export interface AuditRound { round: number; ok: boolean; missing: string[]; bugs: string[]; fixed: boolean }
export interface VibeResult {
  plan: Plan;
  planner: string;
  implementers: { provider: string; files: number; ms: number }[];
  failed: { provider: string; stage: string; error: string }[];
  reviews: { reviewer: string; target: string; score?: number; issues: ReviewIssue[] }[];
  merger?: string;
  audits: AuditRound[];
  files: CodeFile[];
  notes: string;
  stages: string[];
}

const lang = (l: string) => `Write explanations and code comments in ${l}. Identifiers in English.`;

const PLAN_SYSTEM = (l: string) => `[[STAGE:PLAN]] You are a principal software architect doing "vibe coding" planning.
Turn the user's request into a concrete build plan. ${lang(l)}
Return ONLY valid JSON: {"summary": string, "stack": string, "files": [{"path": string, "purpose": string}], "acceptance": [string], "risks": [string]}.
"acceptance" must be a checklist of verifiable requirements (what must exist/work), derived from the request — include every feature the user mentioned.
Keep the file list minimal but complete (config, entrypoint, README, env example when relevant). Paths are relative, forward slashes.`;

const IMPLEMENT_SYSTEM = (l: string, label: string) => `[[STAGE:IMPLEMENT]] You are ${label}, a senior engineer. Implement the plan completely.
${lang(l)} Production-quality, secure defaults, error handling, no placeholders or TODO stubs for required features.
${FILE_FORMAT_RULES}
After the files, add one block: <<<NOTES>>> short list of assumptions/how to run <<<END>>>`;

const REVIEW_SYSTEM = `[[STAGE:REVIEW]] You are a meticulous code reviewer. Compare the candidate implementation against the plan's acceptance checklist.
Find real bugs, missing requirements, security problems, broken imports/paths, and incomplete files.
Return ONLY JSON: {"score": number 0-10, "issues": [{"severity": "high|medium|low", "file": string, "description": string, "fix": string}]}.`;

const MERGE_SYSTEM = (l: string) => `[[STAGE:MERGE]] You are the lead engineer merging several independent implementations into ONE final codebase.
Take the best architecture and the best parts of each candidate, apply every valid reviewer issue, and make sure EVERY acceptance item is satisfied.
${lang(l)}
${FILE_FORMAT_RULES}
After the files, add: <<<NOTES>>> how to run, assumptions, what was merged from where <<<END>>>`;

const AUDIT_SYSTEM = `[[STAGE:AUDIT]] You are a strict QA auditor. Check the final files against EVERY acceptance item and the original request.
Look for anything left out, wrong imports, missing files referenced elsewhere, inconsistent names, unfinished code.
Return ONLY JSON: {"ok": boolean, "missing": [string], "bugs": [string]}. ok=true only if nothing is missing and no real bug remains.`;

const FIX_SYSTEM = (l: string) => `[[STAGE:FIX]] You are the lead engineer. Fix ALL the listed missing items and bugs. ${lang(l)}
Output ONLY the files that change (complete content each).
${FILE_FORMAT_RULES}
After the files add: <<<NOTES>>> what you fixed <<<END>>>`;

function notesOf(text: string): string {
  const m = text.match(/<<<NOTES>>>([\s\S]*?)<<<END>>>/);
  return m ? m[1].trim() : "";
}

async function ask(p: Provider, system: string, user: string, opts: { json?: boolean; maxTokens?: number; temperature?: number; signal?: AbortSignal } = {}) {
  const messages: ChatMessage[] = [{ role: "system", content: system }, { role: "user", content: user }];
  return p.chat({ messages, json: opts.json, maxTokens: opts.maxTokens ?? 12000, temperature: opts.temperature ?? 0.2, signal: opts.signal, timeoutMs: 6 * 60_000 });
}

export async function runVibeCode(args: {
  task: string;
  language?: string;
  contextFiles?: CodeFile[];
  implementers?: string[];
  planner?: string;
  maxImplementers?: number;
  auditRounds?: number;
  signal?: AbortSignal;
}): Promise<VibeResult> {
  const l = args.language ?? "pt-BR";
  const avail = await availableProviders();
  if (avail.length === 0) throw new Error(noProviderHelp());

  const stages: string[] = [];
  const failed: VibeResult["failed"] = [];
  const planner = (args.planner && avail.find(p => p.id === args.planner)) || pickByOrder(avail)!;
  const judge = planner;

  // 1) PLANO ----------------------------------------------------------------
  const ctx = args.contextFiles?.length ? `\n\nEXISTING FILES (context):\n${filesToPrompt(args.contextFiles, 30_000)}` : "";
  let plan: Plan = { summary: args.task, files: [], acceptance: [args.task] };
  try {
    const r = await ask(planner, PLAN_SYSTEM(l), `REQUEST:\n${args.task}${ctx}`, { json: true, maxTokens: 4000, signal: args.signal });
    const parsed = extractJson<Partial<Plan>>(r.text);
    if (parsed?.summary || parsed?.files) {
      plan = {
        summary: String(parsed.summary ?? args.task),
        stack: parsed.stack ? String(parsed.stack) : undefined,
        files: Array.isArray(parsed.files) ? parsed.files.map(f => ({ path: String(f.path), purpose: String(f.purpose ?? "") })) : [],
        acceptance: Array.isArray(parsed.acceptance) && parsed.acceptance.length ? parsed.acceptance.map(String) : [args.task],
        risks: Array.isArray(parsed.risks) ? parsed.risks.map(String) : undefined
      };
    }
    stages.push(`plano: ${planner.id}`);
  } catch (e) {
    failed.push({ provider: planner.id, stage: "plano", error: errMsg(e) });
    stages.push(`plano: falhou em ${planner.id}, usando a própria tarefa como plano`);
  }
  const planText = JSON.stringify(plan, null, 2);

  // 2) IMPLEMENTAÇÃO EM PARALELO -----------------------------------------------
  const pool = args.implementers?.length ? avail.filter(p => args.implementers!.includes(p.id)) : avail;
  const impls = (pool.length ? pool : avail).slice(0, args.maxImplementers ?? 4);
  const implPrompt = `REQUEST:\n${args.task}\n\nPLAN:\n${planText}${ctx}`;
  const implRuns = await mapLimit(impls, 4, p => ask(p, IMPLEMENT_SYSTEM(l, p.label), implPrompt, { signal: args.signal }));
  const candidates: { provider: Provider; files: CodeFile[]; ms: number; notes: string }[] = [];
  implRuns.forEach((r, i) => {
    if (r.status === "rejected") { failed.push({ provider: impls[i].id, stage: "implementação", error: errMsg(r.reason) }); return; }
    const files = parseFiles(r.value.text);
    if (files.length === 0) failed.push({ provider: impls[i].id, stage: "implementação", error: "resposta sem arquivos no formato esperado" });
    else candidates.push({ provider: impls[i], files, ms: r.value.ms, notes: notesOf(r.value.text) });
  });
  stages.push(`implementação: ${candidates.map(c => c.provider.id).join(", ") || "nenhuma"}`);
  if (candidates.length === 0) {
    throw new Error(`Nenhuma IA conseguiu gerar código válido.\n${failed.map(f => `• ${f.provider} (${f.stage}): ${f.error}`).join("\n")}`);
  }

  // 3) REVISÃO CRUZADA ----------------------------------------------------------
  const reviews: VibeResult["reviews"] = [];
  if (candidates.length > 1) {
    const reviewRuns = await mapLimit(candidates, 4, async (cand, i) => {
      const target = candidates[(i + 1) % candidates.length];
      const reviewer = cand.provider;
      const r = await ask(reviewer, REVIEW_SYSTEM, `PLAN:\n${planText}\n\nCANDIDATE (${target.provider.id}):\n${filesToPrompt(target.files, MAX_CANDIDATE_CHARS)}`, { json: true, maxTokens: 4000, signal: args.signal });
      const parsed = extractJson<{ score?: number; issues?: ReviewIssue[] }>(r.text);
      return { reviewer: reviewer.id, target: target.provider.id, score: typeof parsed?.score === "number" ? parsed.score : undefined, issues: Array.isArray(parsed?.issues) ? parsed!.issues!.map(x => ({ severity: String(x.severity ?? "medium"), file: x.file, description: String(x.description ?? ""), fix: x.fix })) : [] };
    });
    reviewRuns.forEach((r, i) => {
      if (r.status === "fulfilled") reviews.push(r.value);
      else failed.push({ provider: candidates[i].provider.id, stage: "revisão", error: errMsg(r.reason) });
    });
    stages.push(`revisão cruzada: ${reviews.length} revisões`);
  }

  // 4) MESCLA -------------------------------------------------------------------
  let finalFiles = candidates[0].files;
  let notes = candidates[0].notes;
  let merger: string | undefined;
  if (candidates.length > 1) {
    const candText = candidates.map(c => `=== CANDIDATE ${c.provider.id} ===\n${filesToPrompt(c.files, MAX_CANDIDATE_CHARS)}`).join("\n\n");
    const revText = reviews.length ? JSON.stringify(reviews, null, 2) : "(none)";
    try {
      const r = await ask(judge, MERGE_SYSTEM(l), `REQUEST:\n${args.task}\n\nPLAN:\n${planText}\n\nCANDIDATES:\n${candText}\n\nREVIEWS:\n${clip(revText, 20_000)}`, { maxTokens: 16000, signal: args.signal });
      const merged = parseFiles(r.text);
      if (merged.length > 0) { finalFiles = merged; notes = notesOf(r.text) || notes; merger = judge.id; stages.push(`mescla: ${judge.id}`); }
      else throw new Error("mescla sem arquivos");
    } catch (e) {
      failed.push({ provider: judge.id, stage: "mescla", error: errMsg(e) });
      const best = [...candidates].sort((a, b) => {
        const sa = reviews.find(r => r.target === a.provider.id)?.score ?? 0;
        const sb = reviews.find(r => r.target === b.provider.id)?.score ?? 0;
        return sb - sa || b.files.length - a.files.length;
      })[0];
      finalFiles = best.files; notes = best.notes;
      stages.push(`mescla falhou — usando a melhor candidata (${best.provider.id})`);
    }
  } else {
    stages.push("mescla: não necessária (1 candidata)");
  }

  // 5) AUDITORIA + CORREÇÃO (critério de aceite) ----------------------------------
  const audits: AuditRound[] = [];
  const rounds = Math.max(0, Math.min(args.auditRounds ?? 2, 4));
  for (let round = 1; round <= rounds; round++) {
    try {
      const r = await ask(judge, AUDIT_SYSTEM, `REQUEST:\n${args.task}\n\nACCEPTANCE:\n${plan.acceptance.map((a, i) => `${i + 1}. ${a}`).join("\n")}\n\nFINAL FILES:\n${filesToPrompt(finalFiles, MAX_CANDIDATE_CHARS)}`, { json: true, maxTokens: 3000, signal: args.signal });
      const parsed = extractJson<{ ok?: boolean; missing?: string[]; bugs?: string[] }>(r.text);
      const missing = (parsed?.missing ?? []).map(String), bugs = (parsed?.bugs ?? []).map(String);
      const ok = parsed?.ok === true && missing.length === 0 && bugs.length === 0;
      const entry: AuditRound = { round, ok, missing, bugs, fixed: false };
      audits.push(entry);
      if (ok) break;
      const fixR = await ask(judge, FIX_SYSTEM(l), `REQUEST:\n${args.task}\n\nMISSING:\n${missing.join("\n") || "(none)"}\n\nBUGS:\n${bugs.join("\n") || "(none)"}\n\nCURRENT FILES:\n${filesToPrompt(finalFiles, MAX_CANDIDATE_CHARS)}`, { maxTokens: 16000, signal: args.signal });
      const updates = parseFiles(fixR.text);
      if (updates.length > 0) { finalFiles = mergeFiles(finalFiles, updates); entry.fixed = true; const n = notesOf(fixR.text); if (n) notes += `\n[rodada ${round}] ${n}`; }
    } catch (e) {
      failed.push({ provider: judge.id, stage: `auditoria ${round}`, error: errMsg(e) });
      break;
    }
  }
  stages.push(`auditoria: ${audits.length} rodada(s), ${audits.at(-1)?.ok ? "aprovada" : audits.length ? "com pendências" : "não executada"}`);

  return {
    plan, planner: planner.id,
    implementers: candidates.map(c => ({ provider: c.provider.id, files: c.files.length, ms: c.ms })),
    failed, reviews, merger, audits, files: finalFiles, notes, stages
  };
}

export async function runCodeReview(args: { code: string; goal?: string; reviewers?: string[]; signal?: AbortSignal }) {
  const avail = await availableProviders(args.reviewers);
  if (avail.length === 0) throw new Error(noProviderHelp());
  const messages: ChatMessage[] = [
    { role: "system", content: REVIEW_SYSTEM },
    { role: "user", content: `GOAL:\n${args.goal ?? "General correctness, security and completeness."}\n\nCODE:\n${clip(args.code, 80_000)}` }
  ];
  const { ok, failed } = await fanOut(avail, messages, { json: true, maxTokens: 4000, temperature: 0.1, signal: args.signal });
  const reviews = ok.map(r => {
    const parsed = extractJson<{ score?: number; issues?: ReviewIssue[] }>(r.text);
    return { reviewer: r.provider, score: parsed?.score, issues: parsed?.issues ?? [], raw: parsed ? undefined : r.text };
  });
  return { reviews, failed };
}
