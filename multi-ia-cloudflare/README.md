# multi-ia-cloudflare — MCP multi-IA 100% gratuito (sem cartão)

Um servidor **MCP** + **painel web** no **Cloudflare Workers (plano Free)** que coloca várias IAs para trabalhar juntas e cria imagens, voz e vídeos. **Nada pago, nenhum cartão**: Workers, Workers AI e KV são gratuitos, e o **llamafile** roda num **Hugging Face Space** gratuito.

> **Por que o llamafile não roda "dentro" do Cloudflare?** Workers não executam binários e os Containers do Cloudflare são pagos. Por isso o llamafile (com o Qwen3 do vídeo) fica num Hugging Face Space (Docker, CPU grátis) e o Worker o chama como uma IA a mais. O Workers AI já oferece Llama, Qwen, DeepSeek-R1 e Gemma grátis e rápido, no próprio Cloudflare.

## O que ele faz

| Quero… | Use |
|---|---|
| Criar um app com várias IAs ("vibe code") | `ia_vibe_code` — arquiteto planeja → IAs implementam em paralelo → revisão cruzada → fusão → auditoria do que faltou + correção; devolve **.zip** |
| Melhor resposta combinando todas | `ia_ensemble` (juiz funde; `mode=all` mostra cada uma) |
| Falar com uma IA específica | `ia_chat` (`llama`, `qwen`, `deepseek`, `gemma`, `gemini`, `mistral`, `huggingface`, `llamafile`, `claude`, `chatgpt`, `grok`, `openrouter`, `custom`) |
| Revisar código com várias IAs | `ia_code_review` |
| Analisar imagem | `ia_vision_describe` (Gemini grátis, ou Claude/ChatGPT/Grok com chave) |
| Embeddings | `ia_embed` (BGE-M3 grátis) |
| Ver o que está ativo | `ia_health`, `ia_list_providers` |
| Catálogo das IAs grátis (links, limites e como cada uma se liga aqui) | `ia_free_catalog` — também na aba **🌐 IAs grátis** do painel |
| Acordar o llamafile (Space dorme) | `ia_wake_llamafile` |
| Gerar imagem | `media_generate_image` (FLUX.1 schnell e SDXL Lightning grátis; Gemini/OpenAI/Grok opcionais) |
| Narração | `media_text_to_speech` (Gemini TTS grátis p/ português; MeloTTS p/ en/es/fr/zh/ja/ko) |
| Transcrever | `media_transcribe` (Whisper large-v3-turbo grátis; fallback Groq/OpenAI) |
| Vídeo completo | `media_produce_video` — roteiro (painel de IAs) + imagens + voz no servidor; o **painel monta o vídeo no navegador** |
| Listar arquivos | `media_list_files` |

**Montagem de fotos e vídeos** (colagem, edição de foto, vídeo com transições/Ken Burns/narração/legendas) roda **no navegador** (aba 🎞️ Montagem): o plano gratuito não tem FFmpeg, e assim não gasta cota nem envia suas fotos. O vídeo é gravado em tempo real: mantenha a aba aberta e visível.

2 resources (`multi-ia://providers`, `multi-ia://capabilities`) e 2 prompts (`vibe_code_app`, `reels_video`).

## Publicar (grátis)
```powershell
.\deploy-cloudflare.ps1                       # só o Worker (Llama/Qwen/DeepSeek-R1/Gemma já funcionam)
.\deploy-cloudflare.ps1 -HfUser seu-usuario   # + llamafile no Hugging Face
```
O script instala, faz login no Cloudflare (abre o navegador), publica, gera o `MCP_AUTH_TOKEN` (secret) e imprime o endereço e o token. No painel: ⚙️ **Token** → cole.
Conectar ao Claude Code: `claude mcp add --transport http multi-ia https://SEU-WORKER.workers.dev/mcp --header "Authorization: Bearer SEU_TOKEN"`.

Chaves **opcionais** (`npx wrangler secret put NOME`): `GEMINI_API_KEY` (grátis em aistudio.google.com, sem cartão — **necessária para narração em português** e dá visão), `GROQ_API_KEY` (grátis), `OPENROUTER_API_KEY` (modelos `:free`), `MISTRAL_API_KEY` (plano grátis "Experiment" em console.mistral.ai), `HF_TOKEN` (Hugging Face: chat com modelos abertos e imagem FLUX, com créditos grátis limitados). Pagas e sem camada gratuita: `ANTHROPIC_API_KEY` (Claude), `OPENAI_API_KEY` (ChatGPT), `XAI_API_KEY` (Grok), `DEEPSEEK_API_KEY`. Variáveis avançadas (trocar modelo, ordem de provedores): `MISTRAL_MODEL`, `MISTRAL_BASE_URL`, `HF_MODEL`, `HF_BASE_URL`, `HF_IMAGE_MODEL`, `HF_IMAGE_BASE`, `WAI_LLAMA_MODEL`, `WAI_QWEN_MODEL`, `WAI_DEEPSEEK_MODEL`, `WAI_GEMMA_MODEL`, `WAI_IMAGE_MODEL`, `WAI_IMAGE_MODEL_SIZED`, `WAI_STT_MODEL`, `WAI_TTS_MODEL`, `WAI_EMBED_MODEL`, `JUDGE_ORDER`, `IMAGE_PROVIDER_ORDER`, `TTS_PROVIDER_ORDER`, `STT_PROVIDER_ORDER`, `GEMINI_MODEL`, `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE`, `GEMINI_IMAGE_MODEL`, `GROQ_BASE_URL`, `GROQ_STT_MODEL`, `QWEN_MODEL`, `QWEN_BASE_URL`, `LLAMA_MODEL`, `LLAMA_BASE_URL`, `OPENAI_MODEL`, `OPENAI_IMAGE_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE`, `OPENAI_STT_MODEL`, `OPENAI_EMBEDDING_MODEL`, `OPENAI_BASE_URL`, `CLAUDE_MODEL`, `ANTHROPIC_BASE_URL`, `GROK_MODEL`, `XAI_BASE_URL`, `XAI_IMAGE_MODEL`, `DEEPSEEK_MODEL`, `DEEPSEEK_BASE_URL`, `TOGETHER_API_KEY`, `LLAMA_API_KEY`, `QWEN_API_KEY`, `GOOGLE_API_KEY`, `GEMINI_BASE_URL`, `GEMINI_NATIVE_BASE_URL`, `GEMINI_EMBEDDING_MODEL`, `OPENROUTER_BASE_URL`, `OPENROUTER_MODEL`, `CUSTOM_BASE_URL`, `CUSTOM_API_KEY`, `CUSTOM_MODEL`, `CUSTOM_LABEL`, `LLAMAFILE_MODEL`, `MCP_CORS_ORIGINS`, `FILES_TTL_DAYS`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_AI_BASE_URL` (as três últimas só para rodar fora do Cloudflare).

### llamafile (Hugging Face Space)
`hf-space/` tem o `Dockerfile` (llamafile 0.10.1 + o Qwen3-4B-Thinking do vídeo, Q4_K_M), `start.sh` e `README.md` do Space. O script publica por `git push`; você só cria o Space (Docker, Blank, CPU basic) e adiciona o secret `LLAMAFILE_API_KEY`. O Space dorme após dias sem uso; o Worker tem um **cron grátis (a cada 12 h)** que o mantém acordado, e `ia_wake_llamafile` acorda sob demanda. Em CPU o Qwen3-4B responde devagar (poucos tokens/s) — ele é um bom *colega de painel*, não o mais rápido.

## As IAs grátis da sua lista
Integrei o que tem **API oficial gratuita, sem cartão**: **Gemini**, **Mistral** (plano Experiment) e **Hugging Face** (modelos abertos do HuggingChat + FLUX), além do Workers AI. Para o resto, a aba **🌐 IAs grátis** mostra cada site com link, limites da sua lista e o status:
- ✅ **integrada** — usa a API oficial dela aqui (Gemini, Mistral);
- 🟰 **equivalente** — o site não tem API pública grátis, mas o mesmo modelo/família roda aqui por outro caminho oficial (Meta AI→Llama, DeepSeek→R1 no Workers AI, HuggingChat→Hugging Face, Raphael AI→FLUX);
- 💳 **opcional (paga)** — Claude, ChatGPT, Grok: o provedor está pronto, entra se você tiver chave;
- 🔗 **só o site** — Perplexity, Duck.ai, Copilot, Perchance, Craiyon, Designer, Ideogram, Firefly, Leonardo, Upsampler, Vidnoz, Google Flow, Kling, PixVerse, HeyGen, Runway. **Não automatizei esses sites** (raspar página ou usar endpoints não oficiais viola os termos de uso e quebra a cada mudança). Para vídeo, use-os direto e importe o resultado na aba 🎞️ Montagem.
Os limites vêm das fontes da sua lista e mudam todo mês: confira no site.

## Segurança
- **Token obrigatório**: sem o secret `MCP_AUTH_TOKEN` o Worker responde 503 a tudo (ninguém gasta sua cota grátis); token comparado em tempo constante; origens de outros sites bloqueadas (403).
- Arquivos só no KV com chaves validadas (sem path traversal); URLs de mídia para hosts locais/privados bloqueadas (SSRF); upload só de áudio/imagem/.srt.
- O token também vai na URL das prévias (`?t=`) porque `<img>`/`<audio>` não enviam cabeçalho; há `Referrer-Policy: no-referrer`.

## Limites do plano gratuito (o que muda no uso)
- **Workers AI:** ~10 mil neurônios/dia (renova 00:00 UTC). Acabou → mensagem clara; use Gemini/Groq/llamafile.
- **Workers:** 100 mil requisições/dia; 10 ms de CPU por requisição (as chamadas de IA são I/O e não contam); 50 subrequests por chamada → `ia_vibe_code` limitado a até 5 IAs/2 rodadas e `media_produce_video` a 8 cenas.
- **KV:** 25 MB por arquivo, 1.000 gravações/dia, arquivos expiram em 7 dias.
- **Sem vídeo "texto → vídeo" por IA** (não existe API gratuita sem cartão) e sem FFmpeg no servidor.
- Transcrição: até ~2 min de áudio por chamada (o painel converte para WAV 16 kHz mono).

## Limitações conhecidas (leia)
- **Testado com IAs simuladas**, no runtime real do Cloudflare (wrangler/workerd) e num Chromium real para o painel. **Não testei contra o Cloudflare de verdade** (`wrangler deploy`), nem o Workers AI real, nem o Space rodando o modelo (não baixei o GGUF; só validei os flags do binário v0.10.1).
- **Nomes de modelo do Workers AI mudam** (catálogo em developers.cloudflare.com/workers-ai/models). Se um der erro, ajuste a variável `WAI_*_MODEL` e rode `npx wrangler deploy`. O binding `AI` também pode divergir dos formatos de saída que usei (testei a API REST simulada, não o binding).
- Gemini TTS/Imagen e Groq: nomes/endpoints seguem a documentação pública e podem mudar (variáveis acima).
- Vídeo gravado em tempo real (MediaRecorder): sai em **MP4** onde o navegador suporta (Chrome 126+/Safari) ou **WebM**; WebM não tem barra de duração em alguns players.
- Ao subir arquivos grandes de áudio/imagens geradas, o KV limita 24 MB.

## GitHub
`.\publicar-github.ps1` envia para `https://github.com/corretoresdabahiacom-create/IA.git` (o Git abre o navegador para o seu login). O workflow `.github/workflows/deploy.yml` publica no Cloudflare a cada push na `main` se você criar os secrets `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`.

## Testes (rodam localmente, sem rede)
```powershell
npm install
npm test         # Worker no workerd real + IAs simuladas: ferramentas, segurança, ZIP, KV, erros
npm run test:ui  # painel num Chromium real: botões, upload, colagem, edição, vídeo com áudio/legendas, kit, voz
npm run verify   # auditoria de cobertura (requisitos × ferramentas × variáveis × README × painel × deploy)
```
