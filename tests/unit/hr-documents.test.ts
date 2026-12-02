import { describe, expect, it } from "vitest";
import { amendmentChanges, amendmentDoc, partTimeTermsChanged, attestationDoc, certificateDoc, contractDoc, frDate, missingFor, monthlyPay, type ContractData, type Employer, type Person } from "@/lib/team/documents";
import { renderPdf } from "@/lib/documents/pdf";
import { cdiDoc, hoursAmendmentDoc } from "@/lib/team/templates";

// Données fictives.
const em: Employer = { companyName: "Exemple Restauration SAS", legalForm: "SAS", siren: "123456789", siret: "12345678900011", apeCode: "5610A", establishmentName: "Le Bistrot Exemple",
  address: "1 rue de l'Exemple, 75000 Paris", city: "Paris", representativeName: "Alex Dupont", representativeTitle: "Président", urssaf: "Île-de-France", pensionFund: "Caisse fictive",
  healthInsurer: null, welfareFund: null, occupationalHealth: null };
const p: Person = { gender: "F", firstName: "Lucie", lastName: "Martin", birthName: "Martin", birthDate: "1995-03-01", birthPlace: "Lyon", birthCountry: "France", nationality: "française",
  address: "2 avenue Fictive, 75000 Paris", workPermitType: null, workPermitNumber: null, workPermitExpiry: null };
const cdi: ContractData = { id: "c1", kind: "cdi", startDate: "2026-01-05", endDate: null, trialEndDate: "2026-03-04", position: "Commis de cuisine", level: "I", step: "2", category: "employe",
  weeklyHours: "39", hourlyRateGross: "12.5", monthlyGross: null, cddReason: null, replacedPerson: null, mealBenefit: "nature" };
const text = (bs: { kind: string; text?: string; items?: string[] }[]) => bs.map((b) => b.text ?? b.items?.join(" ") ?? "").join("\n");

describe("documents RH", () => {
  it("dates et salaire mensualisé en décimal", () => {
    expect(frDate("2026-01-01")).toBe("1er janvier 2026");
    const m = monthlyPay(cdi);
    expect(m.hours!.toString()).toBe("169");
    expect(m.gross!.toFixed(2)).toBe("2112.50");
  });

  it("contrat CDI : parties, classification HCR, durée, salaire, essai, repas", () => {
    const t = text(contractDoc(em, p, cdi));
    expect(contractDoc(em, p, cdi)[0]).toEqual({ kind: "title", text: "Contrat de travail à durée indéterminée" });
    expect(t).toContain("Madame Lucie Martin, née le 1er mars 1995 à Lyon (France)");
    expect(t).toContain("niveau I, échelon 2, statut employé");
    expect(t).toContain("39 heures, soit 169 heures par mois");
    expect(t).toMatch(/2\s112,50\s€ pour 169 heures/);
    expect(t).toContain("se terminant le 4 mars 2026");
    expect(t).toContain("heures supplémentaires");
    expect(t).toContain("avantage en nature");
    expect(t).not.toContain("indemnité de fin de contrat");
  });

  it("CDD de remplacement et extra : motif, terme, précarité", () => {
    const cdd = contractDoc(em, p, { ...cdi, kind: "cdd", endDate: "2026-06-30", cddReason: "remplacement", replacedPerson: "M. Exemple, cuisinier", trialEndDate: null });
    expect(text(cdd)).toContain("en remplacement de M. Exemple, cuisinier");
    expect(text(cdd)).toContain("prend fin le 30 juin 2026");
    expect(text(cdd)).toContain("indemnité de fin de contrat");
    const extra = text(contractDoc(em, { ...p, gender: null }, { ...cdi, kind: "extra", startDate: "2026-12-31", endDate: "2026-12-31", cddReason: "usage", weeklyHours: null, trialEndDate: null }));
    expect(extra).toContain("L. 1242-2, 3°");
    expect(extra).toContain("pour la journée du 31 décembre 2026");
    expect(extra).not.toContain("indemnité de fin de contrat");
    expect(extra).toContain("né(e) le");
  });

  it("avenant : seules les modifications", () => {
    const next = { ...cdi, id: "c2", startDate: "2026-06-01", weeklyHours: "35", position: "Cuisinière", level: "II", step: "1" };
    const ch = amendmentChanges(cdi, next);
    expect(ch[0]).toBe("Emploi : Cuisinière (au lieu de Commis de cuisine).");
    expect(ch.some((x) => x.startsWith("Durée du travail : 35 heures par semaine, soit 151,67 heures par mois"))).toBe(true);
    expect(ch.some((x) => x.startsWith("Rémunération"))).toBe(true);
    expect(amendmentChanges(cdi, { ...cdi })).toEqual([]);
  });

  it("attestation, certificat et informations manquantes", () => {
    const a = text(attestationDoc(em, p, { hiredOn: "2026-01-05", position: "Cuisinière", kind: "cdi", endDate: null, left: false }, "2026-11-28"));
    expect(a).toContain("est employée par notre société depuis le 5 janvier 2026 en qualité de Cuisinière, dans le cadre d'un contrat à durée indéterminée");
    const c = text(certificateDoc(em, p, [{ from: "2026-01-05", to: "2026-10-31", position: "Cuisinière", classification: "employé" }], "2026-10-31", "2026-11-28", true));
    expect(c).toContain("du 5 janvier 2026 au 31 octobre 2026");
    expect(c).toContain("portabilité");
    expect(missingFor("contrat", { ...em, representativeName: null, siret: null, siren: null }, { ...p, birthDate: null }, cdi)).toEqual([
      "Nom du représentant de l'employeur (Équipe › Employeur)", "SIRET de l'établissement ou SIREN de la société", "Date de naissance du salarié"]);
  });

  it("REG-006 : temps partiel, répartition écrite et motif sous 24 h, sinon le contrat est bloqué", () => {
    const pt: ContractData = { ...cdi, weeklyHours: "20" };
    expect(missingFor("contrat", em, p, pt)).toEqual([
      "Répartition des heures entre les jours de la semaine (contrat à temps partiel)", "Motif de la durée inférieure à 24 h par semaine (temps partiel)"]);
    const done: ContractData = { ...pt, partTimeSchedule: "lundi 5 h, mardi 5 h, vendredi 5 h, samedi 5 h", partTimeDerogation: "Demande écrite et motivée du salarié (cumul de plusieurs activités)" };
    expect(missingFor("contrat", em, p, done)).toEqual([]);
    const t = text(contractDoc(em, p, done));
    expect(t).toContain("répartie entre les jours de la semaine comme suit : lundi 5 h, mardi 5 h, vendredi 5 h, samedi 5 h");
    expect(t).toContain("Cette répartition peut être modifiée en cas de surcroît temporaire d'activité");
    expect(t).toContain("communiqués par écrit");
    expect(t).toContain("article L. 3123-7 du Code du travail) : Demande écrite et motivée du salarié (cumul de plusieurs activités)");
    // 24 h : pas de motif demandé ; temps plein : rien.
    expect(missingFor("contrat", em, p, { ...pt, weeklyHours: "24", partTimeSchedule: "du lundi au jeudi, 6 h" })).toEqual([]);
    expect(missingFor("contrat", em, p, cdi)).toEqual([]);
  });

  it("REG-007 : un contrat d'extra exige caisse de retraite et prévoyance ; REG-005 : durée de conservation exigée si caméras", () => {
    const extra: ContractData = { ...cdi, kind: "extra", endDate: "2026-01-05", trialEndDate: null, weeklyHours: null };
    expect(missingFor("contrat", em, p, extra)).toEqual(["Organisme de prévoyance (Équipe › Employeur), obligatoire dans le contrat d'extra"]);
    expect(missingFor("contrat", { ...em, pensionFund: null }, p, extra)).toHaveLength(2);
    expect(missingFor("contrat", { ...em, cameras: true }, p, cdi)).toEqual(["Durée de conservation des images de vidéosurveillance (Équipe › Employeur)"]);
    expect(missingFor("contrat", { ...em, cameras: true, cctvRetentionDays: "30" }, p, cdi)).toEqual([]);
    // Le CDD, le saisonnier et l'avenant n'ont pas l'article : la durée n'est pas exigée pour eux.
    expect(missingFor("contrat", { ...em, cameras: true }, p, { ...cdi, kind: "cdd", endDate: "2026-06-30", cddReason: "accroissement" })).toEqual([]);
    expect(missingFor("avenant", { ...em, cameras: true }, p, cdi)).toEqual([]);
  });

  it("lot 9 : temps partiel dans le CDI, les avenants et le changement de répartition", () => {
    const pt: ContractData = { ...cdi, weeklyHours: "28", partTimeSchedule: "mardi à samedi, 5 h 36" };
    // CDI à temps partiel : ni « horaires modifiables sans avenant », ni « 8 jours réductibles ».
    const c = text(cdiDoc(em, p, pt, { team: "Cuisine", mobilityArea: null }, new Date("2026-01-02T10:00:00Z")));
    expect(c).toContain("répartie entre les jours de la semaine comme suit : mardi à samedi, 5 h 36");
    expect(c).not.toContain("sans que cela ne constitue une modification de son contrat");
    expect(c).not.toContain("au moins 8 jours à l'avance");
    expect(text(cdiDoc(em, p, cdi, { team: "Cuisine", mobilityArea: null }, new Date("2026-01-02T10:00:00Z")))).toContain("au moins 8 jours à l'avance");
    // CDD à temps partiel : pas d'horaires « variables selon les besoins du service ».
    expect(text(contractDoc(em, p, { ...pt, kind: "cdd", endDate: "2026-06-30", cddReason: "accroissement" }))).not.toContain("ils peuvent varier selon les besoins du service");
    // Passage à temps partiel par avenant : les clauses L3123-6 figurent dans l'avenant.
    const h = text(hoursAmendmentDoc(em, p, cdi, cdi, { ...pt, startDate: "2026-04-01" }, new Date("2026-03-20T10:00:00Z")));
    expect(h).toContain("TEMPS PARTIEL");
    expect(h).toContain("mardi à samedi, 5 h 36");
    expect(h).toContain("ARTICLE 5 — ACCORD EXPRÈS");
    // Avenant qui ne change que la répartition : ce n'est pas une « mise à jour administrative ».
    const next = { ...pt, startDate: "2026-05-01", partTimeSchedule: "lundi à jeudi, 7 h" };
    expect(amendmentChanges(pt, next)).toEqual(["Répartition des heures entre les jours de la semaine : lundi à jeudi, 7 h (au lieu de : mardi à samedi, 5 h 36)."]);
    const a = text(amendmentDoc(em, p, cdi, pt, next, 2));
    expect(a).not.toContain("mise à jour administrative");
    expect(a).toContain("Cette répartition peut être modifiée");
    // Première répartition sur un ancien contrat qui n'en avait pas : c'est un changement, écrit dans l'avenant (sans « au lieu de »).
    const legacy = { ...pt, partTimeSchedule: null };
    expect(partTimeTermsChanged(legacy, { ...legacy, startDate: "2026-05-01", partTimeSchedule: "lundi à jeudi, 7 h" })).toBe(true);
    expect(amendmentChanges(legacy, { ...legacy, startDate: "2026-05-01", partTimeSchedule: "lundi à jeudi, 7 h" })).toEqual(["Répartition des heures entre les jours de la semaine : lundi à jeudi, 7 h."]);
    // Nouvelle version sans répartition : rien n'est effacé, pas de changement.
    expect(partTimeTermsChanged(pt, { ...pt, startDate: "2026-05-01", partTimeSchedule: null })).toBe(false);
    // Intitulé et répartition changés ensemble : les clauses de temps partiel restent requises (pas d'avenant « intitulé » seul).
    expect(partTimeTermsChanged(pt, { ...next, position: "Chef de partie" })).toBe(true);
  });

  it("règlement intérieur cité seulement s'il existe", () => {
    expect(text(contractDoc(em, p, cdi))).not.toContain("règlement intérieur");
    expect(text(contractDoc({ ...em, internalRules: true }, p, cdi))).toContain("respecter le règlement intérieur, les consignes");
  });

  it("rend un PDF valide, accents et caractères hors police remplacés", async () => {
    const bytes = await renderPdf(contractDoc(em, p, cdi), { title: "Contrat", author: em.companyName, footer: "Test" });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(bytes.byteLength).toBeGreaterThan(3000);
    const odd = await renderPdf([{ kind: "para", text: "Œuvre « test » 12 € — ✓ 漢" }], { title: "x", author: "y" });
    expect(odd.byteLength).toBeGreaterThan(500);
  });
});
