/**
 * Export RGPD d'un salarié, partie « travail » : contrats, planning, absences, pointages, paie, signatures et registres.
 * Chaque fonction rend ses fichiers dans l'ordre de l'archive ; les droits sont vérifiés par exportEmployeeData.
 */
import { returnedGear } from "@/lib/services/administratif/administratif-rendus";
import { asc, eq } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import type { ZipEntry } from "@/lib/files/zip";
import { markOf } from "@/lib/administratif/sales-steps";
import { csvEntry, iso, json, type SalarieExporte } from "@/lib/services/compliance/privacy-export-commun";
import { mot } from "@/lib/services/compliance/privacy-export-mots";

/** Contrats, en entier et en tableau. */
export async function contratsExportes({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const C = schema.employeeContracts;
  const contracts = await dbx.select().from(C).where(mine(C)).orderBy(asc(C.startDate));
  entries.push(json("contrats.json", contracts));
  entries.push(
    csvEntry(
      "contrats.csv",
      [
        "Début",
        "Fin",
        "Type",
        "Poste",
        "Niveau",
        "Échelon",
        "Statut",
        "Mesure du temps",
        "Heures hebdo",
        "Taux horaire brut",
        "Brut mensuel",
        "Fin de période d'essai",
        "Motif de fin",
        "DPAE",
        "DPAE le",
        "N° DPAE",
      ],
      contracts.map((c) => [
        c.startDate,
        c.endDate,
        mot("contrat", c.kind),
        c.position,
        c.level,
        c.step,
        mot("categorie", c.category),
        mot("temps", c.timeMeasure),
        c.weeklyHours,
        c.hourlyRateGross,
        c.monthlyGross,
        c.trialEndDate,
        c.endReason,
        mot("dpae", c.dpaeStatus),
        c.dpaeDeclaredOn,
        c.dpaeReference,
      ]),
    ),
  );
  return entries;
}

/** Horaires, absences, congés et pointages. */
export async function tempsExporte({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const S = schema.shifts;
  const shifts = await dbx.select().from(S).where(mine(S)).orderBy(asc(S.date), asc(S.startTime));
  entries.push(
    csvEntry(
      "planning.csv",
      [
        "Date",
        "Équipe",
        "Début",
        "Fin",
        "Pause (min)",
        "Étiquette",
        "Début réel",
        "Fin réelle",
        "Pause réelle (min)",
        "Repas",
        "Absent",
        "Validé le",
      ],
      shifts.map((s) => [
        s.date,
        s.team,
        s.startTime,
        s.endTime,
        s.breakMinutes,
        s.tag,
        s.actualStart,
        s.actualEnd,
        s.actualBreakMinutes,
        s.meals,
        s.noShow ? "oui" : "non",
        iso(s.validatedAt),
      ]),
    ),
  );

  const A = schema.planningAbsences,
    R = schema.absenceRequests;
  const abs = await dbx.select().from(A).where(mine(A)).orderBy(asc(A.date));
  const reqs = await dbx.select().from(R).where(mine(R)).orderBy(asc(R.startDate));
  entries.push(
    csvEntry(
      "absences.csv",
      ["Origine", "Du", "Au", "Type", "Partie", "Statut", "Commentaire du salarié", "Réponse", "Créée le"],
      [
        ...abs.map((a) => [
          "planning",
          a.date,
          a.date,
          mot("absence", a.kind),
          mot("partie", a.part),
          "",
          "",
          "",
          iso(a.createdAt),
        ]),
        ...reqs.map((r) => [
          "demande",
          r.startDate,
          r.endDate,
          mot("absence", r.kind),
          mot("partie", r.part),
          mot("demande", r.status),
          r.comment,
          r.decisionNote,
          iso(r.createdAt),
        ]),
      ],
    ),
  );

  const L = schema.leaveAdjustments;
  const adj = await dbx.select().from(L).where(mine(L)).orderBy(asc(L.effectiveDate));
  entries.push(
    csvEntry(
      "conges_reprises.csv",
      ["Compteur", "Date", "Nombre", "Motif", "Créée le"],
      adj.map((a) => [mot("compteur", a.counter), a.effectiveDate, a.amount, a.reason, iso(a.createdAt)]),
    ),
  );

  const K = schema.clockEvents;
  const clocks = await dbx.select().from(K).where(mine(K)).orderBy(asc(K.at));
  entries.push(
    csvEntry(
      "pointages.csv",
      [
        "Journée",
        "Heure",
        "Type",
        "Source",
        "Statut",
        "Motif",
        "Motif d'annulation",
        "Repas pris sur place",
        "Distance du restaurant (m)",
        "Précision (m)",
      ],
      clocks.map((k) => [
        k.day,
        iso(k.at),
        mot("pointage", k.kind),
        mot("origine", k.source),
        mot("etatPointage", k.status),
        k.reason,
        k.cancelReason,
        k.mealTaken === null ? null : k.mealTaken ? "oui" : "non",
        k.geoDistanceM,
        k.geoAccuracyM,
      ]),
    ),
  );
  return entries;
}

/** Questionnaires, primes, acomptes et corrections de la bande d'heures. */
export async function paieExportee({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const QA = schema.salesQuizAnswers,
    QZ = schema.salesQuizzes;
  const quizzes = await dbx
    .select({ day: QZ.day, questions: QZ.questions, picks: QA.picks, correct: QA.correct, total: QA.total })
    .from(QA)
    .innerJoin(QZ, eq(QZ.id, QA.quizId))
    .where(mine(QA))
    .orderBy(asc(QZ.day));
  entries.push(
    csvEntry(
      "qcm.csv",
      ["Date", "Note sur 20", "Question", "Réponse donnée", "Bonne réponse"],
      quizzes.flatMap((x) =>
        x.questions.map((q, i) => [
          x.day,
          markOf(x.correct, x.total),
          q.text,
          q.answers[x.picks[i]!] ?? null,
          q.answers[0]!,
        ]),
      ),
    ),
  );

  const PB = schema.payrollBonuses;
  const bonuses = await dbx.select().from(PB).where(mine(PB)).orderBy(asc(PB.date));
  entries.push(
    csvEntry(
      "primes.csv",
      ["Date", "Libellé", "Montant brut", "Saisie le"],
      bonuses.map((x) => [x.date, x.label, x.amountGross, iso(x.createdAt)]),
    ),
  );

  const PD = schema.payrollDeductions;
  const deds = await dbx.select().from(PD).where(mine(PD)).orderBy(asc(PD.monthFrom));
  entries.push(
    csvEntry(
      "acomptes_saisies.csv",
      [
        "Type",
        "Mois",
        "Jusqu'au mois",
        "Montant",
        "Statut",
        "Créancier",
        "Note",
        "Demandé par le salarié",
        "Créé le",
        "Décidé le",
        "Motif de la réponse",
        "Versé le",
      ],
      deds.map((d) => [
        mot("retenue", d.kind),
        d.monthFrom,
        d.monthTo,
        d.amount,
        mot("etatRetenue", d.status),
        d.creditor,
        d.note,
        d.requestedByEmployee ? "oui" : "non",
        iso(d.createdAt),
        iso(d.decidedAt),
        d.decisionNote,
        d.paidOn,
      ]),
    ),
  );
  const HB = schema.hourBankAdjustments;
  const bank = await dbx.select().from(HB).where(mine(HB)).orderBy(asc(HB.effectiveDate));
  entries.push(
    csvEntry(
      "bande_heures_corrections.csv",
      ["Type", "Année", "Date", "Minutes", "Motif", "Créée le"],
      bank.map((b) => [
        mot("bandeHeures", b.kind),
        String(b.year),
        b.effectiveDate,
        String(b.minutes),
        b.reason,
        iso(b.createdAt),
      ]),
    ),
  );
  return entries;
}

/** Planning et règles d'hygiène signés : dates et appareils, jamais le tracé. */
export async function signaturesPlanningExportees({ dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const PS = schema.planningSignatures;
  const weekSigs = await dbx.select(sansFichiers(PS)).from(PS).where(mine(PS)).orderBy(asc(PS.weekStart));
  const SG = schema.employeeSignatures;
  const kept = await dbx.select({ createdAt: SG.createdAt, ip: SG.ip, initials: SG.initials }).from(SG).where(mine(SG));
  entries.push(
    csvEntry(
      "signatures_planning.csv",
      ["Période", "Du", "Au", "Empreinte du planning signé", "Signée le", "Adresse IP", "Appareil"],
      [
        ...kept.map((k) => [
          `signature enregistrée${k.initials ? ` (paraphe ${k.initials})` : ""}`,
          "",
          "",
          "",
          iso(k.createdAt),
          k.ip,
          "",
        ]),
        ...weekSigs.map((x) => [
          mot("periode", x.period),
          x.weekStart,
          x.periodEnd,
          x.contentHash,
          iso(x.signedAt),
          x.ip,
          x.userAgent,
        ]),
      ],
    ),
  );
  const PR = schema.planningSignatureRequests;
  const sent = await dbx.select().from(PR).where(mine(PR)).orderBy(asc(PR.periodStart));
  entries.push(
    csvEntry(
      "signatures_planning_envois.csv",
      ["Période", "Du", "Au", "Premier envoi", "Dernier envoi", "Envois"],
      sent.map((x) => [
        mot("periode", x.period),
        x.periodStart,
        x.periodEnd,
        iso(x.firstSentAt),
        iso(x.sentAt),
        x.sends,
      ]),
    ),
  );
  const HR = schema.hygieneRuleSignatures;
  const hyg = await dbx
    .select({ v: HR.rulesVersion, text: HR.rulesText, at: HR.signedAt, ip: HR.ip, ua: HR.userAgent })
    .from(HR)
    .where(mine(HR))
    .orderBy(asc(HR.signedAt));
  entries.push(
    csvEntry(
      "regles_hygiene_signees.csv",
      ["Version", "Texte signé", "Signé le", "Adresse IP", "Appareil"],
      hyg.map((x) => [x.v, x.text, iso(x.at), x.ip, x.ua]),
    ),
  );
  return entries;
}

/** Registres, accidents bénins et noms de serveur dans la caisse. */
export async function registresExportes({ org, dbx, mine }: SalarieExporte): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const RE = schema.registerEntries;
  const regs = await dbx.select().from(RE).where(mine(RE)).orderBy(asc(RE.performedOn));
  const rendus = await returnedGear(
    org,
    regs.map((x) => x.id),
    dbx,
  );
  entries.push(
    csvEntry(
      "registres.csv",
      [
        "Registre",
        "Intitulé",
        "Date",
        "Échéance",
        "Quantité",
        "Taille",
        "Observations",
        "Annulée le",
        "Motif d'annulation",
        "Rendu le",
      ],
      regs.map((x) => [
        mot("registre", x.kind),
        x.title,
        x.performedOn,
        x.nextDueOn,
        x.quantity,
        x.size,
        x.observations,
        iso(x.cancelledAt),
        x.cancelReason,
        rendus.get(x.id),
      ]),
    ),
  );

  const AR = schema.accidentRecords;
  const accidents = await dbx.select().from(AR).where(mine(AR)).orderBy(asc(AR.occurredOn));
  entries.push(
    csvEntry(
      "accidents_benins.csv",
      [
        "N°",
        "Date",
        "Heure",
        "Lieu",
        "Circonstances",
        "Blessure",
        "Soins",
        "Soigné par",
        "Annulé le",
        "Motif d'annulation",
      ],
      accidents.map((x) => [
        String(x.recordNo),
        x.occurredOn,
        x.occurredTime,
        x.place,
        x.circumstances,
        x.injury,
        x.care,
        x.caregiver,
        iso(x.cancelledAt),
        x.cancelReason,
      ]),
    ),
  );

  const NL = schema.salesServerLinks;
  const links = await dbx.select().from(NL).where(mine(NL)).orderBy(asc(NL.serverLabel));
  entries.push(
    csvEntry(
      "noms_de_caisse.csv",
      ["Nom de serveur dans la caisse", "Associé le", "Modifié le"],
      links.map((l) => [l.serverLabel, iso(l.createdAt), iso(l.updatedAt)]),
    ),
  );
  return entries;
}
