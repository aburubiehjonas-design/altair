/** Tour 20 : images reçues incomplètes ou transparentes. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour-20", userId: "user-tour-20" };
const run = (name: string, bytes: Uint8Array) =>
  runPdfTool(owner, "images-vers-pdf", [{ name, bytes }], { page: "image" });
/** Deux bandes à moitié transparentes : rouge en haut, bleue en bas. */
async function bands() {
  const c = createCanvas(300, 200);
  const g = c.getContext("2d");
  for (let y = 0; y < 200; y++) {
    g.fillStyle = y < 100 ? "rgba(255, 0, 0, 0.5)" : "rgba(0, 0, 255, 0.5)";
    g.fillRect(0, y, 300, 1);
    g.fillStyle = `rgba(${(y * 37) % 256}, ${(y * 91) % 256}, ${(y * 53) % 256}, 0.4)`;
    g.fillRect((y * 13) % 40, y, 3, 1);
  }
  return new Uint8Array(await c.encode("png"));
}
/** Couleur du PDF produit, à droite, à la hauteur `y` (0 à 1). */
async function color(r: Awaited<ReturnType<typeof run>>, y: number) {
  const pdf = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const shot = await runPdfTool(owner, "pdf-vers-image", [{ name: "a.pdf", bytes: pdf }], { format: "png" });
  const img = await loadImage(Buffer.from((await readResult(owner, shot.token!, 0))!.data));
  const g = createCanvas(img.width, img.height).getContext("2d");
  g.drawImage(img, 0, 0);
  return [...g.getImageData(Math.floor(img.width * 0.8), Math.floor(img.height * y), 1, 1).data.slice(0, 3)];
}
const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]!) <= 4);

it("un PNG transparent garde sa transparence", async () => {
  const r = await run("logo.png", await bands());
  expect(r.verdict).toBe("ok");
  expect(near(await color(r, 0.25), [255, 128, 128])).toBe(true);
  expect(near(await color(r, 0.75), [128, 128, 255])).toBe(true);
});

it("un PNG coupé pendant l'envoi est signalé, sans bloquer le serveur", async () => {
  const whole = await bands();
  const r = await run("photo.png", whole.subarray(0, Math.floor(whole.length * 0.6)));
  expect(r.verdict).toBe("attention");
  expect(r.files[0]!.checks.map((c) => c.detail).join(" ")).toContain("Envoyez-la à nouveau");
  expect(near(await color(r, 0.1), [255, 128, 128])).toBe(true);
});
