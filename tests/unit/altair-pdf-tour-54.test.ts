import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { referenceTarget, withoutDeadReferences } from "@/lib/pdf-engine/dead-references";
import { wordRetention } from "@/lib/pdf-engine/retention";

// Chantier 20, tour 54 : 860 documents Office publics passés en PDF avec la version de LibreOffice du serveur.
const mark = (kind: string) => `<w:r><w:fldChar w:fldCharType="${kind}"/></w:r>`;
const order = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
const field = (orders: string, result: string) =>
  `${mark("begin")}${orders}${mark("separate")}<w:r><w:t>${result}</w:t></w:r>${mark("end")}`;
const word = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [`word/${name}.xml`, strToU8(xml)])));
const read = (bytes: Uint8Array, name = "document") => strFromU8(unzipSync(bytes)[`word/${name}.xml`]!);

describe("renvois Word dont la cible a été supprimée", () => {
  it("le renvoi sans cible garde son dernier texte, celui qui en a une reste vivant", async () => {
    const good = field(order(" REF _Ref9 \\h "), "article 9");
    const out = await withoutDeadReferences(
      word({
        document: `<w:bookmarkStart w:id="1" w:name="_Ref9"/>${good}${field(order(" RE") + order("F _Ref3 \\h "), "article 3")}<w:fldSimple w:instr=" PAGEREF Perdu "><w:r><w:t>12</w:t></w:r></w:fldSimple>`,
        header1: field(order(" NOTEREF Parti "), "4"),
      }),
    );
    const xml = read(out!);
    expect(xml).toContain(good);
    expect(xml).toContain("article 3");
    expect(xml).not.toContain("_Ref3");
    expect(xml).toContain('<w:fldSimple w:instr=""><w:r><w:t>12');
    expect(read(out!, "header1")).not.toContain("Parti");
  });

  it("un renvoi placé dans un sommaire est figé seul, le sommaire reste un champ", async () => {
    const xml = read(
      (await withoutDeadReferences(
        word({ document: field(order(' TOC \\o "1-3" '), field(order(" PAGEREF _Toc7 \\h "), "7")) }),
      ))!,
    );
    expect(xml).toContain('TOC \\o "1-3"');
    expect(xml).not.toContain("_Toc7");
  });

  it("rien à figer, ou document illisible : il part tel quel", async () => {
    expect(await withoutDeadReferences(word({ document: field(order(" DATE "), "3 mai") }))).toBeNull();
    expect(await withoutDeadReferences(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(referenceTarget(' REF "Mon_Repere" \\h ')).toBe("mon_repere");
    expect(referenceTarget(" REFERENCE x ")).toBeNull();
  });

  it("un document aux champs anormalement imbriqués part tel quel, sans attendre", async () => {
    const dead = field(order(" REF Perdu "), "article 3");
    expect(await withoutDeadReferences(word({ document: mark("begin").repeat(150) + dead }))).not.toBeNull();
    const start = performance.now();
    expect(await withoutDeadReferences(word({ document: dead + mark("begin").repeat(300) }))).toBeNull();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("un ordre écrit en de très nombreux morceaux est lu sur son début seulement", async () => {
    const out = await withoutDeadReferences(
      word({ document: field(order(" REF Perdu ") + order("x".repeat(100)).repeat(500), "article 3") }),
    );
    expect(read(out!)).toContain("article 3");
    expect(read(out!)).not.toContain("Perdu");
  });
});

it("contrôle du texte : un numéro collé à son titre n'est pas un mot perdu, un chiffre différent si", async () => {
  expect(await wordRetention("1.1 Entrées\n1.2 Plats", "1.1Entrées\n1.2Plats")).toBe(1);
  expect(await wordRetention("1.1 Entrées", "1.7Entrées")).toBeLessThan(1);
});
