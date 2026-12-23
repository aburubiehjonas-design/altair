import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { makeThumbnail } from "@/lib/files/thumb";
import { loadImageSafe } from "@/lib/images/safe-image";

/**
 * Audit 360° du 23/12/2026 (C18-022) : avec @napi-rs/canvas 0.1.80 à 0.1.100, une photo coupée ou abîmée juste après son
 * en-tête arrêtait tout le serveur (SIGSEGV, impossible à rattraper en JavaScript) au lieu d'être refusée. Corrigé par la
 * 1.0.13. Si ce fichier de test s'arrête net (« Worker exited unexpectedly »), la faille est revenue : ne pas livrer.
 */
function sample(type: "image/png" | "image/jpeg" | "image/webp"): Buffer {
  const c = createCanvas(300, 200);
  const g = c.getContext("2d");
  for (let i = 0; i < 300; i += 5) {
    g.fillStyle = `rgb(${i % 255},${(i * 7) % 255},99)`;
    g.fillRect(i, 0, 5, 200);
  }
  return type === "image/png" ? c.toBuffer(type) : c.toBuffer(type, 80);
}

describe.each(["image/png", "image/jpeg", "image/webp"] as const)("%s coupé ou abîmé", (type) => {
  const whole = sample(type);

  it("est refusé ou lu, sans jamais arrêter le serveur", async () => {
    const cases: Uint8Array[] = [];
    for (let n = 24; n < Math.min(whole.length, 900); n += 7) cases.push(whole.subarray(0, n));
    for (let at = 24; at < Math.min(whole.length - 12, 600); at += 11) {
      const x = Buffer.from(whole);
      for (let k = 0; k < 12; k++) x[at + k]! ^= 0xa5;
      cases.push(x);
    }
    let refused = 0;
    for (const bytes of cases)
      await loadImageSafe(bytes).then(
        (img) => expect(img.width).toBeGreaterThan(0),
        () => refused++,
      );
    expect(refused).toBeGreaterThan(0);
  });

  it("n'a pas de vignette quand il est coupé, et en a une quand il est entier", async () => {
    expect(await makeThumbnail(whole.subarray(0, 40), type, 100)).toBeNull();
    expect(await makeThumbnail(whole, type, 100)).not.toBeNull();
  });
});
