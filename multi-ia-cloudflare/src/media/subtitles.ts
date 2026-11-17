export interface Cue { start: number; end: number; text: string }
const pad = (n: number, l = 2) => String(n).padStart(l, "0");
function ts(s: number, sep: "," | "."): string {
  const ms = Math.round(s * 1000);
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor((ms % 3_600_000) / 60_000))}:${pad(Math.floor((ms % 60_000) / 1000))}${sep}${pad(ms % 1000, 3)}`;
}
export function wrapCue(t: string, max = 34): string {
  const lines: string[] = []; let cur = "";
  for (const w of t.replace(/\s+/g, " ").trim().split(" ")) {
    if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.join("\n");
}
export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${ts(c.start, ",")} --> ${ts(c.end, ",")}\n${wrapCue(c.text)}\n`).join("\n");
export const toVtt = (cues: Cue[]) => "WEBVTT\n\n" + cues.map(c => `${ts(c.start, ".")} --> ${ts(c.end, ".")}\n${wrapCue(c.text)}\n`).join("\n");
