/**
 * Vidéos des reels (v0.637, audit Marketing lot 4) : lecture minimale des fichiers MP4 / MOV, sans outil externe.
 * - `inspectMp4` : boîtes de premier niveau, durée (mvhd), place de l'index « moov » par rapport aux données « mdat ».
 * - `fastStart` : met l'index « moov » devant les données (exigé par Instagram : « moov atom at the front of the file »),
 *   en décalant les positions des morceaux (stco / co64), comme l'outil qt-faststart.
 * Règles Instagram vérifiées le 19/12/2026 (référence IG User Media, reels) : MOV ou MP4, 3 s à 15 min, 300 Mo au plus,
 * H.264 ou HEVC, AAC ; le codec n'est pas contrôlé ici (Instagram refuse alors la vidéo et ALTAIR affiche son message).
 */

export interface Box {
  type: string;
  start: number;
  size: number;
  header: number;
}

export const VIDEO_MIN_SECONDS = 3;
export const VIDEO_MAX_SECONDS = 15 * 60;

function readBoxes(b: Uint8Array, from: number, to: number): Box[] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = v.getUint32(p);
    const type = String.fromCharCode(b[p + 4]!, b[p + 5]!, b[p + 6]!, b[p + 7]!);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) return null;
      const big = v.getBigUint64(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(big);
      header = 16;
    } else if (size === 0) size = to - p;
    if (size < header || p + size > to) return null;
    out.push({ type, start: p, size, header });
    p += size;
  }
  return p === to ? out : null;
}

export interface Mp4Info {
  ok: boolean;
  /** Message lisible quand `ok` est faux. */
  problem: string | null;
  seconds: number | null;
  moovFirst: boolean;
}

export function inspectMp4(b: Uint8Array): Mp4Info {
  const bad = (problem: string): Mp4Info => ({ ok: false, problem, seconds: null, moovFirst: false });
  const top = readBoxes(b, 0, b.byteLength);
  if (!top || top[0]?.type !== "ftyp") return bad("Ce fichier n'est pas une vidéo MP4 ou MOV lisible.");
  const moov = top.find((x) => x.type === "moov");
  const mdatIdx = top.findIndex((x) => x.type === "mdat");
  if (!moov || mdatIdx < 0) return bad("Vidéo incomplète (index ou images manquants) : exportez-la de nouveau.");
  const inner = readBoxes(b, moov.start + moov.header, moov.start + moov.size);
  const mvhd = inner?.find((x) => x.type === "mvhd");
  let seconds: number | null = null;
  if (mvhd) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const p = mvhd.start + mvhd.header;
    const version = b[p];
    // En-tête coupé (fichier abîmé) : « durée illisible », pas une erreur technique.
    if (mvhd.size - mvhd.header < (version === 1 ? 32 : 20)) return bad("Durée de la vidéo illisible.");
    const timescale = version === 1 ? v.getUint32(p + 20) : v.getUint32(p + 12);
    const duration = version === 1 ? Number(v.getBigUint64(p + 24)) : v.getUint32(p + 16);
    if (timescale > 0) seconds = duration / timescale;
  }
  if (seconds === null) return bad("Durée de la vidéo illisible.");
  if (seconds < VIDEO_MIN_SECONDS) return { ...bad("Vidéo trop courte : 3 secondes au moins."), seconds };
  if (seconds > VIDEO_MAX_SECONDS) return { ...bad("Vidéo trop longue : 15 minutes au plus."), seconds };
  return { ok: true, problem: null, seconds, moovFirst: top.indexOf(moov) < mdatIdx };
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex", "moof", "traf"]);

/** Décale de `delta` toutes les positions de morceaux (stco 32 bits, co64 64 bits) contenues dans `box`. */
function shiftOffsets(b: Uint8Array, box: Box, delta: number): boolean {
  const kids = readBoxes(b, box.start + box.header, box.start + box.size);
  if (!kids) return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (const k of kids) {
    if (CONTAINERS.has(k.type)) {
      if (!shiftOffsets(b, k, delta)) return false;
    } else if (k.type === "stco" || k.type === "co64") {
      const p = k.start + k.header + 4;
      const n = v.getUint32(p);
      const w = k.type === "stco" ? 4 : 8;
      if (p + 4 + n * w > k.start + k.size) return false;
      for (let i = 0; i < n; i++) {
        const at = p + 4 + i * w;
        if (w === 4) {
          const nv = v.getUint32(at) + delta;
          if (nv > 0xffffffff) return false;
          v.setUint32(at, nv);
        } else v.setBigUint64(at, v.getBigUint64(at) + BigInt(delta));
      }
    }
  }
  return true;
}

/**
 * Index devant : renvoie le fichier tel quel s'il l'est déjà, une copie réordonnée (ftyp, moov, puis le reste) sinon,
 * ou null si le fichier ne peut pas être réordonné sans risque (positions 32 bits qui débordent, boîtes illisibles).
 */
export function fastStart(b: Uint8Array): Uint8Array | null {
  const top = readBoxes(b, 0, b.byteLength);
  if (!top || top[0]?.type !== "ftyp") return null;
  const moovIdx = top.findIndex((x) => x.type === "moov");
  const mdatIdx = top.findIndex((x) => x.type === "mdat");
  if (moovIdx < 0 || mdatIdx < 0) return null;
  if (moovIdx < mdatIdx) return b;
  const moov = top[moovIdx]!;
  const copy = b.slice(moov.start, moov.start + moov.size);
  const moovBox: Box = { ...moov, start: 0 };
  // Tout ce qui était entre ftyp et moov avance de la taille de moov.
  if (!shiftOffsets(copy, moovBox, moov.size)) return null;
  const out = new Uint8Array(b.byteLength);
  const ftyp = top[0]!;
  let p = 0;
  out.set(b.subarray(ftyp.start, ftyp.start + ftyp.size), p);
  p += ftyp.size;
  out.set(copy, p);
  p += copy.byteLength;
  for (const x of top.slice(1)) {
    if (x === moov) continue;
    out.set(b.subarray(x.start, x.start + x.size), p);
    p += x.size;
  }
  return out;
}
