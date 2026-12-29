/** v0.797 : catalogue Administratif (42 pièces, 13 contrôles), états et lecture d'un document. */
import { describe, expect, it } from "vitest";
import {
  CONTROLS,
  PIECES,
  cleanPieces,
  concerned,
  controlByCode,
  extraPieces,
  isComplete,
  periodMatters,
  progressOf,
  shownPieces,
} from "@/lib/administratif/catalogue";
import { pageOf } from "@/lib/administratif/pages";
import { guessDocument } from "@/lib/administratif/read-document";
import { checklistSlot } from "@/lib/business-docs/checklist";
import { postingByCode } from "@/lib/compliance/postings";
import {
  documentVerdict,
  monthlySince,
  notedSince,
  withNoted,
  lastMonths,
  periodDays,
  hasCopy,
  teamVerdict,
  type AdminDoc,
} from "@/lib/services/administratif/administratif-board";
import { oldControls } from "@/lib/services/administratif/administratif-securite";
import { consentedPieces, pieceSays } from "@/lib/services/administratif/administratif-share";

const doc = (o: Partial<AdminDoc> = {}): AdminDoc => ({
  id: "1",
  title: "Bail",
  party: null,
  reference: null,
  noticeOn: null,
  reminderDays: 30,
  fileName: "bail.pdf",
  issuedOn: null,
  expiresOn: null,
  createdOn: "2026-12-01",
  checklistCode: "bail",
  sensitivity: "normal",
  size: 10,
  sha256: null,
  updatedVersion: 1,
  ...o,
});
const T = "2026-12-22";

describe("catalogue Administratif", () => {
  it("42 pièces et 13 contrôles, codes uniques, tout ce qui est cité existe", () => {
    expect(PIECES).toHaveLength(42);
    expect(CONTROLS).toHaveLength(13);
    expect(new Set(PIECES.map((p) => p.code)).size).toBe(42);
    for (const c of CONTROLS)
      for (const p of c.pieces)
        expect(
          PIECES.some((x) => x.code === p),
          p,
        ).toBe(true);
    for (const p of PIECES) {
      for (const s of p.slots) expect(checklistSlot(s), s).toBeTruthy();
      if (Array.isArray(p.postings)) for (const x of p.postings) expect(postingByCode(x), x).toBeTruthy();
      if (p.source !== "document") expect(p.href, p.code).toMatch(/^\//);
    }
  });
  it("les papiers d'hygiène viennent du module HACCP, jamais d'un second dépôt", () => {
    expect(PIECES.filter((p) => p.source === "haccp").map((p) => p.code)).toEqual(["hyg", "pms", "rel", "nuis"]);
    expect(controlByCode("hygiene")!.pieces).toEqual(expect.arrayContaining(["hyg", "pms", "rel", "nuis"]));
  });
  it("les bulletins de paie ne sont jamais dans la visite surprise, et partent seulement avec un accord", () => {
    expect(controlByCode("urssaf")!.pieces).not.toContain("paie");
    expect(consentedPieces(["kbis", "paie"], false)).toEqual(["kbis"]);
    expect(consentedPieces(["kbis", "paie"], true)).toEqual(["kbis", "paie"]);
  });
  it("codes d'une adresse : inconnus et doublons écartés", () => {
    expect(cleanPieces(["kbis,bail", "kbis", "<script>", "doc:x"])).toEqual(["kbis", "bail"]);
  });
  it("une réponse inconnue ne masque rien ; « non » masque", () => {
    const a = { terrace: false, alcohol: null, music: true, cameras: null, fryer: null, hood: null, gas: null };
    expect(concerned("terrace", a)).toBe(false);
    expect(concerned("alcohol", a)).toBe(true);
    expect(concerned(undefined, a)).toBe(true);
  });
  it("une pièce réservée ou sans objet ne rend jamais un dossier complet à tort", () => {
    expect(isComplete(progressOf(["pret", "na"]))).toBe(true);
    expect(isComplete(progressOf(["pret", "reserve"]))).toBe(false);
    expect(isComplete(progressOf(["na"]))).toBe(false);
  });
});

describe("sécurité (audit 360°, chantier 06)", () => {
  const ext = PIECES.find((p) => p.code === "ext")!;
  const old = (o: Partial<AdminDoc> = {}) =>
    doc({ title: "Extincteurs", checklistCode: ext.slots[0]!, issuedOn: "2019-03-10", ...o });
  it("un rapport de contrôle de plus d'un an sans date d'expiration n'est plus « Prêt »", () => {
    expect(documentVerdict(ext, [old()], T)).toMatchObject({ state: "verifier", available: true });
    expect(documentVerdict(ext, [old()], T).detail).toMatch(/10\/03\/2019/);
    expect(documentVerdict(ext, [old({ issuedOn: "2026-10-01" })], T).state).toBe("pret");
    // Date d'expiration saisie : c'est elle qui compte (contrôle triennal, par exemple).
    expect(documentVerdict(ext, [old({ expiresOn: "2028-01-01" })], T).state).toBe("pret");
  });
  it("un rapport ou un Kbis déposé sans sa date n'est jamais « Prêt » (C05-091)", () => {
    const blank = old({ id: "sans-date", issuedOn: null, createdOn: T });
    expect(documentVerdict(ext, [blank], T)).toMatchObject({
      state: "verifier",
      detail: "Date du rapport à indiquer",
      available: true,
      undated: "sans-date",
    });
    // Un autre rapport récent, ou une échéance écrite, suffit à connaître l'âge du contrôle.
    expect(documentVerdict(ext, [blank, old({ id: "2", issuedOn: "2026-10-01" })], T).state).toBe("pret");
    expect(documentVerdict(ext, [old({ issuedOn: null, expiresOn: "2028-01-01" })], T).state).toBe("pret");
    // L'ancien rapport daté ne répond pas à la place du nouveau.
    expect(documentVerdict(ext, [old(), blank], T).undated).toBe("sans-date");
    const kbis = PIECES.find((p) => p.code === "kbis")!;
    expect(documentVerdict(kbis, [doc({ createdOn: T })], T).detail).toBe("Date du document à indiquer");
    // Une pièce sans limite d'âge reste prête, mais le jour du dépôt n'est plus présenté comme sa date.
    // Papiers de chaque mois (C05-150) : une vieille clôture ne vaut pas pour la période.
    const since = monthlySince({ from: "2026-10", to: "2026-12" }, "2026-12-22");
    const z = (issuedOn: string) => documentVerdict({ monthly: true }, [doc({ issuedOn })], "2026-12-22", since);
    expect(z("2026-06-22")).toMatchObject({
      state: "verifier",
      available: true,
      detail: "Dernier fichier du 22/06/2026, rien de plus récent pour la période",
    });
    expect(z("2026-10-31").state).toBe("pret");
    // Le mois en cours seul : le dernier fichier rangé peut avoir deux mois.
    expect(monthlySince({ from: "2026-12", to: "2026-12" }, "2026-12-22")).toBe("2026-10-01");
    expect(monthlySince({ from: "2026-01", to: "2026-12" }, "2026-12-22")).toBe("2026-10-01");
    // Une période passée se juge sur son dernier mois.
    expect(monthlySince({ from: "2026-01", to: "2026-03" }, "2026-12-22")).toBe("2026-03-01");
    expect(documentVerdict({}, [doc({ createdOn: T })], T)).toMatchObject({
      state: "pret",
      detail: "Déposé le 22/12/2026",
    });
    expect(oldControls([blank], "e1", T)).toEqual([
      expect.objectContaining({
        key: "date-ext",
        label: expect.stringContaining("date à indiquer"),
        href: "/administratif/documents?e=e1&doc=sans-date",
        action: "Dater",
      }),
    ]);
  });
  it("un Kbis de plus de trois mois reste à vérifier, même avec une date d'expiration", () => {
    const kbis = PIECES.find((p) => p.code === "kbis")!;
    expect(kbis.recurring).toBeFalsy();
    expect(documentVerdict(kbis, [doc({ issuedOn: "2025-01-01", expiresOn: "2030-01-01" })], T).state).toBe("verifier");
  });
  it("commission de sécurité : alarme demandée, avis seulement si la commission est passée", () => {
    expect(controlByCode("securite")!.pieces).toEqual(expect.arrayContaining(["alarme", "avis"]));
    expect(
      documentVerdict(
        PIECES.find((p) => p.code === "alarme")!,
        [],
        T,
      ).state,
    ).toBe("manquant");
    expect(
      documentVerdict(
        PIECES.find((p) => p.code === "avis")!,
        [],
        T,
      ).state,
    ).toBe("na");
  });
  it("rappel : seulement les contrôles trop anciens et déjà déposés, sans date d'expiration", () => {
    expect(oldControls([], "e1", T)).toEqual([]);
    expect(oldControls([old()], "e1", T)).toEqual([
      expect.objectContaining({
        key: "controle-ext",
        href: "/administratif/documents?e=e1&piece=ext#deposer",
        late: false,
      }),
    ]);
    expect(oldControls([old({ expiresOn: "2026-01-01" })], "e1", T)).toEqual([]);
    expect(oldControls([old(), old({ id: "2", issuedOn: "2026-11-02" })], "e1", T)).toEqual([]);
    expect(oldControls([doc({ checklistCode: "kbis", issuedOn: "2020-01-01" })], "e1", T)).toEqual([]);
  });
  it("contrôle noté au registre, rapport pas encore déposé : c'est dit, sans jamais devenir « Prêt » (C06-178)", () => {
    const noted = new Map([["extincteurs", "2026-12-20"]]);
    const verdict = (docs: AdminDoc[]) => withNoted(documentVerdict(ext, docs, T), docs, notedSince(ext, docs, noted));
    expect(verdict([])).toMatchObject({
      state: "manquant",
      available: false,
      detail: "Contrôle noté le 20/12/2026 au registre, rapport à déposer",
    });
    expect(verdict([old()])).toMatchObject({
      state: "verifier",
      detail: expect.stringMatching(
        /plus d'un an\. Contrôle noté le 20\/12\/2026 au registre, nouveau rapport à déposer$/,
      ),
    });
    // Rapport du contrôle déposé, ou plus récent : rien à ajouter. Rapport sans date : c'est sa date qui manque d'abord.
    expect(verdict([old({ issuedOn: "2026-12-20" })]).state).toBe("pret");
    expect(verdict([old({ issuedOn: null })]).undated).toBeTruthy();
    // Commission passée d'après le registre : son avis est attendu, il n'est plus facultatif.
    const avis = PIECES.find((p) => p.code === "avis")!;
    expect(withNoted(documentVerdict(avis, [], T), [], "2026-12-20").state).toBe("manquant");
    // Accueil et cloche : « à refaire » était faux, seul le nouveau rapport manque ; rien si le registre rappelle déjà.
    expect(oldControls([old()], "e1", T, noted)).toEqual([
      expect.objectContaining({
        label: expect.stringMatching(/ : nouveau rapport à déposer$/),
        detail: "contrôle noté le 20/12/2026 au registre",
      }),
    ]);
    expect(oldControls([old()], "e1", T, noted, ["extincteurs"])).toEqual([]);
  });
  it("lecture d'un document : alarme et avis de la commission reconnus", () => {
    const guess = (t: string) => guessDocument(t, T).piece;
    expect(guess("Rapport de vérification du système d'alarme incendie et des blocs BAES")).toBe("alarme");
    expect(guess("Procès-verbal de visite de la commission de sécurité")).toBe("avis");
  });
});

describe("état d'une pièce", () => {
  it("document : absent, sans fichier, expiré, bientôt, à jour, trop ancien", () => {
    const v = (docs: AdminDoc[], maxAgeDays?: number) => documentVerdict({ maxAgeDays }, docs, T);
    expect(v([])).toMatchObject({ state: "manquant", available: false });
    expect(v([doc({ fileName: null })])).toMatchObject({ state: "verifier", available: false });
    expect(v([doc({ expiresOn: "2026-12-01" })])).toMatchObject({ state: "manquant", detail: "Expiré le 01/12/2026" });
    expect(v([doc({ expiresOn: "2026-12-31" })])).toMatchObject({ state: "verifier", detail: "Expire le 31/12/2026" });
    expect(v([doc({ expiresOn: "2028-02-28" })]).state).toBe("pret");
    expect(v([doc({ issuedOn: "2026-08-01" })], 92).state).toBe("verifier");
    expect(v([doc({ issuedOn: "2026-12-01" })], 92).state).toBe("pret");
  });
  it("plusieurs fichiers : la date la plus proche s'affiche, échéance ou préavis (C05-041)", () => {
    const soon = doc({ id: "a", title: "Assurance", expiresOn: "2026-12-25" });
    const later = doc({ id: "b", title: "Contrat", expiresOn: "2027-06-30", noticeOn: "2027-01-12" });
    expect(documentVerdict({}, [later, soon], T)).toMatchObject({ detail: "Expire le 25/12/2026", days: 3 });
    expect(documentVerdict({}, [later], T).detail).toContain("12/01/2027");
  });
  it("équipe : sans salarié, sans objet", () => {
    expect(teamVerdict([], ["dpae"]).state).toBe("na");
  });
  it("équipe : les salariés à vérifier sont dits même quand un autre manque (C11-154)", () => {
    const rows = (["manquant", "alerte", "alerte", "ok"] as const).map((status) => ({
      filed: [],
      pieces: [{ code: "visite" as const, status, detail: "" }],
    }));
    expect(teamVerdict(rows as never, ["visite"]).detail).toBe("1 salarié sur 4, 1 manquant, 2 à vérifier");
  });
  it("équipe : « Voir » seulement s'il y a un fichier rangé (C11-095)", () => {
    const row = (code: "dpae" | "titre" | "contrat", status: "ok" | "alerte", filed: string[]) => ({
      filed,
      pieces: [{ code, status, detail: "" }],
    });
    // Salarié déclaré non concerné, ou accusé à ranger : en règle ou à vérifier, mais rien à ouvrir.
    expect(hasCopy([row("dpae", "ok", [])], "dpae")).toBe(false);
    expect(hasCopy([row("dpae", "alerte", ["contrat"])], "dpae")).toBe(false);
    expect(hasCopy([row("dpae", "ok", []), row("dpae", "ok", ["dpae"])], "dpae")).toBe(true);
    expect(hasCopy([row("contrat", "alerte", [])], "contrats")).toBe(false);
    expect(hasCopy([row("titre", "alerte", ["identite"])], "titres")).toBe(false);
    expect(hasCopy([row("titre", "ok", ["identite"])], "titres")).toBe(true);
    // Registre, heures et visites : ALTAIR fabrique le document.
    expect(hasCopy([row("dpae", "ok", [])], "heures")).toBe(true);
  });
  it("période : mois entiers, sans dépasser aujourd'hui", () => {
    expect(lastMonths(3, T)).toEqual({ from: "2026-10", to: "2026-12" });
    expect(periodDays(lastMonths(3, T), T)).toEqual({ from: "2026-10-01", to: T });
    expect(lastMonths(12, "2026-02-10")).toEqual({ from: "2025-03", to: "2026-02" });
  });
});

describe("lecture d'un document déposé", () => {
  it("période de garantie et année courte (C05-032)", () => {
    const end = (t: string) => guessDocument(t, "doc").expiresOn;
    // CA05-04 : une fin de phrase ou la date d'une facture n'est pas une échéance ; trois écritures de plus.
    expect(end("Paiement avant échéance. Facture du 04/05/2026")).toBeNull();
    expect(end("Paiement à échéance\nFacture du 04/05/2026")).toBeNull();
    expect(end("Échéance de la facture : 30/06/2026")).toBe("2026-06-30");
    expect(end("Date d'échéance ........ 30/06/2026")).toBe("2026-06-30");
    expect(end("Date de début : 01/01/2026 Date de fin : 31/12/2026")).toBe("2026-12-31");
    expect(end("Date limite de validité 15 mars 2027")).toBe("2027-03-15");
    expect(end("Période de couverture : 01/01/2026 - 31/12/2026")).toBe("2026-12-31");
    expect(end("Validité 01/01/2026\u201331/12/2026")).toBe("2026-12-31");
    expect(end("Échéance : 01/01/26-31/12/26")).toBe("2026-12-31");
    // Deux dates sans mot qui les annonce : rien n'est proposé.
    expect(end("01/01/2026 - 31/12/2026")).toBeNull();
    expect(end("Attestation d'assurance. Période de validité : du 01/01/26 au 31/12/26.")).toBe("2026-12-31");
    expect(end("Garantie valable du 1er janvier 2026 au 31 décembre 2026")).toBe("2026-12-31");
    expect(end("Valable jusqu'au 31.03.27")).toBe("2027-03-31");
    // C05-058 : le début de la période ne passe jamais pour sa fin.
    expect(end("Date de validité : du 01/01/2026 au 31/12/2026")).toBe("2026-12-31");
    expect(end("Échéance : du 1er janvier 2026 au 31 décembre 2026 inclus")).toBe("2026-12-31");
    expect(end("Attestation valable du 1er janvier au 31 décembre 2027")).toBe("2027-12-31");
    expect(end("Bail prenant effet le 1er juillet 2020 pour se terminer le 30 juin 2029")).toBe("2029-06-30");
    expect(end("Contrat qui prend fin le 30/06/2027")).toBe("2027-06-30");
    // Ni un numéro de téléphone, ni une période sans mot qui l'annonce, ni une période à l'envers.
    expect(end("Échéance : appelez le 01 12 26 45 67")).toBeNull();
    expect(end("Échéance : 01.12.26.45.67")).toBeNull();
    expect(end("Fermé du 01/08/26 au 15/08/26")).toBeNull();
    expect(end("Validité du 31/12/26 au 01/01/26")).toBeNull();
  });
  it("reconnaît la pièce et l'échéance écrite en toutes lettres", () => {
    expect(
      guessDocument(
        "ATTESTATION D'ASSURANCE Multirisque. Fait le 05/01/2026. Valable jusqu'au 31 décembre 2026.",
        "a.pdf",
      ),
    ).toEqual({ piece: "assur", issuedOn: "2026-01-05", expiresOn: "2026-12-31" });
  });
  it("rapport de sécurité : date du contrôle et prochain passage lus (C06-134)", () => {
    const read = (t: string) => {
      const g = guessDocument(t, "scan.pdf");
      return [g.piece, g.issuedOn, g.expiresOn];
    };
    const [done, next] = ["2026-03-12", "2027-03-12"];
    expect(read("Vérification des extincteurs effectuée le 12/03/2026. Prochain contrôle avant le 12/03/2027")).toEqual(
      ["ext", done, next],
    );
    expect(read("Extincteurs. Date d'intervention : 12/03/2026. Technicien")).toEqual(["ext", done, null]);
    expect(read("Dégraissage de la hotte. Intervention du 12 mars 2026. Prochain passage : 12/03/2027")).toEqual([
      "hotte",
      done,
      next,
    ]);
    expect(read("Certificat de ramonage réalisé le 12/03/2026. Prochain ramonage : 12/03/2027")).toEqual([
      "hotte",
      done,
      next,
    ]);
    expect(read("Alarme incendie vérifiée le 12/03/2026. À vérifier avant le 12/03/2027")).toEqual([
      "alarme",
      done,
      next,
    ]);
    expect(read("Appareils de cuisson gaz. Date : 12/03/2026. Prochain entretien le 12/03/2027")).toEqual([
      "gaz",
      done,
      next,
    ]);
    // La visite passe avant la date du rapport ; sur deux jours, c'est le dernier.
    expect(
      read(
        "Installations électriques. Date du rapport : 15/03/2026. Fait le 15/03/2026. Visite du 10/03/2026 au 12/03/2026",
      ),
    ).toEqual(["elec", done, null]);
    // Ni la vérification précédente, ni la fabrication, ni le règlement de la facture, ni la prochaine visite seule.
    expect(
      read("Extincteurs. Date de votre dernière vérification : 12/03/2025. Date de vérification : 12/03/2026"),
    ).toEqual(["ext", done, null]);
    expect(read("Extincteurs. Dernière vérification effectuée le 12/03/2025")).toEqual(["ext", null, null]);
    expect(read("Extincteurs. Date de fabrication : 01/01/2019. Date limite de paiement : 12/04/2026")).toEqual([
      "ext",
      null,
      null,
    ]);
    expect(read("Extincteurs. Date de la prochaine visite : 12/03/2027")).toEqual(["ext", null, next]);
    // Les autres papiers gardent leur lecture.
    expect(read("Attestation d'assurance. Visite du 01/02/2026. Fait le 05/01/2026")).toEqual([
      "assur",
      "2026-01-05",
      null,
    ]);
  });
  it("la pièce est celle du titre, pas celles que le rapport cite en passant (C06-135)", () => {
    const piece = (t: string) => guessDocument(t, "scan.pdf").piece;
    const cite = "Extincteurs, alarme incendie, désenfumage, éclairage de sécurité. Registre de sécurité tenu.";
    expect(piece("Rapport de vérification des extincteurs. À annexer au registre de sécurité.")).toBe("ext");
    expect(piece("Vérification des extincteurs. Rapport n° 12. À annexer au registre de sécurité.")).toBe("ext");
    expect(piece("Démo Extincteurs et désenfumage SARL. Certificat de dégraissage du conduit de hotte.")).toBe("hotte");
    expect(piece(`Rapport de vérification des installations électriques. Salle, terrasse. ${cite}`)).toBe("elec");
    expect(piece(`Procès-verbal de visite de la commission de sécurité. ${cite}`)).toBe("avis");
    expect(piece(`Document unique d'évaluation des risques. ${cite}`)).toBe("duerp");
    expect(piece(`Registre de sécurité. Installations électriques, hotte et ramonage. ${cite}`)).toBe("secu");
    expect(piece("Bon d'intervention extincteurs. Le preneur et le bailleur sont informés.")).toBe("ext");
  });
  it("papiers mal reconnus : licence restaurant, formation, extraction, papiers d'équipe (C05-078)", () => {
    const piece = (t: string) => guessDocument(t, "scan.pdf").piece;
    expect(piece("Récépissé de déclaration. Licence restaurant.")).toBe("licence");
    expect(piece("Certificat de formation HACCP")).toBe("hyg");
    expect(piece("Plan de maîtrise sanitaire du restaurant")).toBe("pms");
    expect(piece("Attestation de nettoyage du réseau d'extraction de cuisine")).toBe("hotte");
    expect(piece("Contrat de travail à durée indéterminée. Un bilan est fait chaque année.")).toBe("contrats");
    expect(piece("Accusé de réception de la déclaration préalable à l'embauche")).toBe("dpae");
    expect(piece("Registre unique du personnel")).toBe("rup");
    expect(piece("Attestation de suivi. Visite d'information et de prévention")).toBe("med");
    // Un bulletin cite souvent le contrat : il reste un bulletin.
    expect(piece("Bulletin de paie. Contrat de travail : CDI")).toBe("paie");
  });
  it("« Date : … » en tête d'une facture ou d'un contrat est proposée (C05-110)", () => {
    const on = (t: string) => guessDocument(t, "scan.pdf").issuedOn;
    for (const t of ["Date : 24/12/2026", "Date de facture 24/12/2026", "Date de la facture : 24 décembre 2026"])
      expect(on(`Facture N° F-2026-12\n${t}\nTotal TTC 300,00 EUR`), t).toBe("2026-12-24");
    expect(on("Contrat de location de linge\nDate du contrat : 02/01/2026")).toBe("2026-01-02");
    // Champ vide, naissance ou échéance : jamais prises pour la date du document.
    expect(on("Contrat de travail\nDate :\nNé le 12/03/1980")).toBeNull();
    expect(on("Contrat de travail\nDate de naissance : 12/03/1980")).toBeNull();
    expect(on("Facture\nDate d'échéance : 31/01/2027")).toBeNull();
  });
  it("passage nuisibles, enlèvement d'huiles ou de biodéchets : la date est celle du passage (C05-078)", () => {
    const issued = (t: string) => guessDocument(t, "scan.pdf").issuedOn;
    expect(issued("Bon d'intervention dératisation. Passage du 03/03/2026. Prochain passage : 03/06/2026")).toBe(
      "2026-03-03",
    );
    expect(issued("Huiles alimentaires usagées. Date d'enlèvement : 12/02/2026")).toBe("2026-02-12");
    expect(issued("Biodéchets, collecte du 05/01/2026")).toBe("2026-01-05");
  });
  it("une date écrite « 2027-05-04 » est lue, pas celle d'un numéro (C05-082)", () => {
    const read = (t: string) => guessDocument(t, "scan.pdf");
    expect(read("Attestation d'assurance. Valable du 2026-05-05 au 2027-05-04.").expiresOn).toBe("2027-05-04");
    expect(read("Extrait Kbis à jour au 2026-11-12").issuedOn).toBe("2026-11-12");
    expect(read("Contrat. Échéance réf. F-2026-12-01").expiresOn).toBeNull();
    expect(read("Contrat. Échéance : 2026-13-45").expiresOn).toBeNull();
  });
  it("la durée de vie d'une société n'est jamais l'échéance du Kbis ou des statuts (C05-155)", () => {
    const read = (t: string) => {
      const g = guessDocument(t, "scan.pdf");
      return [g.piece, g.issuedOn, g.expiresOn];
    };
    expect(
      read(
        "Extrait Kbis à jour au 14 décembre 2026\nDurée de la personne morale jusqu'au 11/03/2118\nCapital 1 000 EUR",
      ),
    ).toEqual(["kbis", "2026-12-14", null]);
    expect(
      read(
        "STATUTS mis à jour\nDurée de la société : 99 ans à compter de l'immatriculation, soit jusqu'au 11/03/2118\nFait à Paris, le 02/03/2024",
      ),
    ).toEqual(["statuts", "2024-03-02", null]);
    // Début puis fin, dans la même phrase (CA05-08).
    expect(
      read(
        "Extrait Kbis\nDurée de la société : 99 ans à compter du 12/03/2019, soit jusqu'au 11/03/2118\nExtrait délivré le 14/12/2026",
      ),
    ).toEqual(["kbis", "2026-12-14", null]);
    expect(read("Bail commercial. Durée du bail : jusqu'au 30/06/2031")).toEqual(["bail", null, "2031-06-30"]);
  });

  it("dates telles que les papiers les écrivent (C05-156)", () => {
    const cases: [string, string | null, string | null][] = [
      [
        "Rapport extincteurs. Date d'intervention : 04/11/2026\nProchaine visite : novembre 2027",
        "2026-11-04",
        "2027-11-30",
      ],
      ["Alarme incendie. Date de visite : 09/06/2026\nProchaine échéance : 02/2028", "2026-06-09", "2028-02-29"],
      ["Certificat de dégraissage\nDate de la prestation : 15/09/2026", "2026-09-15", null],
      ["Rapport installations électriques\nDate(s) de vérification : du 03/11/2026 au 04/11/2026", "2026-11-04", null],
      ["Rapport installations électriques\nVérification effectuée les 3 et 4 novembre 2026", "2026-11-04", null],
      ["Bon de passage dératisation\nPassage n° 3 du 12/10/2026 à 09h30", "2026-10-12", null],
      ["Permis d'exploitation délivré à Mme X le 14/05/2019, jusqu'au 13/05/2029", "2019-05-14", "2029-05-13"],
      ["Attestation multirisque établie le 03/01/2027 valable jusqu'au 31/03/2027", "2027-01-03", "2027-03-31"],
      ["Bail commercial commençant le 01/07/2022 et finissant le 30/06/2031", null, "2031-06-30"],
      ["Visite d'information et de prévention\nÀ revoir au plus tard le 06/10/2031", null, "2031-10-06"],
      ["Autorisation terrasse. Vu l'arrêté en date du 04/01/2010.\nParis, le 12 février 2027", "2027-02-12", null],
      ["Déclaration préalable à l'embauche\nReçue le 01/12/2026 à 10:12", "2026-12-01", null],
    ];
    for (const [text, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toMatchObject({ issuedOn, expiresOn });
  });

  it("ni une naissance, ni un sinistre, ni un numéro ne deviennent une date du papier (C05-156)", () => {
    for (const t of [
      "Permis d'exploitation\nNé(e) à Lyon, le 04/05/1970",
      "Permis d'exploitation\nLieu et date de naissance : Lyon, le 04/05/1970",
      "Attestation multirisque. Dégât des eaux, le 05/01/2025",
      "Rapport extincteurs. Prochaine visite, contrat 12/2025/88",
      "Rapport extincteurs. Prochaine visite selon contrat. Mars 2026 : 12 appareils",
    ])
      expect(guessDocument(t, "scan.pdf"), t).toMatchObject({ issuedOn: null, expiresOn: null });
  });

  it("papiers du quotidien d'un restaurant : pièce, date et fin de validité (C05-163)", () => {
    const cases: [string, string | null, string | null, string | null][] = [
      ["Installations thermiques : friteuse, four à gaz\nDate d'intervention : 08/02/2027", "gaz", "2027-02-08", null],
      ["Bordereau de déchets\nHuiles de friture usagées\nDate d'enlèvement : 12/04/2027", "huile", "2027-04-12", null],
      ["Système de sécurité incendie\nDéclencheurs manuels\nIntervention du 21/06/2027", "alarme", "2027-06-21", null],
      ["Traitement contre les rongeurs\nDate de passage : 04/07/2027", "nuis", "2027-07-04", null],
      ["Fiche d'aptitude médicale\nVisite du 13/09/2027", "med", "2027-09-13", null],
      ["Décisions de l'associé unique\nApprobation des comptes\nLe 30 juin 2027", "statuts", "2027-06-30", null],
      ["Assemblée générale ordinaire du 28 juin 2027\nExercice clos le 31/12/2026", "statuts", "2027-06-28", null],
      ["Statuts\nLa durée de la société est fixée à 99 ans\nFait à Paris le 01/12/2025", "statuts", "2025-12-01", null],
      ["Plan de maîtrise sanitaire\nVersion 3, mise à jour du 22/08/2027", "pms", "2027-08-22", null],
      ["Installation électrique\nVérification du 25 au 26 août 2027", "elec", "2027-08-26", null],
      ["Commission de sécurité\nVisite périodique du 11 mai 2027", "avis", "2027-05-11", null],
      ["Terrasse\nSaison 2027 : du 15 mars au 15 novembre 2027", "terr", null, "2027-11-15"],
      // Une durée écrite en toutes lettres se compte depuis la date du papier.
      ["Permis d'exploitation\nDélivré le 15/06/2017\nValable dix ans", "permis", "2017-06-15", "2027-06-15"],
      ["Permis d'exploitation délivré le 29/02/2024\nDurée de validité : 10 ans", "permis", "2024-02-29", "2034-02-28"],
      ["Dégraissage de la hotte réalisé le 31/08/2027\nValidité 6 mois", "hotte", "2027-08-31", "2028-02-29"],
      ["Attestation d'assurance valable 12 mois à compter du 14/04/2027", "assur", null, "2028-04-14"],
      [
        "Vidéoprotection\nParis, le 20 mai 2026\nAutorisation délivrée pour une durée de cinq ans",
        "cam",
        "2026-05-20",
        "2031-05-20",
      ],
    ];
    for (const [text, piece, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toEqual({ piece, issuedOn, expiresOn });
  });

  it("dates en tableau : chaque intitulé retrouve la sienne, sinon rien n'est deviné (C05-174)", () => {
    const cases: [string, string | null, string | null][] = [
      [
        "RAPPORT EXTINCTEURS\nDate de la visite   Prochaine visite\n08/04/2026   08/04/2027",
        "2026-04-08",
        "2027-04-08",
      ],
      ["RAPPORT EXTINCTEURS\nDate de la visite\nProchaine visite\n08/04/2026\n08/04/2027", "2026-04-08", "2027-04-08"],
      ["Attestation d'assurance\nDate d'effet   Date d'échéance\n01/01/2026   31/12/2026", null, "2026-12-31"],
      ["PERMIS D'EXPLOITATION\nDélivré le   Valable jusqu'au\n20/05/2024   19/05/2034", "2024-05-20", "2034-05-19"],
      [
        "CERTIFICAT DE DEGRAISSAGE\nIntervention le | Prochaine intervention le\n14/09/2026 | 14/03/2027",
        "2026-09-14",
        "2027-03-14",
      ],
      ["Installations électriques\nDate de la visite   Visite précédente\n24/02/2026   20/02/2025", "2026-02-24", null],
      [
        "Installation de gaz\nTechnicien   Date du contrôle   Prochain contrôle\nA. Fictif   15 juin 2026   15 juin 2027",
        "2026-06-15",
        "2027-06-15",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite   Prochaine visite\n\n08/04/2026   08/04/2027",
        "2026-04-08",
        "2027-04-08",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite\n\nProchaine visite\n\n08/04/2026\n\n08/04/2027",
        "2026-04-08",
        "2027-04-08",
      ],
      // Une seule date pour deux intitulés : à la personne de dire laquelle.
      ["RAPPORT EXTINCTEURS\nDate de la visite\nProchaine visite\n08/04/2026", null, null],
      // Dates déjà annoncées sur leur ligne : lues comme avant.
      [
        "Attestation d'assurance\nDate d'effet, échéance et date de signature\nValable du 01/01/2026 au 31/12/2026\nFait à Paris, le 05/01/2026",
        "2026-01-05",
        "2026-12-31",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite : 08/04/2026\nProchaine visite :\n08/04/2027",
        "2026-04-08",
        "2027-04-08",
      ],
    ];
    for (const [text, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toMatchObject({ issuedOn, expiresOn });
  });

  it("heure après la date, mois seul après une échéance annoncée, fin d'essai (C05-176)", () => {
    const assur = "ATTESTATION D'ASSURANCE\nmultirisque\n",
      ext = "COMPTE RENDU EXTINCTEURS\nVérifié le 10/02/2027\n",
      cdi = "CONTRAT DE TRAVAIL\nFait à Paris, le 01/12/2026\n";
    const cases: [string, string | null, string | null][] = [
      [`${assur}Valable du 28/12/2026 0h au 27/12/2027 minuit`, null, "2027-12-27"],
      [`${assur}Période de validité : du 28/12/2026 à 00h00 au 27/12/2027 à 24h00`, null, "2027-12-27"],
      [`${assur}Garanties du 28 décembre 2026 à zéro heure au 27 décembre 2027 à minuit`, null, "2027-12-27"],
      [`${assur}Valable jusqu'à fin juin 2027`, null, "2027-06-30"],
      [`${ext}Prochaine vérification : fév. 2028`, "2027-02-10", "2028-02-29"],
      [`${ext}Prochaine vérification avant mars 2028`, "2027-02-10", "2028-02-29"],
      [`${ext}Prochaine vérification avant fin mars 2028`, "2027-02-10", "2028-03-31"],
      [`${ext}A revérifier le : jeudi 10 février 2028`, "2027-02-10", "2028-02-10"],
      ["PERMIS D'EXPLOITATION\nDélivré le 18/05/2021\nFin de validité : 05/2031", "2021-05-18", "2031-05-31"],
      ["PLAN DE MAITRISE SANITAIRE\nVersion 2 du 03/03/2026", "2026-03-03", null],
      [`${cdi}Le contrat prendra fin le 28/02/2027`, "2026-12-01", "2027-02-28"],
      [
        "CONTRAT DE TRAVAIL\nIl est conclu du 15/12/2026 au 31/03/2027 inclus\nSigné le 01/12/2026",
        "2026-12-01",
        "2027-03-31",
      ],
      ["AVIS D'APTITUDE\nExamen médical d'aptitude du 14/04/2026 à 9h40", "2026-04-14", null],
      ["Autorisation préalable\nd'installer une enseigne\nDécision du 09/03/2026", "2026-03-09", null],
      // La fin de l'essai n'est pas celle du contrat.
      [`${cdi}La période d'essai de 2 mois prendra fin le 02/02/2027.`, "2026-12-01", null],
      [`${cdi}Période d'essai du 03/12/2026 au 02/02/2027`, "2026-12-01", null],
      [`${cdi}L'essai se terminera le 16/12/2026.\nLe contrat se terminera le 31/05/2027.`, "2026-12-01", "2027-05-31"],
      // La carte bancaire du client, un tarif, une périodicité : aucune échéance.
      ["FACTURE N° 12\nDate de facture : 20/12/2026\nPayé par carte 4242 expire 05/2028", "2026-12-20", null],
      [`${ext}A renouveler tous les ans\nTarif en janvier 2028`, "2027-02-10", null],
    ];
    for (const [text, issued, expires] of cases) {
      const g = guessDocument(text, "scan.pdf");
      expect([text, g.issuedOn, g.expiresOn]).toEqual([text, issued, expires]);
    }
  });
  it("dates en cases, mois abrégés, période sur deux lignes, année entière (C05-175)", () => {
    const cases: [string, string | null, string | null][] = [
      [
        "RAPPORT EXTINCTEURS\nDate de la visite : 08 / 04 / 2026\nProchaine visite : 08 / 04 / 2027",
        "2026-04-08",
        "2027-04-08",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite : 08 04 2026    Prochaine visite : 08 04 2027",
        "2026-04-08",
        "2027-04-08",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite : | 08 | 04 | 2026 |\nProchaine visite : | 08 | 04 | 2027 |",
        "2026-04-08",
        "2027-04-08",
      ],
      [
        "RAPPORT EXTINCTEURS\nDate de la visite : 8 avr. 2026\nProchaine visite : 8 avr. 2027",
        "2026-04-08",
        "2027-04-08",
      ],
      ["RAPPORT EXTINCTEURS\nVisite du mercredi 8 avril 2026", "2026-04-08", null],
      ["RAPPORT EXTINCTEURS\nVisite du 08-avr-2026\nProchaine visite avril 2027", "2026-04-08", "2027-04-30"],
      ["RAPPORT EXTINCTEURS\nDate de la visite : 08.04.2026 à 14h30", "2026-04-08", null],
      ["RAPPORT EXTINCTEURS\nDate de la visite : 08/04/2026 14:30:00", "2026-04-08", null],
      ["RAPPORT EXTINCTEURS\nDate d'intervention 8/4/26", "2026-04-08", null],
      [
        "ATTESTATION D'ASSURANCE\nBRASSERIE DEMO          Paris, le 5 janvier 2026\nValable du 1/1/26 au 31/12/26",
        "2026-01-05",
        "2026-12-31",
      ],
      ["Attestation d'assurance\nPériode de validité\nDu : 01/01/2026\nAu : 31/12/2026", null, "2026-12-31"],
      ["Attestation d'assurance\nPériode de validité\nDu 01/01/2026\nau 31/12/2026", null, "2026-12-31"],
      ["Attestation d'assurance\nDébut de validité : 01/01/2026\nFin de validité : 31/12/2026", null, "2026-12-31"],
      ["Attestation d'assurance\nValable à compter du 01/01/2026 et jusqu'au 31/12/2026", null, "2026-12-31"],
      ["Attestation d'assurance\nprend effet le 01/01/2026 et expire le 31/12/2026 à minuit", null, "2026-12-31"],
      ["Attestation d'assurance\nvalable jusqu'à la date du 31/12/2026", null, "2026-12-31"],
      ["Attestation d'assurance\nvalable pour l'année 2026", null, "2026-12-31"],
      ["Attestation d'assurance\nPour la période du 01.01.2026 – 31.12.2026", null, "2026-12-31"],
      ["Attestation d'assurance\nvalable du 1er janvier au 31 décembre 2026 inclus", null, "2026-12-31"],
      ["EXTRAIT KBIS\nA jour à la date du 21/10/2026", "2026-10-21", null],
      ["Extrait Kbis\nFait à Paris le 21 oct. 2026", "2026-10-21", null],
      ["DUERP\nDernière mise à jour : 02/02/2026", "2026-02-02", null],
      ["PLAN DE MAITRISE SANITAIRE\nVersion du 02/02/2026", "2026-02-02", null],
      [
        "DOCUMENT UNIQUE\nDate de création : 01/03/2020\nDate de révision : 02/02/2026\névaluation des risques",
        "2026-02-02",
        null,
      ],
      [
        "BAIL COMMERCIAL\nLe bail prend effet le 1er mars 2024 pour se terminer le 28 février 2033\nFait à Paris le 1er mars 2024",
        "2024-03-01",
        "2033-02-28",
      ],
      // Le début d'une facture au forfait n'est pas une date en cases.
      ["Facture n° 12\n2 | 10 | 45,00", null, null],
    ];
    for (const [text, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toMatchObject({ issuedOn, expiresOn });
  });

  it("un papier qui nomme une pièce sans l'être ne prend pas sa place (C05-170)", () => {
    const none: [string, string][] = [
      ["DEVIS N° D-204\nNettoyage complet hotte et gaine\nDate 02/10/2026", "scan.pdf"],
      ["FROID FICTIF SAS\n12 rue Fictive\nDevis n° 44\nContrat d'entretien extincteurs", "scan.pdf"],
      ["BON DE LIVRAISON\nExtincteur 6L x2", "scan.pdf"],
      ["COMMANDE N° 44\nHotte inox", "scan.pdf"],
      ["MISE EN DEMEURE\nSauf erreur la facture n° 88 du 10/10/2026 reste impayée", "scan.pdf"],
      ["RELEVE DE COMPTE BANCAIRE\nPériode du 01/11/2026 au 30/11/2026\nPRLV SACEM", "scan.pdf"],
      ["QUITTANCE DE LOYER\nPériode du 01/11/2026 au 30/11/2026\nlocaux commerciaux", "scan.pdf"],
      ["CONTRAT DE CREDIT-BAIL MOBILIER\nLe bailleur met à disposition du preneur un four mixte", "scan.pdf"],
      ["CONTRAT DE LOCATION LONGUE DUREE\nLave-vaisselle\nBailleur LOCATION FICTIVE", "scan.pdf"],
      ["", "devis hotte.jpg"],
      ["", "credit bail four.jpg"],
    ];
    for (const [text, file] of none)
      expect(guessDocument(text, file), text || file).toMatchObject({ piece: null, expiresOn: null });
    // Une facture qui cite son devis, un bail où du matériel est en crédit-bail : chacun reste ce qu'il est.
    const kept: [string, string][] = [
      ["FACTURE N° F-12\nDate : 04/12/2026\nDevis n° 44 du 02/11/2026 accepté", "fact"],
      ["CERTIFICAT DE RAMONAGE\nConduit de hotte\nSelon devis 44", "hotte"],
      // La référence de la commande ou du devis écrite avant le vrai intitulé.
      ["GROSSISTE FICTIF\nVotre commande n° 55 du 01/12/2026\nFACTURE N° F-9\nDate : 04/12/2026", "fact"],
      ["GROSSISTE FICTIF\nDevis n° 55 accepté\nFacture n° F-9 du 04/12/2026", "fact"],
      ["SECURITE FICTIVE\nCommande n° 88\nRAPPORT DE VERIFICATION DES EXTINCTEURS", "ext"],
      ["SECURITE FICTIVE\nDevis : 88\nVérification électrique\nCompte rendu Q18", "elec"],
      ["CESSION\nMatériel en crédit-bail repris. Bailleur des locaux : SCI FICTIVE, preneur : DEMO", "bail"],
    ];
    for (const [text, piece] of kept) expect(guessDocument(text, "scan.pdf").piece, text).toBe(piece);
  });

  it("titres de séjour, relevés, récépissés et formations : pièce et dates lues (C05-171)", () => {
    const cases: [string, string, string | null, string | null][] = [
      ["REPUBLIQUE FRANCAISE\nCARTE DE RESIDENT\nvalable jusqu'au 09/04/2031", "titres", null, "2031-04-09"],
      ["Relevés de températures\nPériode du 01/11/2026 au 30/11/2026", "rel", null, null],
      ["Récépissé de déclaration\nLicence IV\nDéclaration du 14 juin 2018", "licence", "2018-06-14", null],
      ["CERFA 13984\nDenrées animales\nRécépissé du 2 mars 2015", "ddpp", "2015-03-02", null],
      ["TICKET Z\nN° 1204\nClôture du 19/12/2026 23:58", "z", "2026-12-19", null],
      ["MAIRIE\nArrêté du 4 avril 2025\nAutorisation d'enseigne", "enseigne", "2025-04-04", null],
      ["MAIRIE\nAutorisation de terrasse\nVu l'arrêté du 11 juin 2021", "terr", null, null],
      ["Attestation d'accessibilité du 9 septembre 2022", "access", "2022-09-09", null],
      ["PROCES-VERBAL DE L'ASSEMBLEE GENERALE\nDu 30 juin 2026\nComptes 2025", "statuts", "2026-06-30", null],
      [
        "Attestation de suivi\nVisite d'information et de prévention du 02/10/2026\nA revoir au plus tard le 02/10/2031",
        "med",
        "2026-10-02",
        "2031-10-02",
      ],
      [
        "Formation HACCP hygiène alimentaire\nPériode du 21/01/2026 au 22/01/2026\nFait à Paris, le 22 janvier 2026",
        "hyg",
        "2026-01-22",
        null,
      ],
    ];
    for (const [text, piece, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toEqual({ piece, issuedOn, expiresOn });
  });

  it("les dates citées par un papier long ne passent pas avant les siennes (C05-166)", () => {
    const cases: [string, string | null, string | null, string | null][] = [
      [
        "Bail commercial\nse terminant le 31 mars 2033\nDiagnostic amiante établi le 14/01/2020. Fait en deux exemplaires à Paris, le 15 mars 2024",
        "bail",
        "2024-03-15",
        "2033-03-31",
      ],
      [
        "Contrat de dératisation, bail signé le 15 mars 2024\nSigné à Lyon le 10 décembre 2026",
        "nuis",
        "2026-12-10",
        null,
      ],
      [
        "Contrat de travail de M. TEST, titre de séjour valable jusqu'au 10/10/2030\nengagé du 1er juin 2027 au 30 septembre 2027\nFait en double exemplaire à Paris, le 29 mai 2027",
        "contrats",
        "2027-05-29",
        "2027-09-30",
      ],
      [
        "Centre de formation, agrément valable jusqu'au 31/12/2030\nFormation à l'hygiène alimentaire\nFait à Paris, le 8 octobre 2026",
        "hyg",
        "2026-10-08",
        null,
      ],
      [
        "Terrasse\nLa présente autorisation est accordée du 1er mars 2027 au 30 novembre 2027",
        "terr",
        null,
        "2027-11-30",
      ],
      [
        "Entreprise certifiée, certificat valable jusqu'au 31/12/2028\nInstallations de gaz\nIntervention du 14/07/2027\nProchain contrôle : juillet 2028",
        "gaz",
        "2027-07-14",
        "2028-07-31",
      ],
      [
        "Récépissé de déclaration d'un débit de boissons\nBail commercial du 15 mars 2024\nExemple, le 21/03/2024",
        "licence",
        "2024-03-21",
        null,
      ],
      ["Certificat de dégraissage\nCertificat valable jusqu'au 03/03/2028", "hotte", null, "2028-03-03"],
      [
        "Permis d'exploitation\nOrganisme, agrément préfectoral valable jusqu'au 01/01/2026\nPermis valable dix ans\nFait à Paris, le 06/03/2025",
        "permis",
        "2025-03-06",
        "2035-03-06",
      ],
      ["Certificat huiles usagées\nCollecte le 02/11/2026", "huile", "2026-11-02", null],
      ["Rapport extincteurs\nProchain passage le 02/11/2027", "ext", null, "2027-11-02"],
      [
        "Bail commercial. Le preneur fournit une assurance valable pour un an\nFait à Paris, le 15 mars 2024",
        "bail",
        "2024-03-15",
        null,
      ],
    ];
    for (const [text, piece, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.pdf"), text).toEqual({ piece, issuedOn, expiresOn });
    // Seul, un titre de séjour garde sa fin.
    expect(guessDocument("Titre de séjour valable jusqu'au 09/04/2031", "scan.pdf").expiresOn).toBe("2031-04-09");
  });

  it("la garantie du matériel n'est jamais la fin d'un contrôle annuel ni d'une facture (CA05-10)", () => {
    const control = "Vérification des extincteurs effectuée le 12/02/2027\n";
    for (const t of [
      "Matériel garanti, garantie valable 2 ans",
      "Matériel garanti 2 ans",
      "Matériel garanti, valable deux ans",
      "Garantie jusqu'au 12/02/2029",
      "Fin de garantie : 12/02/2029",
      "Certificat valable 3 ans",
    ]) {
      expect(guessDocument(control + t, "scan.pdf"), t).toEqual({
        piece: "ext",
        issuedOn: "2027-02-12",
        expiresOn: null,
      });
      expect(guessDocument(`Facture n° 12\nDate : 12/02/2027\n${t}`, "scan.pdf").expiresOn, t).toBeNull();
    }
    const next = "Garantie valable 2 ans\nProchaine vérification : 02/2028";
    expect(guessDocument(control + next, "scan.pdf").expiresOn).toBe("2028-02-29");
    expect(guessDocument("Ramonage fait le 09/08/2027\nValable 1 an", "scan.pdf").expiresOn).toBe("2028-08-09");
    // Pour une assurance, la garantie est bien ce que le papier couvre.
    const cover = "Attestation d'assurance\nGarantie valable du 01/03/2027 au 29/02/2028";
    expect(guessDocument(cover, "scan.pdf").expiresOn).toBe("2028-02-29");
  });

  it("« 1er » et « juillet » mal lus sur une photo gardent leur date (C05-165)", () => {
    // Textes rendus par la lecture optique de papiers fictifs photographiés.
    const cases: [string, string | null, string | null][] = [
      ["AUTORISATION DE TERRASSE\nValable du ler avril au 31 octobre 2027", null, "2027-10-31"],
      [
        "Multirisque\nValable du Ler janvier 2027 au ler janvier 2028\nNantes, le ler décembre 2026",
        "2026-12-01",
        "2028-01-01",
      ],
      ["Extrait Kbis\nà jour au 7 jullet 2027", "2027-07-07", null],
      ["Bail commercial\nPrend fin le 1° juillet 2036", null, "2036-07-01"],
      [
        "Vidéoprotection\nParis, le 20 mai 2026\nAutorisation délivrée pour une durée de cing ans",
        "2026-05-20",
        "2031-05-20",
      ],
      // Hors d'une date, « ler » n'est pas touché.
      ["Bail commercial\nPremier loyer : 4 juin", null, null],
    ];
    for (const [text, issuedOn, expiresOn] of cases)
      expect(guessDocument(text, "scan.jpg"), text).toMatchObject({ issuedOn, expiresOn });
  });

  it("une photo se range d'après son nom de fichier (C05-164)", () => {
    const names: Record<string, string | null> = {
      "bail.jpg": "bail",
      "Assurance 2027.jpg": "assur",
      "RC pro.pdf": "assur",
      "PV AG 2026.pdf": "statuts",
      "licence4.jpg": "licence",
      "controle electrique.jpg": "elec",
      "gaz.jpg": "gaz",
      "PMS.pdf": "pms",
      "document unique.pdf": "duerp",
      "contrat CDI.pdf": "contrats",
      "visite médicale.jpg": "med",
      "Z du 12.jpg": "z",
      "caméra préfecture.pdf": "cam",
      "huile.jpg": "huile",
      "huile olive fournisseur.jpg": null,
      "souris ordinateur.jpg": null,
      // Une facture reste une facture, quoi qu'elle facture.
      "facture extincteurs.pdf": "fact",
      "huile d'olive facture.pdf": "fact",
      "WhatsApp Image 2027-01-01.jpg": null,
      "menu.pdf": null,
    };
    for (const [name, piece] of Object.entries(names)) expect(guessDocument("", name).piece, name).toBe(piece);
    // Le texte du papier passe avant un nom de fichier trompeur.
    expect(guessDocument("Facture n° 12\nLoyer du bail commercial", "bail.pdf").piece).toBe("fact");
  });

  it("jamais de fin inventée : garantie, devis, tacite reconduction, durée sans date, bulletin de paie (C05-163)", () => {
    for (const t of [
      "Facture n° 118\nFour à gaz\nDate de facture : 03/03/2027\nGarantie 2 ans",
      "Devis nettoyage de la hotte\nDate : 03/03/2027\nDevis valable 3 mois",
      "Contrat dératisation signé le 02/02/2027\nValable 1 an, tacite reconduction",
      "Permis d'exploitation valable dix ans",
      "Bulletin de salaire\nPériode du 01/10/2027 au 31/10/2027",
    ])
      expect(guessDocument(t, "scan.pdf").expiresOn, t).toBeNull();
  });

  it("une date isolée n'est jamais prise pour une échéance ; une photo ne donne que son nom", () => {
    expect(guessDocument("Vérification des extincteurs 12/03/2026", "scan.pdf")).toMatchObject({
      piece: "ext",
      expiresOn: null,
    });
    expect(guessDocument("", "Bail commercial signé.jpg").piece).toBe("bail");
    expect(guessDocument("", "IMG_2041.jpg")).toEqual({ piece: null, issuedOn: null, expiresOn: null });
  });
});

describe("longues listes par pages (C05-037)", () => {
  const rows = Array.from({ length: 65 }, (_, i) => i + 1);
  it("chaque ligne sort une seule fois, la dernière page est courte", () => {
    const all = [1, 2, 3].flatMap((n) => pageOf(rows, String(n), 30).rows);
    expect(all).toEqual(rows);
    expect(pageOf(rows, "3", 30)).toMatchObject({ page: 3, pages: 3, rows: [61, 62, 63, 64, 65] });
  });
  it("une page absente, fausse ou trop loin ne donne jamais un écran vide", () => {
    for (const raw of [undefined, "", "abc", "-4", "0"]) expect(pageOf(rows, raw, 30).page).toBe(1);
    expect(pageOf(rows, "99", 30).page).toBe(3);
    expect(pageOf([], "2", 30)).toEqual({ page: 1, pages: 1, rows: [] });
  });
});

describe("dossier de plus de 60 pièces (C05-038)", () => {
  it("les pièces laissées de côté sont comptées, sans doublon ni code inconnu", () => {
    const docs = Array.from({ length: 63 }, (_, i) => `doc:00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(cleanPieces(docs)).toHaveLength(60);
    expect(extraPieces(docs)).toBe(3);
    expect(extraPieces([...docs.slice(0, 60), docs[0]!, "inconnu"])).toBe(0);
  });
});

describe("ligne d'une pièce côté contrôleur (C05-112)", () => {
  const f = (issuedOn: string | null) => ({ fileName: "r.pdf", issuedOn });
  const none = { docs: [], payslips: [], purchases: [] };
  const gaz = { code: "gaz", source: "document" as const, hint: "dernier rapport, réserves levées", ...none };
  it("un papier déposé montre sa date, jamais la consigne", () => {
    expect(pieceSays({ ...gaz, docs: [f("2026-03-04")] })).toBe("document du 04/03/2026");
    expect(pieceSays({ ...gaz, docs: [f(null)] })).toBe("document joint");
    expect(pieceSays({ ...gaz, docs: [f("2026-03-04"), f("2026-05-01"), f(null)] })).toBe(
      "3 documents, le plus récent du 01/05/2026",
    );
    expect(pieceSays({ ...gaz, docs: [f("2026-03-04"), { fileName: null, issuedOn: "2026-09-09" }] })).toBe(
      "document du 04/03/2026",
    );
  });
  it("bulletins, factures et registre continué sont nommés ; une pièce d'un module garde sa ligne", () => {
    expect(pieceSays({ ...gaz, code: "paie", payslips: [1, 2] })).toBe("2 bulletins");
    expect(pieceSays({ ...gaz, code: "fact", purchases: [1] })).toBe("liste des factures de la période");
    expect(pieceSays({ ...gaz, code: "secu", docs: [f(null)], withRegister: true })).toBe(
      "document joint et registre tenu dans ALTAIR",
    );
    expect(pieceSays({ ...gaz, code: "duerp", source: "rh", hint: "dernière version publiée" })).toBe(
      "dernière version publiée",
    );
    expect(pieceSays({ ...gaz, code: "dpae", source: "rh", hint: "un par embauche" })).toBe("accusés enregistrés");
  });
});

describe("choix des pièces envoyé vide (C05-111)", () => {
  it("les pièces du contrôle par défaut, le choix quand il y en a un, rien quand tout est décoché", () => {
    expect(shownPieces(["kbis", "bail"], [], false)).toEqual(["kbis", "bail"]);
    expect(shownPieces(["kbis", "bail"], ["kbis"], true)).toEqual(["kbis"]);
    expect(shownPieces(["kbis", "bail"], [], true)).toEqual([]);
  });
});

it("la période ne se choisit que si une pièce du dossier la suit (C06-461)", () => {
  const dit = (code: string) => periodMatters(controlByCode(code)!.pieces);
  expect(["securite", "accessibilite", "sacem", "cnil"].map(dit)).toEqual([false, false, false, false]);
  expect(["travail", "urssaf", "hygiene", "caisse", "fraudes"].map(dit)).toEqual([true, true, true, true, true]);
  expect(periodMatters(["elec", "doc:inconnu"])).toBe(false);
});
