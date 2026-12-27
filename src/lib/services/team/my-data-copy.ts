/**
 * Ce qu'un salarié retrouve de son travail dans « Télécharger mes données » (RGPD art. 15 et 20) : sa fiche, ses contrats, ses horaires
 * publiés, ses pointages, ses absences, ses demandes et la liste de ses documents. Seulement ce que Mon espace lui montre déjà : jamais
 * un horaire non publié, une note de la direction, le nom d'un collègue ni un numéro complet (sécurité sociale, IBAN).
 */
import { and, desc, eq, inArray, isNotNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { open } from "@/lib/auth/secret-box";
import { jourParis } from "@/lib/format/date-heure";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL, type ClockKind } from "@/lib/team/clock";
import { contractKindLabel, mask } from "@/lib/team/hr";
import { absenceLabel } from "@/lib/team/planning";
import { passKindLabel } from "@/lib/team/transport";
import { describeRequest, frDay } from "@/lib/services/team/employee-commun";
import { REQUEST_STATUS_LABEL } from "@/lib/services/team/employee-demandes";
import { fileCategoryLabel } from "@/lib/services/team/employee-fichiers";
import { fmtAmount } from "@/lib/services/team/payroll-deductions";

type Row = (string | null)[];

const PARTIE: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)" };
const POINTAGE: Record<string, string> = { a_valider: "à valider", annule: "annulé" };
const JUSTIFICATIF: Record<string, string> = { a_verifier: "À vérifier", valide: "Validé", refuse: "Refusé" };
const ACOMPTE: Record<string, string> = { demande: "En attente", accepte: "Accepté", refuse: "Refusé" };

const masque = (v: string | null) => {
  if (!v) return "Donnée manquante";
  try {
    return mask(open(v));
  } catch {
    return "Illisible";
  }
};
const periode = (du: string, au: string | null) => (au ? `du ${frDay(du)} au ${frDay(au)}` : `depuis le ${frDay(du)}`);

/**
 * Lignes « rubrique, élément, détail, date » de toutes les fiches reliées au compte, une société après l'autre. Au plus `max` lignes par
 * rubrique, les plus récentes : une rubrique coupée le dit. À appeler dans `withoutTenant` : le compte peut avoir plusieurs employeurs.
 */
export async function copieSalarie(
  userId: string,
  max: number,
  dateHeure: (d: Date) => string,
  dbx: DB = defaultDb,
): Promise<Row[]> {
  const E = schema.employees;
  const fiches = await dbx
    .select({ e: E, org: schema.organizations.name, restaurant: schema.establishments.name })
    .from(E)
    .innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .where(eq(E.userId, userId))
    .orderBy(desc(E.createdAt));
  if (!fiches.length) return [];

  const ids = fiches.map((f) => f.e.id);
  // Avec plusieurs employeurs, chaque ligne dit lequel.
  const chez = new Map(fiches.map((f) => [f.e.id, fiches.length > 1 ? ` · ${f.restaurant}` : ""]));
  const C = schema.employeeContracts,
    H = schema.shifts,
    W = schema.planningWeeks,
    P = schema.clockEvents,
    A = schema.planningAbsences,
    R = schema.absenceRequests,
    D = schema.payrollDeductions,
    T = schema.employeeTransportPasses,
    F = schema.employeeFiles;
  const [contrats, horaires, pointages, absences, demandes, acomptes, titres, fichiers] = await Promise.all([
    dbx.select().from(C).where(inArray(C.employeeId, ids)).orderBy(desc(C.startDate)),
    dbx
      .select({
        id: H.employeeId,
        date: H.date,
        de: H.startTime,
        a: H.endTime,
        pause: H.breakMinutes,
        lieu: schema.establishments.name,
      })
      .from(H)
      .innerJoin(
        W,
        and(
          eq(W.establishmentId, H.establishmentId),
          eq(W.weekStart, sql`date_trunc('week', ${H.date}::timestamp)::date`),
          isNotNull(W.publishedAt),
          or(sql`${W.publishedTeams} IS NULL`, sql`${H.team} = ANY(${W.publishedTeams})`),
        ),
      )
      .innerJoin(schema.establishments, eq(schema.establishments.id, H.establishmentId))
      .where(inArray(H.employeeId, ids))
      .orderBy(desc(H.date), desc(H.startTime))
      .limit(max + 1),
    dbx
      .select({ id: P.employeeId, kind: P.kind, at: P.at, source: P.source, status: P.status })
      .from(P)
      .where(inArray(P.employeeId, ids))
      .orderBy(desc(P.at))
      .limit(max + 1),
    dbx
      .select({ id: A.employeeId, date: A.date, kind: A.kind, part: A.part })
      .from(A)
      .where(and(inArray(A.employeeId, ids), lt(A.date, jourParis())))
      .orderBy(desc(A.date))
      .limit(max + 1),
    dbx.select().from(R).where(inArray(R.employeeId, ids)).orderBy(desc(R.createdAt)),
    dbx
      .select()
      .from(D)
      .where(and(inArray(D.employeeId, ids), eq(D.kind, "acompte")))
      .orderBy(desc(D.createdAt)),
    dbx.select().from(T).where(inArray(T.employeeId, ids)).orderBy(desc(T.coverStart)),
    dbx
      .select({ id: F.employeeId, category: F.category, title: F.title, at: F.createdAt })
      .from(F)
      .where(and(inArray(F.employeeId, ids), ne(F.visibleToEmployee, false)))
      .orderBy(desc(F.createdAt)),
  ]);
  const coupe = (rubrique: string, n: number): Row[] =>
    n > max
      ? [[rubrique, `Seules les ${max.toLocaleString("fr-FR")} lignes les plus récentes sont reprises`, null, null]]
      : [];

  return [
    ...fiches.flatMap(({ e, org, restaurant }): Row[] => {
      const champ = (label: string, v: string | null): Row => [
        "Ma fiche",
        label + chez.get(e.id),
        v || "Donnée manquante",
        null,
      ];
      return [
        ["Ma fiche", restaurant, org, null],
        champ("Prénom et nom", `${e.firstName} ${e.lastName}`.trim()),
        champ("Date de naissance", e.birthDate && frDay(e.birthDate)),
        champ("E-mail", e.email),
        champ("Téléphone", e.phone),
        champ("Adresse", [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")),
        champ("Personne à prévenir", [e.emergencyContact, e.emergencyPhone].filter(Boolean).join(", ")),
        champ("Numéro de sécurité sociale", masque(e.socialSecurityEnc)),
        champ("IBAN", masque(e.ibanEnc)),
      ];
    }),
    ...contrats.map((c): Row => [
      "Mon contrat",
      `${contractKindLabel(c.kind)}, ${c.position}${chez.get(c.employeeId)}`,
      c.weeklyHours ? `${c.weeklyHours.replace(/\.?0+$/, "").replace(".", ",")} h par semaine` : null,
      periode(c.startDate, c.endDate),
    ]),
    ...horaires
      .slice(0, max)
      .map((h): Row => [
        "Mon horaire publié",
        `${h.de} à ${h.a}${h.pause ? `, pause ${h.pause} min` : ""}`,
        h.lieu,
        frDay(h.date),
      ]),
    ...coupe("Mon horaire publié", horaires.length),
    ...pointages
      .slice(0, max)
      .map((p): Row => [
        "Mon pointage",
        CLOCK_KIND_LABEL[p.kind as ClockKind] + chez.get(p.id),
        [CLOCK_SOURCE_LABEL[p.source], POINTAGE[p.status]].filter(Boolean).join(", "),
        dateHeure(p.at),
      ]),
    ...coupe("Mon pointage", pointages.length),
    ...absences
      .slice(0, max)
      .map((a): Row => [
        "Mon absence",
        `${absenceLabel(a.kind)}${PARTIE[a.part] ?? ""}${chez.get(a.id)}`,
        null,
        frDay(a.date),
      ]),
    ...coupe("Mon absence", absences.length),
    ...demandes.map((r): Row => [
      "Ma demande d'absence",
      describeRequest(r) + chez.get(r.employeeId),
      [REQUEST_STATUS_LABEL[r.status], r.comment].filter(Boolean).join(" : "),
      dateHeure(r.createdAt),
    ]),
    ...acomptes.map((d): Row => [
      "Mon acompte",
      fmtAmount(d.amount) + chez.get(d.employeeId),
      d.paidOn ? `Versé le ${frDay(d.paidOn)}` : (ACOMPTE[d.status] ?? null),
      dateHeure(d.createdAt),
    ]),
    ...titres.map((t): Row => [
      "Mon titre de transport",
      `${passKindLabel(t.kind)}, ${fmtAmount(t.amount)}${chez.get(t.employeeId)}`,
      JUSTIFICATIF[t.review] ?? null,
      periode(t.coverStart, t.coverEnd),
    ]),
    ...fichiers.map((f): Row => [
      "Mon document",
      f.title + chez.get(f.id),
      `${fileCategoryLabel(f.category)}, à télécharger dans Documents`,
      dateHeure(f.at),
    ]),
    [
      "Mon dossier",
      "Le reste de votre dossier",
      "Votre employeur garde les autres pièces : demandez-lui une copie, il a un mois pour répondre",
      null,
    ],
  ];
}
