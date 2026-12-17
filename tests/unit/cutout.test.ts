import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  CUTOUT_SIZE,
  cutoutAvailable,
  keptShare,
  maskToAlpha,
  plausibleCutout,
  removeBackground,
  toInputTensor,
} from "@/lib/images/cutout";

describe("détourage des photos de produits (v0.239)", () => {
  it("masque → transparence : normalisé, bords faibles transparents, certitudes opaques", () => {
    const a = maskToAlpha([0.1, 0.11, 0.5, 0.9, 0.95]);
    expect([...a]).toEqual([0, 0, Math.round(((0.4 / 0.85 - 0.08) / 0.84) * 255), 255, 255]);
    expect([...maskToAlpha([0.3, 0.3])]).toEqual([0, 0]); // masque plat : rien gardé
    expect(plausibleCutout(new Uint8ClampedArray([0, 0, 0, 0]))).toBe(false);
    expect(plausibleCutout(new Uint8ClampedArray([255, 255, 255, 255]))).toBe(false);
    expect(keptShare(new Uint8ClampedArray([255, 0, 0, 0]))).toBe(0.25);
  });

  it("entrée du modèle : 3 canaux séparés, normalisés", () => {
    const px = new Uint8ClampedArray(4 * 4).fill(255);
    const t = toInputTensor(px, 2);
    expect(t.length).toBe(12);
    expect(t[0]).toBeCloseTo((1 - 0.485) / 0.229, 5);
    expect(t[11]).toBeCloseTo((1 - 0.406) / 0.225, 5);
  });

  it("retire le fond d'une vraie photo : coins transparents, produit gardé, recadré", async () => {
    expect(cutoutAvailable()).toBe(true); // modèle téléchargé par scripts/fetch-cutout-model.mjs (CI : étape dédiée)
    // Photo de test dessinée ici : un fruit rond sur une table rayée.
    const W = 480,
      H = 360,
      c = createCanvas(W, H),
      x = c.getContext("2d");
    x.fillStyle = "#8a6a4a";
    x.fillRect(0, 0, W, H);
    x.strokeStyle = "#6b4f35";
    x.lineWidth = 10;
    for (let i = -H; i < W; i += 40) {
      x.beginPath();
      x.moveTo(i, 0);
      x.lineTo(i + H, H);
      x.stroke();
    }
    const g = x.createRadialGradient(220, 160, 20, 240, 180, 110);
    g.addColorStop(0, "#ffb347");
    g.addColorStop(1, "#e2561a");
    x.fillStyle = g;
    x.beginPath();
    x.arc(240, 180, 110, 0, Math.PI * 2);
    x.fill();
    const out = await removeBackground(new Uint8Array(await c.encode("jpeg")));
    expect(out).not.toBeNull();
    const img = await loadImage(Buffer.from(out!));
    expect(img.width).toBeLessThan(W); // recadré sur le fruit
    const o = createCanvas(img.width, img.height),
      ox = o.getContext("2d");
    ox.drawImage(img, 0, 0);
    const d = ox.getImageData(0, 0, img.width, img.height).data;
    expect(d[3]).toBe(0); // coin transparent
    const mid = (Math.floor(img.height / 2) * img.width + Math.floor(img.width / 2)) * 4;
    expect(d[mid + 3]).toBeGreaterThan(200); // centre du fruit opaque
    expect(CUTOUT_SIZE).toBe(320);
  }, 30_000);
});
