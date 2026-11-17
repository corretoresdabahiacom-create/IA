
export interface CodeFile { path: string; content: string }

export const FILE_FORMAT_RULES = `OUTPUT FORMAT (strict). For every file write exactly:
<<<FILE: relative/path/file.ext>>>
(complete file content, no markdown fences)
<<<END>>>
Never abbreviate with "..." or "rest unchanged": every file must be COMPLETE and runnable.`;

export function safeRelPath(p: string): string | null {
  const n = p.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^`|`$/g, "");
  if (!n || n.startsWith("/") || /^[a-zA-Z]:/.test(n) || n.split("/").includes("..")) return null;
  if (n.length > 200 || /[<>:"|?*\u0000]/.test(n)) return null;
  return n;
}

function stripFences(s: string): string {
  const m = s.match(/^\s*```[\w+-]*\n([\s\S]*?)\n```\s*$/);
  return (m ? m[1] : s).replace(/^\n+/, "").replace(/\s+$/, "") + "\n";
}

/** Lê arquivos do formato <<<FILE: x>>> … <<<END>>>; se não houver, tenta blocos ``` com um caminho no cabeçalho. */
export function parseFiles(text: string): CodeFile[] {
  const files = new Map<string, string>();
  const re = /<<<FILE:\s*(.+?)\s*>>>\r?\n([\s\S]*?)\r?\n?<<<END>>>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const p = safeRelPath(m[1]);
    if (p) files.set(p, stripFences(m[2]));
  }
  if (files.size === 0) {
    const fenced = /(?:^|\n)(?:#{1,4}\s*|\*\*|File:\s*|Arquivo:\s*)?`?([\w./\\-]+\.[\w]{1,8})`?\*{0,2}\s*\n```[\w+-]*\n([\s\S]*?)\n```/g;
    for (let m = fenced.exec(text); m; m = fenced.exec(text)) {
      const p = safeRelPath(m[1]);
      if (p) files.set(p, m[2].replace(/\s+$/, "") + "\n");
    }
  }
  return [...files].map(([p, content]) => ({ path: p, content }));
}

export function mergeFiles(base: CodeFile[], updates: CodeFile[]): CodeFile[] {
  const map = new Map(base.map(f => [f.path, f.content]));
  for (const f of updates) map.set(f.path, f.content);
  return [...map].map(([p, content]) => ({ path: p, content }));
}

export function filesToPrompt(files: CodeFile[], maxChars: number): string {
  let used = 0;
  const parts: string[] = [];
  for (const f of files) {
    const block = `<<<FILE: ${f.path}>>>\n${f.content}\n<<<END>>>`;
    if (used + block.length > maxChars) { parts.push(`(… arquivo ${f.path} omitido por tamanho: ${f.content.length} caracteres)`); continue; }
    used += block.length;
    parts.push(block);
  }
  return parts.join("\n");
}

/** ZIP mínimo (sem compressão) para entregar o projeto gerado num único download. */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zipFiles(files: CodeFile[], root: string): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number) => [v & 255, (v >> 8) & 255], u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(`${root}/${f.path}`), data = enc.encode(f.content), crc = crc32(data);
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    chunks.push(local, name, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += local.length + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}
