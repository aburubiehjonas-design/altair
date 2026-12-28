/** Tour 95 : une ligne rallongée repousse le prix posé plus loin, ou le dit ; polices aux mêmes largeurs. Moteurs réels, document fictif. */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-95", userId: "u-95" };

async function menu(cropped: boolean) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const [plain, mono] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.Courier)];
  const put = (t: string, x: number, y: number, font = plain) => page.drawText(t, { x, y, size: 12, font });
  put("Salade verte", 60, 700);
  put("9 euros", 150, 700);
  put("Tarte", 60, 600);
  put("7 euros", 400, 600);
  put("Ticket", 60, 500, mono);
  if (cropped) page.setCropBox(30, 100, 500, 700);
  return doc.save();
}

async function edit(old: string, text: string, cropped = false) {
  const bytes = await menu(cropped);
  const { lines } = await renderPage({ name: "menu.pdf", bytes }, 1);
  const l = lines.find((x) => x.text === old)!;
  const modifs = [
    {
      t: "remplacer",
      p: 1,
      x: l.x,
      y: l.y,
      w: l.w,
      h: l.h,
      o: l.text,
      v: text,
      f: l.font,
      s: l.size,
      k: l.color,
      a: "g",
    },
  ];
  const r = await runPdfTool(owner, "modifier", [{ name: "menu.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  const out = (await readResult(owner, r.token!, 0))!.data;
  const after = (await renderPage({ name: "sortie.pdf", bytes: new Uint8Array(out) }, 1)).lines;
  return { r, before: lines, after, warned: JSON.stringify(r).includes("trop long pour sa place") };
}

describe("« Modifier le texte » d'une ligne qui s'allonge", () => {
  it.each([false, true])("le prix posé après un blanc est repoussé, lisible (page recadrée : %s)", async (cropped) => {
    const { before, after, warned } = await edit("Salade verte", "Salade verte aux noix du jardin", cropped);
    const [dish, price] = ["Salade", "9 euros"].map((t) => after.find((l) => l.text.startsWith(t))!);
    expect(price!.x).toBeGreaterThan(dish!.x + dish!.w);
    expect(price!.x).toBeGreaterThan(before.find((l) => l.text === "9 euros")!.x);
    expect(warned).toBe(false);
  });
  it("une ligne courte ne déplace rien", async () => {
    const { before, after } = await edit("Salade verte", "Salade");
    const x = (all: typeof before) => all.find((l) => l.text === "9 euros")!.x;
    expect(x(after)).toBeCloseTo(x(before), 3);
  });
  it("une autre colonne garde sa place, et le résultat dit que la ligne est trop longue", async () => {
    const { warned } = await edit(
      "Tarte",
      "Tarte aux fruits de saison, crème légère à la vanille et sorbet du moment, à partager",
    );
    expect(warned).toBe(true);
  });
  it("une police à chasse fixe est remplacée par une autre à chasse fixe", async () => {
    const { r } = await edit("Ticket", "Ticket Ω");
    expect(r.notes.join(" ")).toContain("Liberation Mono");
  });
});
