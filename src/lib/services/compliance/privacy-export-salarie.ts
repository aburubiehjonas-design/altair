import { extensionSure } from "@/lib/files/nom-fichier";
import { pieceOuAvis } from "@/lib/files/piece-illisible";
import { openFileData } from "@/lib/team/file-crypt";
import { and, eq, asc, sql, or, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, ROLE_LABEL } from "@/lib/auth/permissions";
import { type ZipEntry, safeZipName } from "@/lib/files/zip";
import { fileCategoryLabel } from "@/lib/services/team/employee-fichiers";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { MAX_ZIP_BYTES } from "@/lib/services/finance/business-docs";
import { todayParis } from "@/lib/web/scope";
import { markOf } from "@/lib/administratif/sales-steps";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import {
  type PersonalExport,
  checkRequest,
  json,
  unseal,
  csvEntry,
  iso,
  JOURNAL_MAX,
  requestsCsv,
  readme,
  EMPLOYEE_EXPORT_TABLES,
  slug,
} from "@/lib/services/compliance/privacy-export-commun";
import { isUuid, PrivacyError, PrivacyExportTooLargeError, P } from "@/lib/services/compliance/privacy-commun";

/**
 * Export RGPD d'un salarié : toutes SES données dans l'organisation (fiche avec NIR et IBAN déchiffrés, contrats, planning,
 * absences, pointages, fichiers, signatures, compte, journal de ses actions). Réservé à privacy.manage
 * ET team.sensitive ; tracé (audit + file_downloads). Jamais d'empreinte de mot de passe, de code PIN ou de jeton.
 */
export async function exportEmployeeData(
  ctx: AccessContext,
  employeeId: string,
  opts: { requestId?: string | null; ip?: string | null } = {},
  dbx: DB = defaultDb,
): Promise<PersonalExport> {
  assertPermission(ctx, "privacy.manage");
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(employeeId)) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
  const org = ctx.organizationId;
  const E = schema.employees;
  const [e] = await dbx
    .select()
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, org)));
  if (!e) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const requestId = await checkRequest(ctx, opts.requestId, { employeeId: e.id }, dbx);
  const mine = <T extends { organizationId: unknown; employeeId: unknown }>(t: T) =>
    and(eq(t.organizationId as never, org), eq(t.employeeId as never, e.id));
  const entries: ZipEntry[] = [];

  const { socialSecurityEnc, ibanEnc, ...fiche } = e;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(and(eq(schema.establishments.id, e.establishmentId), eq(schema.establishments.organizationId, org)));
  entries.push(
    json("fiche.json", {
      ...fiche,
      establishment: est?.name ?? null,
      socialSecurityNumber: unseal(socialSecurityEnc),
      iban: unseal(ibanEnc),
    }),
  );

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
        c.kind,
        c.position,
        c.level,
        c.step,
        c.category,
        c.weeklyHours,
        c.hourlyRateGross,
        c.monthlyGross,
        c.trialEndDate,
        c.endReason,
        c.dpaeStatus,
        c.dpaeDeclaredOn,
        c.dpaeReference,
      ]),
    ),
  );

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
        ...abs.map((a) => ["planning", a.date, a.date, a.kind, a.part, "", "", "", iso(a.createdAt)]),
        ...reqs.map((r) => [
          "demande",
          r.startDate,
          r.endDate,
          r.kind,
          r.part,
          r.status,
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
      adj.map((a) => [a.counter, a.effectiveDate, a.amount, a.reason, iso(a.createdAt)]),
    ),
  );

  const K = schema.clockEvents;
  const clocks = await dbx.select().from(K).where(mine(K)).orderBy(asc(K.at));
  entries.push(
    csvEntry(
      "pointages.csv",
      ["Journée", "Heure", "Type", "Source", "Statut", "Motif", "Motif d'annulation"],
      clocks.map((k) => [k.day, iso(k.at), k.kind, k.source, k.status, k.reason, k.cancelReason]),
    ),
  );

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
        d.kind,
        d.monthFrom,
        d.monthTo,
        d.amount,
        d.status,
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
      bank.map((b) => [b.kind, String(b.year), b.effectiveDate, String(b.minutes), b.reason, iso(b.createdAt)]),
    ),
  );
  const PS = schema.planningSignatures;
  const weekSigs = await dbx.select().from(PS).where(mine(PS)).orderBy(asc(PS.weekStart));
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
        ...weekSigs.map((x) => [x.period, x.weekStart, x.periodEnd, x.contentHash, iso(x.signedAt), x.ip, x.userAgent]),
      ],
    ),
  );
  const PR = schema.planningSignatureRequests;
  const sent = await dbx.select().from(PR).where(mine(PR)).orderBy(asc(PR.periodStart));
  entries.push(
    csvEntry(
      "signatures_planning_envois.csv",
      ["Période", "Du", "Au", "Premier envoi", "Dernier envoi", "Envois"],
      sent.map((x) => [x.period, x.periodStart, x.periodEnd, iso(x.firstSentAt), iso(x.sentAt), x.sends]),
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

  const RE = schema.registerEntries;
  const regs = await dbx.select().from(RE).where(mine(RE)).orderBy(asc(RE.performedOn));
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
      ],
      regs.map((x) => [
        x.kind,
        x.title,
        x.performedOn,
        x.nextDueOn,
        x.quantity,
        x.size,
        x.observations,
        iso(x.cancelledAt),
        x.cancelReason,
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

  // Développement de l'équipe (v0.161).
  const CA = schema.candidates;
  const cand = await dbx.select().from(CA).where(mine(CA)).orderBy(asc(CA.createdAt));
  entries.push(
    csvEntry(
      "candidature.csv",
      ["Reçue le", "Source", "Étape", "Entretien", "Appréciation", "Notes"],
      cand.map((c) => [iso(c.createdAt), c.source, c.stage, iso(c.interviewAt), c.rating, c.notes]),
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
        t.category,
        t.provider,
        t.status,
        t.plannedOn,
        t.doneOn,
        t.validUntil,
        t.hours,
        t.fundedBy,
      ]),
    ),
  );
  const RV = schema.employeeReviews;
  const rvs = await dbx.select().from(RV).where(mine(RV)).orderBy(asc(RV.createdAt));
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
        r.kind,
        r.status,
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
  const SM = schema.staffMeals;
  const meals = await dbx.select().from(SM).where(mine(SM)).orderBy(asc(SM.mealDate));
  entries.push(
    csvEntry(
      "repas_personnel.csv",
      ["Date", "Service", "Plat", "Portions", "Prix", "Payé (€)", "Valeur du repas (€)", "Annulé le", "Motif"],
      meals.map((m) => [
        m.mealDate,
        m.service,
        m.dishLabel,
        m.portions,
        m.pricing,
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
      avail.map((x) => [x.weekday, x.status, x.fromTime, x.toTime, x.note]),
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
        x.kind,
        x.insurer,
        x.employerShare,
        x.employeeShare,
        x.dispenseReason,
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
      tr.map((x) => [x.kind, x.label, x.monthlyAmount, x.startDate, x.endDate]),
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
        x.kind,
        x.operator,
        x.amount,
        x.coverStart,
        x.coverEnd,
        x.employerRatePct,
        x.review,
        x.refusalReason,
        x.source,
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
      asks.map((x) => [x.month, x.reason, x.sentAt.toISOString(), x.answer, x.answeredAt?.toISOString() ?? null]),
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

  // Fichiers et PDF : métadonnées seulement ici (taille comprise) ; le contenu est lu un par un pendant l'envoi.
  const F = schema.employeeFiles;
  const files = await dbx
    .select({
      id: F.id,
      category: F.category,
      title: F.title,
      period: F.period,
      fileName: F.fileName,
      mime: F.mime,
      size: F.size,
      visibleToEmployee: F.visibleToEmployee,
      createdAt: F.createdAt,
      sha256: F.sha256,
    })
    .from(F)
    .where(mine(F))
    .orderBy(asc(F.createdAt));
  const G = schema.signatureRequests;
  const sigs = await dbx
    .select({
      id: G.id,
      title: G.title,
      kind: G.kind,
      status: G.status,
      signerEmail: G.signerEmail,
      createdAt: G.createdAt,
      signedAt: G.signedAt,
      signedName: G.signedName,
      documentSha256: G.documentSha256,
      signedSha256: G.signedSha256,
      events: G.events,
      docSize: sql<number>`octet_length(${G.documentPdf})`.mapWith(Number),
      signedSize: sql<number | null>`octet_length(${G.signedPdf})`.mapWith(Number),
    })
    .from(G)
    .where(mine(G))
    .orderBy(asc(G.createdAt));
  const total = files.reduce((a, f) => a + f.size, 0) + sigs.reduce((a, g) => a + g.docSize + (g.signedSize ?? 0), 0);
  if (total > MAX_ZIP_BYTES)
    throw new PrivacyExportTooLargeError(
      "Export trop volumineux (plus de 200 Mo de fichiers) : il n'a pas été préparé. Voir les problèmes connus (K-133).",
    );
  type Blob = { name: string; kind: "file" | "doc" | "signed"; id: string };
  const blobs: Blob[] = [];
  const used = new Set<string>();
  const fileRows: (string | number | null)[][] = [];
  for (const f of files) {
    const path = safeZipName(
      ["fichiers", `${todayParis(f.createdAt)} ${f.title}${extensionSure(f.fileName, f.mime)}`],
      used,
    );
    blobs.push({ name: path, kind: "file", id: f.id });
    fileRows.push([
      path,
      fileCategoryLabel(f.category),
      f.title,
      f.period,
      f.size,
      f.visibleToEmployee ? "oui" : "non",
      iso(f.createdAt),
      f.sha256,
    ]);
  }
  entries.push(
    csvEntry(
      "fichiers.csv",
      ["Fichier", "Catégorie", "Titre", "Mois", "Taille (octets)", "Visible par le salarié", "Déposé le", "SHA-256"],
      fileRows,
    ),
  );

  const sigRows: (string | number | null)[][] = [];
  for (const g of sigs) {
    const base = `${todayParis(g.createdAt)} ${g.title}`;
    const doc = safeZipName(["signatures", `${base} (envoyé).pdf`], used);
    blobs.push({ name: doc, kind: "doc", id: g.id });
    let signed: string | null = null;
    if (g.signedSize !== null) {
      signed = safeZipName(["signatures", `${base} (signé).pdf`], used);
      blobs.push({ name: signed, kind: "signed", id: g.id });
    }
    sigRows.push([
      g.title,
      g.kind,
      g.status,
      g.signerEmail,
      iso(g.createdAt),
      iso(g.signedAt),
      g.signedName,
      g.documentSha256,
      g.signedSha256,
      doc,
      signed,
      JSON.stringify(g.events),
    ]);
  }
  entries.push(
    csvEntry(
      "signatures.csv",
      [
        "Titre",
        "Type",
        "Statut",
        "E-mail du signataire",
        "Envoyé le",
        "Signé le",
        "Nom saisi",
        "SHA-256 envoyé",
        "SHA-256 signé",
        "Fichier envoyé",
        "Fichier signé",
        "Journal de preuve",
      ],
      sigRows,
    ),
  );

  const extra: string[] = [];
  let journalCount = 0;
  if (e.userId) {
    const [u] = await dbx
      .select({
        email: schema.users.email,
        name: schema.users.displayName,
        createdAt: schema.users.createdAt,
        lastLoginAt: schema.users.lastLoginAt,
        totp: schema.users.totpEnabledAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, e.userId));
    const [m] = await dbx
      .select({ role: schema.memberships.role, createdAt: schema.memberships.createdAt })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId), eq(schema.memberships.organizationId, org)));
    // Appareils connus (adresse IP comprise) : ils sont conservés 12 mois, donc remis à la personne (audit du 23/12/2026).
    const KD = schema.knownDevices;
    const devices = await dbx
      .select({ label: KD.label, ip: KD.lastIp, firstSeenAt: KD.firstSeenAt, lastSeenAt: KD.lastSeenAt })
      .from(KD)
      .where(eq(KD.userId, e.userId))
      .orderBy(asc(KD.firstSeenAt));
    entries.push(
      json(
        "compte.json",
        u
          ? {
              email: u.email,
              nom: u.name,
              creeLe: u.createdAt,
              derniereConnexion: u.lastLoginAt,
              doubleAuthentification: !!u.totp,
              roleDansOrganisation: m ? ROLE_LABEL[m.role] : null,
              membreDepuis: m?.createdAt ?? null,
              appareils: devices.map((d) => ({
                appareil: d.label,
                derniereAdresseIp: d.ip,
                premiereConnexion: d.firstSeenAt,
                derniereConnexion: d.lastSeenAt,
              })),
            }
          : null,
      ),
    );
    // Journal : actions de la personne et actions sur sa fiche, SANS le contenu avant/après (données de tiers possibles).
    const L = schema.auditLog;
    const logs = await dbx
      .select({ at: L.createdAt, action: L.action, entityType: L.entityType, userId: L.userId })
      .from(L)
      .where(
        and(
          eq(L.organizationId, org),
          or(eq(L.userId, e.userId), and(eq(L.entityType, "employee"), eq(L.entityId, e.id))),
        ),
      )
      .orderBy(desc(L.createdAt))
      .limit(JOURNAL_MAX);
    journalCount = logs.length;
    entries.push(
      csvEntry(
        "journal.csv",
        ["Date", "Action", "Objet", "Faite par la personne"],
        logs.map((l) => [iso(l.at), l.action, l.entityType, l.userId === e.userId ? "oui" : "non"]),
      ),
    );
  } else {
    extra.push("compte : aucun compte ALTAIR relié à cette fiche");
    const L = schema.auditLog;
    const logs = await dbx
      .select({ at: L.createdAt, action: L.action, entityType: L.entityType })
      .from(L)
      .where(and(eq(L.organizationId, org), eq(L.entityType, "employee"), eq(L.entityId, e.id)))
      .orderBy(desc(L.createdAt))
      .limit(JOURNAL_MAX);
    journalCount = logs.length;
    entries.push(
      csvEntry(
        "journal.csv",
        ["Date", "Action", "Objet", "Faite par la personne"],
        logs.map((l) => [iso(l.at), l.action, l.entityType, "non"]),
      ),
    );
  }
  if (journalCount === JOURNAL_MAX)
    extra.push(
      `journal.csv : seulement les ${JOURNAL_MAX.toLocaleString("fr-FR")} actions les plus récentes ; demandez les précédentes si la personne les réclame`,
    );
  entries.push(await requestsCsv(ctx, eq(P.employeeId, e.id), dbx));
  extra.push(
    "compte.json : e-mail, nom, rôle dans cette organisation, appareils de connexion (jamais le mot de passe ni le secret de double authentification)",
    "journal.csv : date, action et type d'objet (le contenu avant/après est exclu : il peut concerner des tiers)",
  );
  entries.unshift(await readme(ctx, dbx, `salarié ${e.firstName} ${e.lastName}`.trim(), EMPLOYEE_EXPORT_TABLES, extra));

  const fileName = `rgpd-salarie-${slug(`${e.firstName}-${e.lastName}`)}-${todayParis()}.zip`;
  const count = entries.length + blobs.length;
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.fileDownloads).values({
      organizationId: org,
      userId: lecteurReel(ctx),
      source: "privacy_export",
      entityId: e.id,
      fileName,
      sensitivity: "restreint",
      disposition: "zip",
      ip: opts.ip ?? null,
    });
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "privacy.export_employee",
      entityType: "employee",
      entityId: e.id,
      after: { employeeId: e.id, requestId, files: count, bytes: total },
      ip: opts.ip ?? null,
    });
  });
  async function* stream(): AsyncGenerator<ZipEntry> {
    yield* entries;
    for (const b of blobs) {
      // Relu avec l'organisation ET le salarié : un identifiant ne sort jamais d'un autre dossier.
      let data: Buffer | null | undefined;
      if (b.kind === "file")
        data = (
          await dbx
            .select({ data: F.data })
            .from(F)
            .where(and(eq(F.id, b.id), mine(F)))
        )[0]?.data;
      if (b.kind !== "file") {
        const [g] = await dbx
          .select({ doc: G.documentPdf, signed: G.signedPdf })
          .from(G)
          .where(and(eq(G.id, b.id), mine(G)));
        data = b.kind === "doc" ? g?.doc : g?.signed;
      }
      const piece = await pieceOuAvis(b.name, () => data && openFileData(data));
      if (piece) yield piece;
    }
  }
  return { fileName, entries: stream(), count };
}
