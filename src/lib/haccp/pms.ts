/**
 * Plan de maîtrise sanitaire (PMS, v0.390) : ALTAIR rédige le plan d'un établissement à partir de ce qui est déjà réglé
 * (équipements, plan de nettoyage, listes de contrôle, méthodes de refroidissement, durées de conservation, fournisseurs,
 * contrats nuisibles et laboratoire) et des enregistrements tenus. Fonction pure : la page et le PDF lisent le même plan.
 *
 * Règles :
 * - Une donnée absente est écrite « Donnée manquante », avec la page où la régler. Jamais de valeur inventée.
 * - Les textes types (analyse des dangers, procédures) sont marqués « À valider » : c'est au responsable de les adopter.
 * - Une obligation n'est citée que si un texte la fixe et que ce texte est nommé ; sinon la phrase reste « À valider ».
 * - Ni donnée salarié ni photo : le plan peut être montré à un contrôleur (accès en lecture seule).
 */
import { type PmsBlock, type PmsInput, type PmsSection, type PmsStatus } from "./pms-commun";
import { presentation, personnel, equipements, nettoyage, nuisibles } from "./pms-etablissement";
import { approvisionnement, eauDechets, enregistrements, tracabilite } from "./pms-produits";
import { planHaccp } from "./pms-dangers";

export { PMS_RECEPTION_SUPPLIERS, PMS_STATUS_LABEL, pmsStatusLabel, WATER_SOURCES } from "./pms-commun";
export type { PmsBlock, PmsInput, PmsSection, PmsStatus } from "./pms-commun";

export function buildPms(input: PmsInput): {
  sections: PmsSection[];
  todo: { section: string; text: string; href: string; action: string }[];
  counts: Record<PmsStatus, number>;
} {
  const sections: PmsSection[] = [
    presentation(input),
    personnel(),
    equipements(input),
    nettoyage(input),
    nuisibles(input),
    eauDechets(input),
    approvisionnement(input),
    planHaccp(input),
    tracabilite(input),
    enregistrements(input),
  ];

  const todo = sections.flatMap((s) =>
    s.blocks
      .filter((x): x is Extract<PmsBlock, { kind: "missing" | "todo" }> => x.kind === "missing" || x.kind === "todo")
      .map((x) => ({ section: `${s.number}. ${s.title}`, text: x.text, href: x.href, action: x.action })),
  );
  const counts: Record<PmsStatus, number> = { renseigne: 0, a_valider: 0, manquant: 0 };
  for (const s of sections) counts[s.status] += 1;
  return { sections, todo, counts };
}
