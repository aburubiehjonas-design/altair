/** Tour 92 : des pages retirées, le fichier ne garde ni les repères, ni les champs, ni les titres. Documents fictifs. */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFObject, type PDFRef } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { forgotten } from "@/lib/pdf-engine/left-behind";
import { parMorceaux } from "@/lib/files/par-morceaux";

const N = PDFName.of;

/** Deux pages, chacune avec un titre lu à voix haute, une ligne de tableau dont une case est vide, et un champ rempli. */
async function document() {
  const doc = await PDFDocument.create();
  const c = doc.context;
  const root = c.nextRef();
  const [rows, nums]: [PDFRef[], (number | PDFRef[])[]] = [[], []];
  const form = doc.getForm();
  for (const [i, name] of ["garde", "retire"].entries()) {
    const page = doc.addPage();
    page.node.set(N("StructParents"), c.obj(i));
    const field = form.createTextField(name);
    field.setText(`Réponse ${name}`);
    field.addToPage(page);
    const cell = c.register(
      c.obj({ Type: "StructElem", S: "TD", Pg: page.ref, K: 0, ActualText: PDFString.of(`Texte ${name}`) }),
    );
    // Word met un paragraphe vide dans une case vide.
    const nothing = c.register(c.obj({ S: "P" }));
    const empty = c.register(c.obj({ S: "TD", K: [nothing], Alt: PDFString.of(`Vide ${name}`) }));
    rows.push(c.register(c.obj({ S: "TR", K: [cell, empty], ID: PDFString.of(name) })));
    nums.push(i, [cell]);
  }
  const table = c.register(c.obj({ S: "Table", P: root, K: rows, T: PDFString.of("Texte retire en titre") }));
  const names = rows.flatMap((r, i) => [PDFString.of(["garde", "retire"][i]!), r]);
  c.assign(root, c.obj({ Type: "StructTreeRoot", K: table, ParentTree: { Nums: nums }, IDTree: { Names: names } }));
  doc.catalog.set(N("StructTreeRoot"), root);
  // Ancien sommaire, que plus rien n'appelle.
  c.register(c.obj({ Title: PDFString.of("Chapitre retire") }));
  return doc;
}
/** Tous les textes écrits dans le fichier, objets oubliés compris. */
function saidIn(doc: PDFDocument): string {
  const out: string[] = [];
  const walk = (o: PDFObject) => {
    if (o instanceof PDFString || o instanceof PDFHexString) out.push(o.decodeText());
    else if (o instanceof PDFDict) o.entries().forEach(([, v]) => walk(v));
    else if ("asArray" in o) (o as unknown as { asArray(): PDFObject[] }).asArray().forEach(walk);
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) walk(o);
  return out.join(" | ");
}

describe("pages retirées", () => {
  it("n'en laisse aucun texte, et garde les repères et les champs des pages restantes", async () => {
    const doc = await document();
    expect(saidIn(doc)).toMatch(/Texte retire.*Réponse retire|Réponse retire.*Texte retire/s);
    doc.removePage(1);
    await parMorceaux(forgotten(doc, true));
    const said = saidIn(doc);
    expect(said).not.toContain("retire");
    expect(said).toContain("Texte garde");
    expect(said).toContain("Réponse garde");
    const again = await PDFDocument.load(await doc.save());
    expect(
      again
        .getForm()
        .getFields()
        .map((f) => f.getName()),
    ).toEqual(["garde"]);
    const tree = again.catalog.lookup(N("StructTreeRoot"), PDFDict);
    // La ligne gardée a toujours ses deux cases, celle qui est vide comprise.
    const row = again.context.lookup(tree.lookup(N("IDTree"), PDFDict).lookup(N("Names")));
    expect(String(row)).toMatch(/^\[ \(garde\) \d+ 0 R \]$/);
    const kept = [...again.context.enumerateIndirectObjects()].map(([, o]) => o).filter((o) => o instanceof PDFDict);
    expect(kept.filter((o) => o.get(N("S")) === N("TD"))).toHaveLength(2);
    expect(String(tree.lookup(N("ParentTree")))).toMatch(/\/Nums \[ 0 \[ \d+ 0 R \] \]/);
  });

  it("sans page retirée, garde tout ce que le document appelle encore", async () => {
    const doc = await document();
    await parMorceaux(forgotten(doc, false));
    const said = saidIn(doc);
    for (const t of ["Texte retire", "Réponse retire", "Texte garde", "Vide garde"]) expect(said).toContain(t);
    expect(said).not.toContain("Chapitre");
  });

  it("retire les repères en entier quand plus aucun ne tient à une page", async () => {
    const doc = await document();
    doc.removePage(1);
    doc.removePage(0);
    doc.addPage();
    await parMorceaux(forgotten(doc, true));
    expect(doc.catalog.has(N("StructTreeRoot"))).toBe(false);
    expect(saidIn(doc)).not.toMatch(/garde|retire/);
  });
});
