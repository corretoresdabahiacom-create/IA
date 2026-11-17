/**
 * Catálogo das IAs grátis da sua lista (limites mudam todo mês: confira no site).
 * api.status:
 *  - "integrada"     → este projeto usa a API OFICIAL dessa IA (camada grátis, sem cartão)
 *  - "equivalente"   → o site não tem API pública gratuita, mas o MESMO modelo/família roda aqui por outro caminho oficial
 *  - "opcional-paga" → API oficial só paga; o provedor já está pronto, entra se você configurar uma chave
 *  - "sem-api"       → só o site (sem API pública gratuita; automatizar o site violaria os termos de uso)
 */
export type ApiStatus = "integrada" | "equivalente" | "opcional-paga" | "sem-api";
export type Category = "chat" | "imagem" | "video";
export interface CatalogEntry {
  name: string; url: string; categories: Category[]; login: "sem" | "gratis" | "conta"; note: string;
  api: { status: ApiStatus; provider?: string; detail: string };
}

const SEM_API = { status: "sem-api" as const, detail: "Só pelo site (sem API pública gratuita)." };

export const CATALOG: CatalogEntry[] = [
  { name: "Gemini", url: "https://gemini.google.com", categories: ["chat", "imagem"], login: "sem", note: "Responde sem login; com conta grátis tem contexto de 1 milhão de tokens e imagens (Nano Banana). Gerar vídeo no app exige plano pago.", api: { status: "integrada", provider: "gemini", detail: "API do Google AI Studio (camada grátis, sem cartão): chat, visão e voz em português." } },
  { name: "Mistral Le Chat", url: "https://chat.mistral.ai", categories: ["chat"], login: "gratis", note: "Cerca de 25 mensagens por dia.", api: { status: "integrada", provider: "mistral", detail: "API La Plateforme (plano grátis \"Experiment\"): defina MISTRAL_API_KEY." } },
  { name: "HuggingChat", url: "https://huggingface.co/chat", categories: ["chat"], login: "sem", note: "Mais de 115 modelos abertos, sem conta.", api: { status: "equivalente", provider: "huggingface", detail: "Os mesmos modelos abertos pela API do Hugging Face (créditos grátis limitados): defina HF_TOKEN." } },
  { name: "Meta AI", url: "https://www.meta.ai", categories: ["chat", "imagem", "video"], login: "gratis", note: "Sem limites declarados e sem plano pago; funciona no WhatsApp e Instagram. Texto/imagem para vídeo de graça.", api: { status: "equivalente", provider: "llama", detail: "Sem API pública; o Llama (open source) roda grátis no Workers AI." } },
  { name: "DeepSeek", url: "https://chat.deepseek.com", categories: ["chat"], login: "gratis", note: "Sem limite declarado e forte em programação; os dados passam por servidores na China.", api: { status: "equivalente", provider: "deepseek", detail: "A API oficial é paga; o DeepSeek-R1 (destilado) roda grátis no Workers AI." } },
  { name: "Claude", url: "https://claude.ai", categories: ["chat"], login: "gratis", note: "Cerca de 15 a 40 mensagens a cada 5 horas.", api: { status: "opcional-paga", provider: "claude", detail: "API sem camada gratuita: defina ANTHROPIC_API_KEY se tiver." } },
  { name: "ChatGPT", url: "https://chatgpt.com", categories: ["chat", "imagem"], login: "sem", note: "Modo convidado: não salva conversas e só uma por vez.", api: { status: "opcional-paga", provider: "chatgpt", detail: "API sem camada gratuita: defina OPENAI_API_KEY se tiver." } },
  { name: "Grok", url: "https://grok.com", categories: ["chat"], login: "conta", note: "Exige conta no X com 7+ dias e telefone verificado; 10 a 25 mensagens a cada 2 horas.", api: { status: "opcional-paga", provider: "grok", detail: "API sem camada gratuita: defina XAI_API_KEY se tiver." } },
  { name: "Perplexity", url: "https://www.perplexity.ai", categories: ["chat"], login: "sem", note: "Ótimo para pesquisa com fontes; Pesquisa Pro, envio de arquivos e histórico exigem login.", api: { ...SEM_API, detail: "A API (Sonar) é paga; só pelo site." } },
  { name: "Duck.ai", url: "https://duck.ai", categories: ["chat", "imagem"], login: "sem", note: "Chat anônimo com GPT-4o mini, Claude Haiku, Llama e Mistral Small, com limite diário; gera imagens sem conta.", api: SEM_API },
  { name: "Copilot", url: "https://copilot.microsoft.com", categories: ["chat"], login: "sem", note: "A Microsoft diz que dá para usar sem login, mas num teste de outubro pediu login antes de responder.", api: SEM_API },
  { name: "Perchance", url: "https://perchance.org/ai-text-to-image-generator", categories: ["imagem"], login: "sem", note: "Ilimitado e sem marca d'água.", api: SEM_API },
  { name: "Raphael AI", url: "https://raphael.app", categories: ["imagem"], login: "sem", note: "Melhor para fotorrealismo, com o modelo FLUX.", api: { status: "equivalente", provider: "workers_ai", detail: "Sem API; o FLUX.1 schnell roda grátis no Workers AI (e no Hugging Face com HF_TOKEN) — aba Imagem IA." } },
  { name: "Craiyon", url: "https://www.craiyon.com", categories: ["imagem"], login: "sem", note: "Funcionou sem conta, e-mail ou cartão no teste.", api: SEM_API },
  { name: "Microsoft Designer", url: "https://designer.microsoft.com", categories: ["imagem"], login: "gratis", note: "Entre os melhores grátis com cadastro.", api: SEM_API },
  { name: "Ideogram", url: "https://ideogram.ai", categories: ["imagem"], login: "gratis", note: "Créditos semanais; o melhor para texto dentro da imagem.", api: SEM_API },
  { name: "Adobe Firefly", url: "https://firefly.adobe.com", categories: ["imagem"], login: "gratis", note: "Entre os mais citados entre os melhores grátis.", api: SEM_API },
  { name: "Leonardo", url: "https://leonardo.ai", categories: ["imagem"], login: "gratis", note: "Cerca de 150 imagens por dia, sem marca d'água.", api: SEM_API },
  { name: "Upsampler", url: "https://upsampler.com", categories: ["video"], login: "sem", note: "Sem cadastro e sem marca d'água, com os modelos LTX e Wan.", api: SEM_API },
  { name: "Vidnoz", url: "https://www.vidnoz.com", categories: ["video"], login: "sem", note: "Uma geração grátis por dia, sem login.", api: SEM_API },
  { name: "Google Flow", url: "https://labs.google/fx/tools/flow", categories: ["video"], login: "gratis", note: "50 créditos por dia (~4 clipes de 8 s em 720p). Pode ficar indisponível para quem não assina das 11h às 14h em Brasília.", api: SEM_API },
  { name: "Kling", url: "https://klingai.com", categories: ["video"], login: "gratis", note: "Movimento realista e créditos grátis renovados todo dia.", api: SEM_API },
  { name: "PixVerse", url: "https://pixverse.ai", categories: ["video"], login: "gratis", note: "60 créditos iniciais + 30 por dia, até 540p e com marca d'água.", api: SEM_API },
  { name: "HeyGen", url: "https://www.heygen.com", categories: ["video"], login: "gratis", note: "Avatares falando: 3 vídeos por mês, até 1 minuto, com marca d'água.", api: SEM_API },
  { name: "Runway", url: "https://runwayml.com", categories: ["video"], login: "gratis", note: "125 créditos uma única vez, sem renovação.", api: SEM_API }
];

export const CATALOG_NOTE = "Lista baseada nas fontes que você enviou (Fast.io, Tech Insider, Dreamina etc.). As versões grátis mudam todo mês e várias listas são escritas pelas próprias empresas: confira os limites no site. Nenhuma ferramenta oferece 1080p de graça em 2026.";
