/** Administratif › Documents : les mots du métier trouvent la bonne pièce (C05-159). */
import { describe, expect, it } from "vitest";
import { searchDocuments } from "@/app/(app)/administratif/documents/page-donnees";
import { lignesTrouvees, type Row } from "@/app/(app)/administratif/annuaire/annuaire-lignes";
import { PIECES } from "@/lib/administratif/catalogue";
import { CONTACT_TRADES } from "@/lib/administratif/directory";
import { positionKey, templateFor } from "@/lib/administratif/job-sheets";
import { motsDe, motsMetier } from "@/lib/administratif/mots-cherches";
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

describe("annuaire : le jour de la panne (C05-161)", () => {
  const rows = CONTACT_TRADES.map((t) => ({
    id: t.code,
    name: "Société Exemple",
    trade: t.code,
    what: t.label,
    phone: null,
    email: null,
    note: null,
    group: t.group,
    contact: null,
    linked: null,
  })) satisfies Row[];
  it.each([
    ["fuite d'eau", "plomberie"],
    ["frigo", "froid"],
    ["clim", "froid"],
    ["wifi", "informatique"],
    ["serrure", "serrurerie"],
    ["TPE", "caisse"],
    ["cafards", "nuisibles"],
    ["lave-vaisselle", "materiel"],
    ["poubelles", "dechets"],
    ["médecin du travail", "sante_travail"],
    ["propriétaire", "bailleur"],
  ])("« %s » trouve %s", (q, trade) => expect(lignesTrouvees(rows, q, "tous").map((r) => r.id)).toContain(trade));
  it("un fournisseur n'est pas trouvé par les mots d'un métier", () => {
    const supplier: Row = { ...rows[0]!, trade: "froid", what: "Fournisseur", group: "fournisseurs" };
    expect(lignesTrouvees([supplier], "frigo", "tous")).toEqual([]);
    expect(CONTACT_TRADES.filter((t) => !motsMetier(t.code)).map((t) => t.code)).toEqual(["autre"]);
  });
});

describe("intitulés de contrat et fiche de poste (C05-160)", () => {
  it.each([
    ["Serveur(se)", "Serveur"],
    ["SERVEUR H/F", "Serveur"],
    ["Serveur / Serveuse", "Serveur"],
    ["Serveur (F/H)", "Serveur"],
    ["Chef(fe) de rang", "Chef de rang"],
    ["Commis cuisine", "Commis de cuisine"],
    ["Cuisinier(ère)", "Chef de partie"],
    ["Employé·e polyvalent·e", "Commis de cuisine"],
    ["Plongeur(euse)", "Plongeur"],
  ])("« %s » a sa fiche", (position, title) => expect(templateFor(position)?.title).toBe(title));
  it("deux postes différents gardent deux clés", () => {
    expect(positionKey("Chef de cuisine")).not.toBe(positionKey("Chef de partie"));
    expect(positionKey("Commis de salle")).not.toBe(positionKey("Commis de cuisine"));
    expect(positionKey("H/F")).not.toBe("");
    expect(positionKey("Chef pâtissière")).toBe(positionKey("Chef pâtissier"));
  });
});
