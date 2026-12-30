import { describe, expect, it } from "vitest";
import {
  amendmentChanges,
  attestationDoc,
  certificateDoc,
  contractDoc,
  frDate,
  missingFor,
  monthlyPay,
  type ContractData,
  type Employer,
  type Person,
} from "@/lib/team/documents";
import { renderPdf } from "@/lib/documents/pdf";

// Données fictives.
const em: Employer = {
  companyName: "Exemple Restauration SAS",
  legalForm: "SAS",
  siren: "123456789",
  siret: "12345678900011",
  apeCode: "5610A",
  establishmentName: "Le Bistrot Exemple",
  address: "1 rue de l'Exemple, 75000 Paris",
  city: "Paris",
  representativeName: "Alex Dupont",
  representativeTitle: "Président",
  urssaf: "Île-de-France",
  pensionFund: "Caisse fictive",
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const p: Person = {
  gender: "F",
  firstName: "Lucie",
  lastName: "Martin",
  birthName: "Martin",
  birthDate: "1995-03-01",
  birthPlace: "Lyon",
  birthCountry: "France",
  nationality: "française",
  address: "2 avenue Fictive, 75000 Paris",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
};
const cdi: ContractData = {
  id: "c1",
  kind: "cdi",
  startDate: "2026-01-05",
  endDate: null,
  trialEndDate: "2026-03-04",
  position: "Commis de cuisine",
  level: "I",
  step: "2",
  category: "employe",
  weeklyHours: "39",
  hourlyRateGross: "12.5",
  monthlyGross: null,
  cddReason: null,
  replacedPerson: null,
  mealBenefit: "nature",
};
const text = (bs: { kind: string; text?: string; items?: string[] }[]) =>
  bs.map((b) => b.text ?? b.items?.join(" ") ?? "").join("\n");

describe("documents RH", () => {
  it("dates et salaire mensualisé en décimal", () => {
    expect(frDate("2026-01-01")).toBe("1er janvier 2026");
    const m = monthlyPay(cdi);
    expect(m.hours!.toString()).toBe("169");
    expect(m.gross!.toFixed(2)).toBe("2134.17");
  });

  it("contrat CDI : parties, classification HCR, durée, salaire, essai, repas", () => {
    const t = text(contractDoc(em, p, cdi));
    expect(contractDoc(em, p, cdi)[0]).toEqual({ kind: "title", text: "Contrat de travail à durée indéterminée" });
    expect(t).toContain("Madame Lucie Martin, née le 1er mars 1995 à Lyon (France)");
    expect(t).toContain("niveau I, échelon 2, statut employé");
    expect(t).toContain("39 heures, soit 169 heures par mois");
    expect(t).toMatch(/2\s134,17\s€ pour 169 heures mensuelles, majorations des heures/);
    expect(t).toContain("se terminant le 4 mars 2026");
    expect(t).toContain("heures supplémentaires");
    expect(t).toContain("avantage en nature");
    expect(t).not.toContain("indemnité de fin de contrat");
  });

  it("CDD de remplacement et extra : motif, terme, précarité", () => {
    const cdd = contractDoc(em, p, {
      ...cdi,
      kind: "cdd",
      endDate: "2026-06-30",
      cddReason: "remplacement",
      replacedPerson: "M. Exemple, cuisinier",
      trialEndDate: null,
    });
    expect(text(cdd)).toContain("en remplacement de M. Exemple, cuisinier");
    expect(text(cdd)).toContain("prend fin le 30 juin 2026");
    expect(text(cdd)).toContain("indemnité de fin de contrat");
    const extra = text(
      contractDoc(
        em,
        { ...p, gender: null },
        {
          ...cdi,
          kind: "extra",
          startDate: "2026-12-31",
          endDate: "2026-12-31",
          cddReason: "usage",
          weeklyHours: null,
          trialEndDate: null,
        },
      ),
    );
    expect(extra).toContain("L. 1242-2, 3°");
    expect(extra).toContain("pour la journée du 31 décembre 2026");
    expect(extra).not.toContain("indemnité de fin de contrat");
    expect(extra).toContain("né(e) le");
  });

  it("avenant : seules les modifications", () => {
    const next = {
      ...cdi,
      id: "c2",
      startDate: "2026-06-01",
      weeklyHours: "35",
      position: "Cuisinière",
      level: "II",
      step: "1",
    };
    const ch = amendmentChanges(cdi, next);
    expect(ch[0]).toBe("Emploi : Cuisinière (au lieu de Commis de cuisine).");
    expect(ch.some((x) => x.startsWith("Durée du travail : 35 heures par semaine, soit 151,67 heures par mois"))).toBe(
      true,
    );
    expect(ch.some((x) => x.startsWith("Rémunération"))).toBe(true);
    expect(amendmentChanges(cdi, { ...cdi })).toEqual([]);
  });

  it("attestation, certificat et informations manquantes", () => {
    const a = text(
      attestationDoc(
        em,
        p,
        { hiredOn: "2026-01-05", position: "Cuisinière", kind: "cdi", endDate: null, left: false },
        "2026-11-28",
      ),
    );
    expect(a).toContain(
      "est employée par notre société depuis le 5 janvier 2026 en qualité de Cuisinière, dans le cadre d'un contrat à durée indéterminée",
    );
    const c = text(
      certificateDoc(
        em,
        p,
        [{ from: "2026-01-05", to: "2026-10-31", position: "Cuisinière", classification: "employé" }],
        "2026-10-31",
        "2026-11-28",
        true,
      ),
    );
    expect(c).toContain("du 5 janvier 2026 au 31 octobre 2026");
    expect(c).toContain("portabilité");
    expect(
      missingFor(
        "contrat",
        { ...em, representativeName: null, siret: null, siren: null },
        { ...p, birthDate: null },
        cdi,
      ),
    ).toEqual([
      "Nom du représentant de l'employeur (Réglages › Mes restaurants)",
      "SIRET de l'établissement ou SIREN de la société",
      "Date de naissance du salarié",
    ]);
  });

  it("rend un PDF valide, accents et caractères hors police remplacés", async () => {
    const bytes = await renderPdf(contractDoc(em, p, cdi), {
      title: "Contrat",
      author: em.companyName,
      footer: "Test",
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(bytes.byteLength).toBeGreaterThan(3000);
    const odd = await renderPdf([{ kind: "para", text: "Œuvre « test » 12 € — ✓ 漢" }], { title: "x", author: "y" });
    expect(odd.byteLength).toBeGreaterThan(500);
  });
});
