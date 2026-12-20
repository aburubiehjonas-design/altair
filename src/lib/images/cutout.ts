/**
 * Détourage des photos de produits (v0.239, demande du porteur du 06/12/2026 : « toutes les photos sans fond »).
 * Calcul sur le serveur ALTAIR, sans service extérieur : modèle U²-Netp (Apache-2.0, 4,6 Mo, entrée 320 × 320) exécuté par
 * onnxruntime-node (MIT). Le modèle est téléchargé à la construction de l'image Docker (empreinte vérifiée), jamais au vol.
 * La photo reste celle de Wikimedia Commons, modifiée (fond retiré) : même auteur et même licence sur la page des crédits.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { loadImageSafe } from "@/lib/images/safe-image";

export const CUTOUT_SIZE = 320;
const MEAN = [0.485, 0.456, 0.406],
  STD = [0.229, 0.224, 0.225];

/** Emplacement du modèle : variable ALTAIR_CUTOUT_MODEL, sinon models/u2netp.onnx à la racine de l'application. */
export const cutoutModelPath = () =>
  process.env.ALTAIR_CUTOUT_MODEL || path.join(/* turbopackIgnore: true */ process.cwd(), "models", "u2netp.onnx");
export const cutoutAvailable = () => existsSync(cutoutModelPath());

/** Image RGBA (taille du modèle) → tenseur normalisé 3 × 320 × 320 (canaux séparés, valeurs ramenées au maximum de l'image). */
export function toInputTensor(rgba: Uint8ClampedArray, size = CUTOUT_SIZE): Float32Array {
  const n = size * size;
  let max = 1;
  for (let i = 0; i < n * 4; i++) if (i % 4 !== 3 && rgba[i]! > max) max = rgba[i]!;
  const f = new Float32Array(3 * n);
  for (let p = 0; p < n; p++) for (let c = 0; c < 3; c++) f[c * n + p] = (rgba[p * 4 + c]! / max - MEAN[c]!) / STD[c]!;
  return f;
}

/**
 * Masque du modèle → transparence (0 à 255), normalisé entre son minimum et son maximum ; les bords flous très faibles
 * deviennent transparents et les quasi-certitudes opaques (pas de halo gris autour du produit).
 */
export function maskToAlpha(mask: ArrayLike<number>): Uint8ClampedArray {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const out = new Uint8ClampedArray(mask.length);
  if (!(hi > lo)) return out;
  for (let i = 0; i < mask.length; i++) {
    const v = (mask[i]! - lo) / (hi - lo);
    out[i] = v < 0.08 ? 0 : v > 0.92 ? 255 : Math.round(((v - 0.08) / 0.84) * 255);
  }
  return out;
}

/** Part de l'image gardée (0 à 1) : un produit trouvé occupe entre 3 % et 97 % ; sinon le détourage est raté (photo originale gardée). */
export function keptShare(alpha: Uint8ClampedArray): number {
  let s = 0;
  for (let i = 0; i < alpha.length; i++) s += alpha[i]!;
  return alpha.length ? s / (alpha.length * 255) : 0;
}
export const plausibleCutout = (alpha: Uint8ClampedArray) => {
  const k = keptShare(alpha);
  return k >= 0.03 && k <= 0.97;
};

type Session = {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>;
};
let session: Promise<{ ort: typeof import("onnxruntime-node"); s: Session }> | null = null;
/** Le modèle est chargé une fois (premier détourage), puis gardé en mémoire. */
async function model() {
  session ??= (async () => {
    const ort = await import("onnxruntime-node");
    const s = await ort.InferenceSession.create(cutoutModelPath(), {
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      graphOptimizationLevel: "all",
    });
    return { ort, s: s as unknown as Session };
  })().catch((e) => {
    session = null;
    throw e;
  });
  return session;
}

/**
 * Retire le fond d'une photo (JPEG, PNG ou WebP) : PNG transparent recadré sur le produit, ou null si le modèle ne trouve
 * pas de produit net (photo gardée telle quelle). Lève une erreur si le modèle est absent.
 */
export async function removeBackground(bytes: Uint8Array): Promise<Uint8Array | null> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { ort, s } = await model();
  const img = await loadImageSafe(bytes);
  const size = CUTOUT_SIZE;
  const small = createCanvas(size, size),
    sx = small.getContext("2d");
  sx.drawImage(img, 0, 0, size, size);
  const input = new ort.Tensor(
    "float32",
    toInputTensor(sx.getImageData(0, 0, size, size).data as unknown as Uint8ClampedArray),
    [1, 3, size, size],
  );
  const out = await s.run({ [s.inputNames[0]!]: input });
  const alpha = maskToAlpha(out[s.outputNames[0]!]!.data as Float32Array);
  if (!plausibleCutout(alpha)) return null;
  // Masque agrandi à la taille de la photo et appliqué comme transparence.
  const m = createCanvas(size, size),
    mx = m.getContext("2d"),
    md = mx.createImageData(size, size);
  for (let i = 0; i < alpha.length; i++) {
    md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = 255;
    md.data[i * 4 + 3] = alpha[i]!;
  }
  mx.putImageData(md, 0, 0);
  const W = img.width,
    H = img.height;
  const full = createCanvas(W, H),
    fx = full.getContext("2d");
  fx.drawImage(img, 0, 0);
  fx.globalCompositeOperation = "destination-in";
  fx.drawImage(m, 0, 0, W, H);
  // Recadrage sur le produit (marge de 4 %), pour qu'il remplisse la vignette.
  const d = fx.getImageData(0, 0, W, H).data;
  let x0 = W,
    y0 = H,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (d[(y * W + x) * 4 + 3]! > 16) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(W, H) * 0.04);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad);
  y1 = Math.min(H - 1, y1 + pad);
  const cw = x1 - x0 + 1,
    ch = y1 - y0 + 1;
  const crop = createCanvas(cw, ch);
  crop.getContext("2d").drawImage(full, x0, y0, cw, ch, 0, 0, cw, ch);
  return new Uint8Array(await crop.encode("png"));
}
