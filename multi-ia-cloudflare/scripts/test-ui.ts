/** Teste do painel num Chromium real (headless): status, IAs, imagem, upload, colagem, edição, montagem de vídeo com áudio/legendas, kit, transcrição. */
import { strict as assert } from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { MOCK_PORT, solidPng, startMock, wav } from "./mock.js";
import { startWorker, testVars } from "./lib.js";

const mock = await startMock();
const worker = await startWorker(8801, testVars(`http://127.0.0.1:${MOCK_PORT}`));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mia-ui-"));
const png = (n: number, w = 480, h = 640) => { const f = path.join(tmp, `foto${n}.png`); fs.writeFileSync(f, solidPng(w, h, 40 + n * 50, 160 - n * 30, 80 + n * 40)); return f; };
const photos = [1, 2, 3, 4].map(n => png(n));
const wavFile = path.join(tmp, "narracao.wav"); fs.writeFileSync(wavFile, wav(3));
const srtFile = path.join(tmp, "legenda.srt"); fs.writeFileSync(srtFile, "1\n00:00:00,200 --> 00:00:01,500\nOlá, mundo!\n\n2\n00:00:01,600 --> 00:00:03,000\nSegunda legenda\n");

let passed = 0;
const ok = (n: string, c: unknown, extra = "") => { assert.ok(c, `${n} ${extra}`); passed++; console.log(`  ✔ ${n}`); };
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, "--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--window-size=1280,1000"], headless: "shell", defaultViewport: { width: 1280, height: 1000 } });
const errors: string[] = [];
async function newPage(token = "test-token", url = worker.base, isolated = false) {
  const page = await (isolated ? await browser.createBrowserContext() : browser.defaultBrowserContext()).newPage();
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
  page.on("console", m => { if (m.type() === "error") errors.push(`console.error: ${m.text()}`); });
  if (token) await page.evaluateOnNewDocument(t => localStorage.setItem("mia_token", t), token);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return page;
}
try {
  const page = await newPage();
  const W = (fn: string, ms = 60_000) => page.waitForFunction(fn, { timeout: ms, polling: 150 });
  const text = (sel: string) => page.$eval(sel, e => (e as HTMLElement).innerText);
  const click = (sel: string) => page.$eval(sel, e => (e as HTMLElement).click());
  const setv = (sel: string, v: string) => page.$eval(sel, (e, val) => { (e as HTMLInputElement).value = val; e.dispatchEvent(new Event("change")); }, v);
  const tab = (name: string) => page.$eval(`#tabs button[data-tab="${name}"]`, e => (e as HTMLElement).click());

  console.log("\n[painel: status]");
  await W(`document.querySelector('#connTxt').textContent==='conectado'`);
  await W(`document.querySelectorAll('#caps .cap-i').length>=15`);
  ok("conectado e capacidades listadas", (await page.$$("#caps .cap-i .ok")).length >= 12, await text("#caps"));
  ok("lista de IAs grátis (llama/qwen/deepseek/gemma/gemini/llamafile)", (await page.$$("#provList .li .ok")).length >= 6);
  ok("checkboxes de implementadores", (await page.$$("#codeProviders input")).length >= 6);
  await click("#btnWake"); await W(`document.querySelector('#wakeOut').textContent.includes('no ar')`, 15_000);
  ok("botão Acordar llamafile", true);

  console.log("\n[painel: conversa e vibe code]");
  await tab("chat"); await page.type("#chatPrompt", "Qual a melhor arquitetura?"); await click("#btnChat");
  await W(`document.querySelector('#outChat').innerText.includes('Resposta final fundida')`);
  ok("painel de IAs funde as respostas", /juiz:/.test(await text("#outChat")));
  await tab("code"); await page.type("#codeTask", "Criar um app de tarefas simples em Node com testes"); await page.type("#codeName", "app-ui"); await click("#btnCode");
  await W(`document.querySelector('#outCode').innerText.includes('Projeto gerado')`);
  ok("vibe code: checklist + auditoria corrigida", /Checklist de aceite/.test(await text("#outCode")) && /corrigido/.test(await text("#outCode")), (await text("#outCode")).slice(0, 400));
  const zipHref = await page.$eval("#outCode a[download$='.zip']", a => (a as HTMLAnchorElement).href);
  const zipHead = await page.evaluate(async h => { const r = await fetch(h); const b = new Uint8Array(await r.arrayBuffer()); return { ok: r.ok, sig: String.fromCharCode(b[0], b[1]) }; }, zipHref);
  ok("botão de download do .zip funciona (assinatura PK)", zipHead.ok && zipHead.sig === "PK");

  console.log("\n[painel: imagem IA]");
  await tab("image"); await page.type("#imgPrompt", "gato astronauta neon"); await click("#btnImg");
  await W(`document.querySelector('#outImg .gallery img')`);
  await W(`document.querySelector('#outImg .gallery img').complete`);
  ok("imagem gerada carrega no painel (via /files com token)", await page.$eval("#outImg .gallery img", i => (i as HTMLImageElement).naturalWidth > 0));
  await page.$eval("#outImg .gallery .media button", b => (b as HTMLElement).click());
  await W(`document.querySelectorAll('#items .item').length===1`);
  ok("＋ montagem baixa a imagem e adiciona na lista", true);

  console.log("\n[painel: montagem de fotos]");
  await tab("mount");
  const input = await page.$("#file"); await input!.uploadFile(...photos, wavFile, srtFile);
  await W(`document.querySelectorAll('#items .item').length===7`);
  ok("4 fotos + áudio + legenda adicionados (ficam só no navegador)", true);
  for (const layout of ["grid", "strip_h", "strip_v", "polaroid"]) {
    await setv("#colLayout", layout); await setv("#colTitle", "Férias 2026"); await click("#btnCol");
    await W(`document.querySelector('#outCol').dataset.result && JSON.parse(document.querySelector('#outCol').dataset.result).h>0 && document.querySelector('#outCol img')`);
    const r = JSON.parse(await page.$eval("#outCol", e => (e as HTMLElement).dataset.result!));
    ok(`colagem ${layout} (${r.w}×${r.h}, ${(r.size / 1024).toFixed(0)} KB)`, r.w === 1440 && r.h > 200 && r.size > 3000);
    await page.$eval("#outCol", e => { delete (e as HTMLElement).dataset.result; });
  }
  const px = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 10; c.height = 10; const x = c.getContext("2d")!; x.fillStyle = "rgb(200,40,40)"; x.fillRect(0, 0, 10, 10);
    const img = await (window as any).loadImg(c.toDataURL()); const o = (window as any).editPhoto(img, { w: 0, h: 0, gray: true, bri: 1, sat: 1 }); const d = o.getContext("2d").getImageData(5, 5, 1, 1).data; return [d[0], d[1], d[2]];
  });
  ok("filtro preto e branco: R=G=B nos pixels", px[0] === px[1] && px[1] === px[2] && px[0] > 50, px.join());
  await setv("#edW", "200"); await page.$eval("#edGray", e => ((e as HTMLInputElement).checked = true)); await setv("#edMark", "@conectai"); await click("#btnEdit");
  await W(`document.querySelector('#outEdit').dataset.result`);
  ok("editar foto: redimensiona para 200 px de largura com marca d'água", JSON.parse(await page.$eval("#outEdit", e => (e as HTMLElement).dataset.result!)).w === 200);

  console.log("\n[painel: montagem de vídeo no navegador (MediaRecorder real)]");
  const durInputs = await page.$$("#items .item input[type=number]");
  for (const [i, d] of durInputs.entries()) if (i < 3) await d.evaluate(e => { (e as HTMLInputElement).value = "1.5"; e.dispatchEvent(new Event("change")); });
  const opts = await page.$$eval("#vAudio option", o => o.map(x => [x.value, x.textContent]));
  await setv("#vAudio", opts.find(o => /narracao/.test(String(o[1])))![0]!);
  await setv("#vSrt", (await page.$$eval("#vSrt option", o => o.map(x => [x.value, x.textContent]))).find(o => /legenda/.test(String(o[1])))![0]!);
  await setv("#vQual", "540"); await setv("#vTrans", "slideleft");
  // desmarca a 4ª foto e a imagem de IA para controlar a duração: usa só 3 itens
  const checks = await page.$$("#items .item input[type=checkbox]"); for (const [i, c] of checks.entries()) { const on = await c.evaluate(e => (e as HTMLInputElement).checked); if (i >= 3 && on) await c.click(); }
  await click("#btnVid");
  await W(`document.querySelector('#outVid video') || document.querySelector('#outVid .err')`, 90_000);
  const vr = JSON.parse((await page.$eval("#outVid", e => (e as HTMLElement).dataset.result)) ?? "null");
  ok("vídeo gravado: 540×960, WebM/MP4, com áudio", vr && vr.width === 540 && vr.height === 960 && /video\/(webm|mp4)/.test(vr.mime) && vr.hasAudio, JSON.stringify(vr) + (await text("#outVid")).slice(0, 200));
  ok(`duração ≈ 3 cenas × 1,5 s − 2 transições × 0,6 s = 3,3 s (obtido ${vr.duration.toFixed(2)})`, Math.abs(vr.duration - 3.3) < 0.2);
  ok(`arquivo gravado tem conteúdo (${(vr.size / 1024).toFixed(0)} KB)`, vr.size > 8000);
  const frame = await page.evaluate(async () => {
    const v = document.querySelector("#outVid video") as HTMLVideoElement; v.muted = true; await v.play().catch(() => {});
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext("2d")!;
    let best = [0, 0, 0], samples = 0;
    for (let i = 0; i < 14; i++) { await new Promise(r => setTimeout(r, 200)); x.drawImage(v, 0, 0); const d = x.getImageData(c.width / 2, c.height / 3, 1, 1).data; samples++; if (Math.max(d[0], d[1], d[2]) > Math.max(...best)) best = [d[0], d[1], d[2]]; }
    return { w: v.videoWidth, h: v.videoHeight, px: best, samples, t: v.currentTime };
  });
  ok("o vídeo reproduz e o quadro não é preto (cor da foto)", frame.w === 540 && frame.h === 960 && frame.px.some(c => c > 30), JSON.stringify(frame));
  await tab("mount");

  console.log("\n[painel: vídeo IA completo (kit → montagem no navegador)]");
  await tab("video"); await page.type("#pBrief", "Como economizar energia em casa, dicas rápidas"); await setv("#pScenes", "3"); await setv("#pTrans", "fade");
  await click("#btnProdDry"); await W(`document.querySelector('#outProd').innerText.includes('Cena número 1')`);
  ok("só roteiro (não gera kit)", !(await page.$("#btnKit")));
  await click("#btnProd"); await W(`document.querySelector('#btnKit')`, 60_000);
  ok("kit gerado: 3 cenas listadas com imagem", (await page.$$("#kitBox .kitscene")).length === 3 && (await page.$$("#kitBox .kitscene img")).length === 3);
  await click("#btnKit"); await W(`document.querySelector('#outKit video') || document.querySelector('#outKit .err')`, 120_000);
  const kr = JSON.parse((await page.$eval("#outKit", e => (e as HTMLElement).dataset.result)) ?? "null");
  ok("vídeo do kit montado com narração e legendas", kr && kr.hasAudio && kr.width === 540, JSON.stringify(kr) + (await text("#outKit")).slice(0, 200));
  ok(`duração do kit coerente (${kr.duration.toFixed(1)} s ≈ 3×(1,5+0,5 s da fala + 0,5)−2×0,5)`, kr.duration > 6 && kr.duration < 12);
  const kitId = (await text("#outProd")).match(/\?kit=([\w-]+)/)![1];

  console.log("\n[painel: voz e visão]");
  await tab("voice"); await page.type("#ttsText", "Olá, este é um teste de voz."); await click("#btnTts");
  await W(`document.querySelector('#outTts audio')`);
  ok("narração (Gemini TTS) gera player de áudio", true);
  const wi = await page.$$eval("#trPick option", o => o.map(x => [x.value, x.textContent]));
  await setv("#trPick", wi.find(o => /narracao/.test(String(o[1])))![0]!); await click("#btnTr");
  await W(`document.querySelector('#outTr').innerText.includes('texto transcrito de teste')`);
  ok("transcrição (Whisper grátis) do arquivo local", true);
  const wavInfo = await page.evaluate(async () => {
    const l = await (window as any).toolJson("media_list_files", { dir: "uploads", limit: 10 }); const key = l.files.find((f: any) => /fala/.test(f.key)).key;
    const b = new DataView(await (await fetch((window as any).fileUrl(key))).arrayBuffer()); return { rate: b.getUint32(24, true), ch: b.getUint16(22, true), bits: b.getUint16(34, true), bytes: b.byteLength };
  });
  ok("o navegador enviou só o áudio: WAV 16 kHz mono 16-bit", wavInfo.rate === 16000 && wavInfo.ch === 1 && wavInfo.bits === 16 && wavInfo.bytes < 200_000, JSON.stringify(wavInfo));
  await setv("#trFmt", "srt"); await click("#btnTr"); await W(`document.querySelector('#outTr').innerText.includes('-->')`);
  ok("transcrição em SRT vira item de legenda na montagem", (await page.$$eval("#items .item", e => e.map(x => (x as HTMLElement).dataset.name))).includes("transcricao.srt"));
  await tab("image");
  const vopts = await page.$$eval("#visPick option", o => o.map(x => x.value)); await setv("#visPick", vopts[0]); await click("#btnVis");
  await W(`document.querySelector('#outVis').innerText.length>10`);
  ok("visão: imagem local enviada reduzida em JPEG e analisada", !/❌/.test(await text("#outVis")), await text("#outVis"));

  console.log("\n[painel: IAs grátis]");
  await tab("free"); await W(`document.querySelectorAll('#catGrid .cat-card').length>=25`);
  const links = await page.$$eval("#catGrid a", a => a.map(x => ({ h: (x as HTMLAnchorElement).href, t: x.getAttribute("target"), r: x.getAttribute("rel") })));
  ok("25 cartões com links externos seguros (_blank + noopener)", links.length >= 25 && links.every(l => /^https:\/\//.test(l.h) && l.t === "_blank" && /noopener/.test(l.r ?? "")));
  await page.$eval("#catChips [data-filter='video']", b => (b as HTMLElement).click());
  ok("filtro Vídeo mostra Google Flow, Kling, Runway…", (await page.$$eval("#catGrid .cat-card", c => c.map(x => (x as HTMLElement).dataset.name))).every(n => ["Meta AI", "Upsampler", "Vidnoz", "Google Flow", "Kling", "PixVerse", "HeyGen", "Runway"].includes(n!)));
  await page.$eval("#catChips [data-filter='api']", b => (b as HTMLElement).click());
  ok("filtro Com API aqui mostra só integradas/equivalentes", (await page.$$eval("#catGrid .cat-card .tag", t => t.map(x => x.textContent))).every(t => /integrada|equivalente/.test(String(t))));

  console.log("\n[painel: biblioteca, link de kit e token]");
  await tab("lib"); await click("#btnLib"); await W(`document.querySelectorAll('#outLib .media').length>0`);
  ok("biblioteca lista imagens do servidor", true);
  const p2 = await newPage("test-token", `${worker.base}/?kit=${kitId}`);
  await p2.waitForFunction(`document.querySelector('#btnKit')`, { timeout: 30_000 });
  ok("link ?kit=ID abre direto o kit para montar", await p2.$eval("#tab-video", e => e.classList.contains("on")));
  const p3 = await newPage("");
  await p3.evaluate(() => localStorage.clear()); await p3.reload({ waitUntil: "domcontentloaded" });
  await p3.waitForFunction(`document.querySelector('#connTxt').textContent==='informe o token'`, { timeout: 20_000 });
  ok("sem token salvo: pede o token (não chama a API)", true);
  const p4 = await newPage("token-errado");
  await p4.waitForFunction(`document.querySelector('#connTxt').textContent==='sem conexão'`, { timeout: 20_000 });
  ok("token errado: mostra sem conexão e erro claro", /inválido|ausente/.test(await p4.$eval("#caps", e => (e as HTMLElement).innerText)));

  ok("nenhum erro de JavaScript/console durante todo o teste", errors.filter(e => !/401|503|Failed to load resource/.test(e)).length === 0, errors.join(" | "));
  console.log(`\n✅ ${passed} verificações do painel no Chromium passaram`);
} catch (e) {
  console.error("\n❌ FALHOU:", e instanceof Error ? e.message : e, "\nerros do navegador:", errors.slice(0, 5), "\n--- log wrangler ---\n", worker.log().slice(-800));
  process.exitCode = 1;
} finally {
  await browser.close(); worker.stop(); mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
