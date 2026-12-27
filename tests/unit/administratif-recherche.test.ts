/** Administratif › Documents : les mots du métier trouvent la bonne pièce (C05-159). */
import { describe, expect, it } from "vitest";
import { searchDocuments } from "@/app/(app)/administratif/documents/page-donnees";
import { PIECES } from "@/lib/administratif/catalogue";
import { motsDe } from "@/lib/administratif/mots-cherches";
import { plain } from "@/lib/administratif/read-document";
import { motsCherches } from "@/lib/format/sans-accent";
import type { PieceView } from "@/lib/services/administratif/administratif-board";

const all = PIECES.map((p) => ({ ...p, docs: [] })) as unknown as PieceView[];
const codes = (q: string) =>
  searchDocuments({ all, archives: [], words: motsCherches(plain(q)), inside: new Map(), extras: new Map() }).found.map(
    (x) => x.code,
  );

describe("recherche d'une pièce", () => {
  it.each([
    ["Fiches de paie", "paie"],
    ["salaires", "paie"],
    ["électricité", "elec"],
    ["dératisation", "nuis"],
    ["cafards", "nuis"],
    ["licence IV", "licence"],
    ["responsabilité civile", "assur"],
    ["loyer", "bail"],
    ["incendie", "ext"],
    ["HACCP", "pms"],
    ["risques professionnels", "duerp"],
    ["visite médicale", "med"],
    ["médecine du travail", "med"],
    ["titre de séjour", "titres"],
    ["vidéosurveillance", "cam"],
    ["CNIL", "cam"],
    ["impôts", "compta"],
    ["TVA", "compta"],
    ["musique", "sacem"],
    ["friture", "huile"],
    ["poubelles", "bio"],
    ["handicapés", "access"],
    ["affichage obligatoire", "affs"],
    ["PV assemblée", "statuts"],
    ["CDI", "contrats"],
    ["ticket Z", "z"],
  ])("« %s » trouve %s", (q, code) => expect(codes(q)).toContain(code));

  it("le nom de la pièce suffit toujours, et un mot inconnu ne trouve rien", () => {
    expect(codes("kbis")).toEqual(["kbis"]);
    expect(codes("trampoline")).toEqual([]);
  });
  it("chaque liste de mots vise une pièce du catalogue", () => {
    expect(PIECES.filter((p) => motsDe(p.code)).length).toBe(36);
  });
});
