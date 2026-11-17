export type Role = "system" | "user" | "assistant";

export interface ChatMessage {
  role: Role;
  content: string;
  /** Imagens para modelos com visão: data URL (data:image/png;base64,…) ou URL https. */
  images?: string[];
}

export interface ChatOptions {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Pede saída JSON (quando o provedor suporta). */
  json?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ChatResult {
  provider: string;
  model: string;
  text: string;
  reasoning?: string;
  inputTokens?: number;
  outputTokens?: number;
  ms: number;
}

export type ProviderKind = "cloud" | "local";

export interface Provider {
  id: string;
  label: string;
  kind: ProviderKind;
  /** Pontos fortes — usados para escolher papéis nos pipelines. */
  strengths: string[];
  vision: boolean;
  baseUrl: string;
  defaultModel: string;
  /** Tem chave/URL configurada? (não faz rede) */
  isConfigured(): boolean;
  chat(o: ChatOptions): Promise<ChatResult>;
  embed?(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  /** Para provedores locais: o servidor está respondendo? */
  ping?(): Promise<boolean>;
}
