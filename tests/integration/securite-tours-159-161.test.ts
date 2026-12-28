/** Audit 360°, chantier 06, tours 159 à 161 : la sécurité dite avec d'autres mots à IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { demandeReparateur } from "@/lib/ialtair/reparateurs";
import { estPointSecurite, securiteDite } from "@/lib/ialtair/securite-dites";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let ctx: AccessContext;
const VUE: Vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const demander = async (q: string, c = ctx) => {
  const r = await repondre(c, q, VUE);
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  ctx = (await makeTenant("Tours159")).ctx;
  const co = await createCompany(ctx, { legalName: "Tours SAS" });
  const [bistrot, cantine] = [
    (await createEstablishment(ctx, { companyId: co.id, name: "Bistrot Fictif" })).id,
    (await createEstablishment(ctx, { companyId: co.id, name: "Cantine Fictive" })).id,
  ];
  const controle = { kind: "controle" as const, organism: "Sécu Fictive", result: "conforme" as const };
  await addRegisterEntry(
    ctx,
    { ...controle, establishmentId: bistrot, topic: "extincteurs", performedOn: addDays(T, -400) },
    T,
  );
  await addRegisterEntry(
    ctx,
    { ...controle, establishmentId: cantine, topic: "extincteurs", performedOn: addDays(T, -10) },
    T,
  );
  await saveContact(ctx, { establishmentId: bistrot, name: "Froid Fictif", trade: "froid", phone: "0199004510" });
});
afterAll(async () => {
  await pool.end();
});

describe("C06-365 : « la sécurité, on en est où ? » donne les points à faire", () => {
  it("les façons de le demander", () => {
    for (const q of [
      "Et la sécurité, on en est où ?",
      "Fais-moi un résumé de la sécurité",
      "Qu'est-ce qui me manque pour la sécurité ?",
      "Est-ce que je suis en règle pour la commission ?",
      "Quels papiers de sécurité sont périmés ?",
      "Quel est l'état de la sécurité ?",
    ])
      expect(securiteDite(normaliser(q)), q).toBe("point securite");
  });

  it("la sécurité des aliments, des données ou du stock n'est pas celle du registre", () => {
    for (const q of [
      "Résumé de la sécurité sociale",
      "Le stock de sécurité, on en est où ?",
      "Point sécurité alimentaire",
      "Point sécurité des données",
      "Bilan de novembre",
    ]) {
      expect(securiteDite(normaliser(q)), q).toBeNull();
      expect(estPointSecurite(normaliser(q)), q).toBe(false);
    }
  });

  it("l'urgent vient d'abord, l'établissement nommé est respecté", async () => {
    const tous = await demander("Et la sécurité, on en est où ?");
    expect(tous.titre).toBe("Point sécurité");
    expect(tous.points?.[0]).toMatch(/^Bistrot Fictif : .*\(urgent\)$/);
    const un = await demander("Où en est la sécurité à Cantine Fictive ?");
    expect(un.titre).toBe("Point sécurité");
    expect(un.portee).toBe("Cantine Fictive");
    expect(un.points?.join(" ") ?? "").not.toMatch(/Bistrot|urgent/);
  });

  it("sans le droit d'ouvrir le registre, rien n'en est montré", async () => {
    const salle: AccessContext = { ...ctx, role: "staff" as Role };
    const r = await demander("Point sécurité", salle);
    expect(r.texte).toMatch(/réservé à la direction/);
    expect(r.points ?? []).toEqual([]);
  });
});

describe("C06-366 : les mots de tous les jours mènent au registre", () => {
  it("chaque phrase est réécrite une seule fois", () => {
    for (const [q, attendu] of [
      ["Gants anti-coupure", "qui a recu des gants anti coupure"],
      ["Il y a eu combien de coupures en cuisine cette année ?", "combien d accidents cette annee"],
      ["Combien de blessures en 2026 ?", "combien d accidents en 2026"],
      ["Qui s'est blessé en dernier ?", "derniers accidents"],
      ["Quels salariés sont formés au feu ?", "qui a la formation incendie"],
      ["Qui a reçu des chaussures ?", "qui a recu des chaussures de securite"],
      ["Le nouveau a eu ses gants ?", "qui a recu des gants"],
      ["Le DUERP a été mis à jour quand ?", "derniere version du duerp"],
      ["Combien de risques on a ?", "quels risques eleves dans le duerp"],
      ["Quel est le plus gros risque chez nous ?", "quels risques eleves dans le duerp"],
      ["Il reste quoi à faire dans le plan de prévention ?", "actions de prevention a faire"],
      ["Qu'est-ce qui est cassé en ce moment ?", "quelles pannes en cours"],
      ["Combien de personnes à l'exercice ?", "combien de personnes a l exercice d evacuation"],
      ["L'électricien est passé quand ?", "dernier controle electrique"],
      ["Combien ça m'a coûté l'entretien cette année ?", "combien ont coute les reparations cette annee"],
      ["Quel appareil je dois changer ?", "quel appareil tombe le plus souvent en panne"],
    ] as const) {
      const dite = securiteDite(normaliser(q));
      expect(dite, q).toBe(attendu);
      expect(securiteDite(dite!), q).toBeNull();
      expect(securiteDite(`${dite} a bistrot fictif`), q).toBeNull();
    }
  });

  it("les questions voisines gardent leur réponse", () => {
    for (const q of [
      "Combien de coupures cette semaine ?",
      "Combien de verres cassés ce mois-ci ?",
      "Combien coûte l'entretien du linge ?",
      "Combien coûte l'entretien de la hotte ?",
      "Donne-moi le numéro de TVA",
      "L'électricien doit passer quand ?",
      "Comment changer le filtre, quel appareil changer ?",
      "Quand faut-il que le DUERP soit mis à jour ?",
    ])
      expect(securiteDite(normaliser(q)), q).toBeNull();
  });
});

describe("C06-367 : le numéro d'une société notée seulement dans l'annuaire, une date mal notée, la chaleur", () => {
  it("le numéro se donne à qui peut ouvrir l'annuaire", async () => {
    expect(demandeReparateur(normaliser("Donne-moi le téléphone de Froid Fictif"))).toBe("numero");
    expect((await demander("Donne-moi le téléphone de Froid Fictif")).texte).toBe("Froid Fictif : 01 99 00 45 10.");
    const salle: AccessContext = { ...ctx, role: "staff" as Role };
    expect((await demander("Donne-moi le téléphone de Froid Fictif", salle)).texte).not.toContain("01 99");
  });

  it("une date mal notée : les frigos vont aux relevés, la hotte au registre", () => {
    expect(regleSecurite(normaliser("J'ai mal noté la date du contrôle des frigos"))?.titre).toBe(
      "Corriger un relevé de température",
    );
    expect(regleSecurite(normaliser("Je me suis trompé de date sur le contrôle de la hotte"))?.titre).toBe(
      "Corriger un contrôle ou un exercice",
    );
  });

  it("la température maximale en cuisine et la garde des bulletins", async () => {
    expect((await demander("Quelle est la température maximale autorisée en cuisine ?")).titre).toBe(
      "Chaleur en cuisine",
    );
    expect((await demander("Combien de temps garder les bulletins ?")).titre).toBe("Garder les papiers de l'équipe");
    expect((await demander("Quelle température pour le frigo ?")).titre).toBe("Température à respecter");
  });
});
