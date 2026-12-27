import { readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { beforeAll, describe, expect, it } from "vitest";
import { LARGEUR_MINIATURE, photoOuMiniature } from "@/lib/files/miniature";
import { loadImageSafe } from "@/lib/images/safe-image";
import { lirePage } from "../lire-page";

const lire = (f: string) => readFileSync(`src/${f}`, "utf8");
const entiere = new Request("https://exemple.test/photo");
const petite = new Request("https://exemple.test/photo?taille=miniature");
let photo: Uint8Array;

beforeAll(async () => {
  const c = createCanvas(1200, 900);
  const x = c.getContext("2d");
  for (let i = 0; i < 400; i++) {
    x.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
    x.fillRect((i * 97) % 1200, (i * 61) % 900, 90, 70);
  }
  photo = await c.encode("jpeg", 80);
});

describe("tour 66 : les listes HACCP chargent des miniatures, pas les photos entières", () => {
  it("miniature de 320 px, bien plus légère ; la photo entière reste intacte au clic", async () => {
    const m = await photoOuMiniature(petite, "a", photo, "image/jpeg");
    expect(m.mime).toBe("image/webp");
    expect((await loadImageSafe(m.data)).width).toBe(LARGEUR_MINIATURE);
    expect(m.data.length).toBeLessThan(photo.length / 3);
    expect(await photoOuMiniature(entiere, "a", photo, "image/jpeg")).toEqual({ data: photo, mime: "image/jpeg" });
  });
  it("PDF ou image illisible : le fichier tel quel", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 contrat");
    expect(await photoOuMiniature(petite, "b", pdf, "application/pdf")).toEqual({ data: pdf, mime: "application/pdf" });
    expect(await photoOuMiniature(petite, "c", pdf, "image/jpeg")).toEqual({ data: pdf, mime: "image/jpeg" });
  });
  it.each([
    ["app/(app)/haccp/laboratoire/document/[id]/route.ts", "readLabDocument("],
    ["app/(app)/haccp/nuisibles/document/[id]/route.ts", "readPestDocument("],
    ["app/(app)/haccp/checklists/resultats/[id]/photo/[index]/route.ts", "readChecklistPhoto("],
    ["app/(app)/haccp/qualite/photo/route.ts", "readDishPhoto("],
  ])("%s : droits vérifiés avant la miniature", (f, lecture) => {
    const s = lire(f);
    expect(s.indexOf(`await ${lecture}`)).toBeGreaterThan(0);
    expect(s.indexOf("await photoOuMiniature(")).toBeGreaterThan(s.indexOf(`await ${lecture}`));
  });
  it.each([
    "components/haccp/doc-strip.tsx",
    "app/(app)/haccp/checklists/resultats/[id]/page.tsx",
    "app/(app)/haccp/qualite/page.tsx",
  ])("%s demande la miniature", (f) => expect(lirePage(`src/${f}`)).toMatch(/src=\{`[^`]*taille=miniature`\}/));
});
