/** Export RGPD d'un salarié, partie « parcours et avantages » : de la candidature aux titres de transport. */
import { asc, eq } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import type { ZipEntry } from "@/lib/files/zip";
import { csvEntry, iso, json, type SalarieExporte } from "@/lib/services/compliance/privacy-export-commun";
import { mot } from "@/lib/services/compliance/privacy-export-mots";

/** Candidature, intégration, formations, entretiens et compétences. */
export async function parcoursExporte({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const CA = schema.candidates;
  const cand = await dbx.select().from(CA).where(mine(CA)).orderBy(asc(CA.createdAt));
  entries.push(
    csvEntry(
      "candidature.csv",
      ["Reçue le", "Source", "Étape", "Entretien", "Appréciation", "Notes"],
      cand.map((c) => [
        iso(c.createdAt),
        mot("sourceCandidat", c.source),
        mot("etapeCandidat", c.stage),
        iso(c.interviewAt),
        c.rating,
        c.notes,
      ]),
    ),
  );
  const OI = schema.onboardingItems;
  const onb = await dbx.select().from(OI).where(mine(OI)).orderBy(asc(OI.dueOn));
  entries.push(
    csvEntry(
      "integration.csv",
      ["Étape", "Prévue le", "Faite le", "Comment"],
      onb.map((o) => [o.label, o.dueOn, iso(o.doneAt), o.doneHow]),
    ),
  );
  const TR = schema.employeeTrainings;
  const trs = await dbx.select().from(TR).where(mine(TR)).orderBy(asc(TR.createdAt));
  entries.push(
    csvEntry(
      "formations.csv",
      [
        "Formation",
        "Catégorie",
        "Organisme",
        "Statut",
        "Prévue le",
        "Faite le",
        "À renouveler avant",
        "Durée (h)",
        "Financement",
      ],
      trs.map((t) => [
        t.title,
        mot("formation", t.category),
        t.provider,
        mot("etatFormation", t.status),
        t.plannedOn,
        t.doneOn,
        t.validUntil,
        t.hours,
        t.fundedBy,
      ]),
    ),
  );
  const RV = schema.employeeReviews;
  const rvs = await dbx.select(sansFichiers(RV)).from(RV).where(mine(RV)).orderBy(asc(RV.createdAt));
  entries.push(
    csvEntry(
      "entretiens.csv",
      [
        "Type",
        "Statut",
        "Prévu le",
        "Fait le",
        "Compte rendu",
        "Objectifs",
        "Souhaits de formation",
        "Commentaire du salarié",
      ],
      rvs.map((r) => [
        mot("entretien", r.kind),
        mot("etatEntretien", r.status),
        r.scheduledOn,
        r.doneOn,
        r.summary,
        r.objectives,
        r.trainingWishes,
        r.employeeComment,
      ]),
    ),
  );
  const ES = schema.employeeSkills;
  const sks = await dbx
    .select({ name: schema.skills.name, level: ES.level, on: ES.assessedOn })
    .from(ES)
    .innerJoin(schema.skills, eq(schema.skills.id, ES.skillId))
    .where(mine(ES));
  entries.push(
    csvEntry(
      "competences.csv",
      ["Compétence", "Niveau (0 à 4)", "Évalué le"],
      sks.map((k) => [k.name, k.level, k.on]),
    ),
  );
  return entries;
}

/** Repas, disponibilités, mutuelle, transport et code de pointage (sa date seulement). */
export async function avantagesExportes({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const SM = schema.staffMeals;
  const meals = await dbx.select().from(SM).where(mine(SM)).orderBy(asc(SM.mealDate));
  entries.push(
    csvEntry(
      "repas_personnel.csv",
      ["Date", "Service", "Plat", "Portions", "Prix", "Payé (€)", "Valeur du repas (€)", "Annulé le", "Motif"],
      meals.map((m) => [
        m.mealDate,
        mot("service", m.service),
        m.dishLabel,
        m.portions,
        mot("prixRepas", m.pricing),
        m.amountPaid,
        m.mealValue,
        iso(m.cancelledAt),
        m.cancelReason,
      ]),
    ),
  );
  const AV = schema.employeeAvailabilities;
  const avail = await dbx.select().from(AV).where(mine(AV)).orderBy(asc(AV.weekday));
  entries.push(
    csvEntry(
      "disponibilites.csv",
      ["Jour (1 = lundi)", "Disponibilité", "De", "À", "Remarque"],
      avail.map((x) => [x.weekday, mot("disponibilite", x.status), x.fromTime, x.toTime, x.note]),
    ),
  );
  const HC = schema.employeeHealthCoverages;
  const cov = await dbx.select().from(HC).where(mine(HC)).orderBy(asc(HC.startDate));
  entries.push(
    csvEntry(
      "mutuelle.csv",
      [
        "Type",
        "Organisme",
        "Part employeur (€/mois)",
        "Part salarié (€/mois)",
        "Motif de dispense",
        "Du",
        "Au",
        "Remarque",
      ],
      cov.map((x) => [
        mot("mutuelle", x.kind),
        x.insurer,
        x.employerShare,
        x.employeeShare,
        mot("dispense", x.dispenseReason),
        x.startDate,
        x.endDate,
        x.note,
      ]),
    ),
  );
  const TA = schema.employeeTransportAllowances;
  const tr = await dbx.select().from(TA).where(mine(TA)).orderBy(asc(TA.startDate));
  entries.push(
    csvEntry(
      "transport.csv",
      ["Dispositif", "Nom", "Montant mensuel employeur (€)", "Du", "Au"],
      tr.map((x) => [mot("indemnite", x.kind), x.label, x.monthlyAmount, x.startDate, x.endDate]),
    ),
  );
  const TP = schema.employeeTransportPasses;
  const passes = await dbx.select().from(TP).where(mine(TP)).orderBy(asc(TP.coverStart));
  entries.push(
    csvEntry(
      "justificatifs_transport.csv",
      [
        "Titre",
        "Opérateur",
        "Prix (€)",
        "Du",
        "Au",
        "Prise en charge (%)",
        "Contrôle",
        "Motif du refus",
        "Déposé par",
        "Déposé le",
      ],
      passes.map((x) => [
        mot("titre", x.kind),
        x.operator,
        x.amount,
        x.coverStart,
        x.coverEnd,
        x.employerRatePct,
        mot("controleTitre", x.review),
        x.refusalReason,
        mot("deposant", x.source),
        x.createdAt.toISOString(),
      ]),
    ),
  );
  const TQ = schema.employeeTransportRequests;
  const asks = await dbx.select().from(TQ).where(mine(TQ)).orderBy(asc(TQ.month));
  entries.push(
    csvEntry(
      "demandes_transport.csv",
      ["Mois", "Motif", "Demandé le", "Réponse", "Répondu le"],
      asks.map((x) => [
        x.month,
        mot("motifTitre", x.reason),
        x.sentAt.toISOString(),
        mot("reponseTitre", x.answer),
        x.answeredAt?.toISOString() ?? null,
      ]),
    ),
  );

  const [pin] = await dbx
    .select({ updatedAt: schema.clockPins.updatedAt })
    .from(schema.clockPins)
    .where(mine(schema.clockPins));
  entries.push(
    json("code_pin.json", {
      codePinDefini: !!pin,
      modifieLe: pin?.updatedAt ?? null,
      note: "Le code lui-même n'est jamais exporté (seule son empreinte est conservée).",
    }),
  );
  return entries;
}
