/**
 * Retouche photo naturelle (v0.405), par règles simples, sans IA ni service payant : ce qu'un photographe ferait en
 * trente secondes, sans « effet filtre ».
 * 1. Niveaux : les 0,5 % les plus sombres et les plus clairs servent de noir et de blanc (étirement plafonné à × 1,6).
 * 2. Balance des blancs « monde gris » : une dominante (jaune de cuisine, bleu de néon) est corrigée de 10 % au plus.
 * 3. Photo sombre : les tons moyens sont éclaircis doucement (gamma 1,15 au plus).
 * 4. Vibrance : les couleurs ternes sont ravivées un peu, les couleurs déjà vives presque pas (peau et plats restent justes).
 * 5. Netteté légère (masque flou 3 × 3).
 * Fonction pure sur un tableau RGBA (navigateur ou tests) ; l'original n'est jamais modifié.
 */

export type RetoucheReport = { black: number; white: number; gains: [number, number, number]; gamma: number };

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Analyse de la photo : points noir et blanc, gains de balance des blancs, gamma des tons moyens. */
export function analyse(data: Uint8ClampedArray | Uint8Array, step = 1): RetoucheReport {
  const hist = new Uint32Array(256);
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let i = 0; i < data.length; i += 4 * step) {
    const R = data[i]!,
      G = data[i + 1]!,
      B = data[i + 2]!;
    hist[Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)]!++;
    r += R;
    g += G;
    b += B;
    n++;
  }
  if (!n) return { black: 0, white: 255, gains: [1, 1, 1], gamma: 1 };
  const clip = n * 0.005;
  let black = 0,
    acc = 0;
  while (black < 255 && acc + hist[black]! <= clip) acc += hist[black++]!;
  let white = 255;
  acc = 0;
  while (white > 0 && acc + hist[white]! <= clip) acc += hist[white--]!;
  // Étirement plafonné à × 1,6 (une photo de nuit reste une photo de nuit) : au-delà, les points noir et blanc
  // ne font qu'une partie du chemin.
  const minRange = Math.round(255 / 1.6);
  if (white - black < minRange) {
    const t = (255 - minRange) / (255 - Math.max(0, white - black));
    black = Math.round(black * t);
    white = 255 - Math.round((255 - white) * t);
  }
  const avg = (r + g + b) / (3 * n);
  const gain = (c: number) => (c > 0 ? Math.min(1.1, Math.max(0.9, avg / (c / n))) : 1);
  const gains: [number, number, number] = [gain(r), gain(g), gain(b)];
  // Moyenne après niveaux : sous 0,42 on relève les tons moyens.
  const mean = (avg - black) / (white - black);
  const gamma = mean > 0 && mean < 0.42 ? Math.min(1.15, Math.log(mean) / Math.log(0.42)) : 1;
  return { black, white, gains, gamma: Math.max(1, gamma) };
}

/** Photo retouchée (nouveau tableau). `strength` 0 à 1 : 1 = réglage normal, 0 = photo inchangée. */
export function retouche(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  strength = 1,
): { data: Uint8ClampedArray; report: RetoucheReport } {
  const s = Math.max(0, Math.min(1, strength));
  const report = analyse(data, data.length > 4 * 2_000_000 ? 4 : 1);
  const { black, white, gains, gamma } = report;
  // Table par canal : balance, niveaux, gamma, puis mélange avec l'original selon la force.
  const lut = [0, 1, 2].map((c) => {
    const t = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      let x = (clamp255(v * gains[c]!) - black) / (white - black);
      x = x <= 0 ? 0 : x >= 1 ? 1 : x ** (1 / gamma);
      t[v] = Math.round(v + (x * 255 - v) * s);
    }
    return t;
  });
  const out = new Uint8ClampedArray(data.length);
  const vib = 0.18 * s;
  for (let i = 0; i < data.length; i += 4) {
    let R = lut[0]![data[i]!]!,
      G = lut[1]![data[i + 1]!]!,
      B = lut[2]![data[i + 2]!]!;
    const max = Math.max(R, G, B),
      min = Math.min(R, G, B);
    const sat = max ? (max - min) / max : 0;
    const k = vib * (1 - sat) * (1 - sat);
    if (k > 0.001) {
      const avg = (R + G + B) / 3;
      R = clamp255(R + (R - avg) * k);
      G = clamp255(G + (G - avg) * k);
      B = clamp255(B + (B - avg) * k);
    }
    out[i] = R;
    out[i + 1] = G;
    out[i + 2] = B;
    out[i + 3] = data[i + 3]!;
  }
  if (s > 0 && width >= 3 && height >= 3) sharpen(out, width, height, 0.35 * s);
  return { data: out, report };
}

/** Masque flou 3 × 3 (sur place) : renforce un peu les contours sans halo visible. */
function sharpen(px: Uint8ClampedArray, w: number, h: number, amount: number) {
  const src = px.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const j = i + c;
        const blur = (src[j - 4]! + src[j + 4]! + src[j - 4 * w]! + src[j + 4 * w]! + src[j]! * 4) / 8;
        px[j] = clamp255(src[j]! + (src[j]! - blur) * amount * 2);
      }
    }
  }
}
