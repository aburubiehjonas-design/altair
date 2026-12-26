import { and, asc, desc, eq, or } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, ROLE_LABEL } from "@/lib/auth/permissions";
import { type ZipEntry } from "@/lib/files/zip";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { hasMembershipOutside } from "@/lib/services/account/password-reset";
import { todayParis } from "@/lib/web/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import {
  type PersonalExport,
  type SalarieExporte,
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
import { fichiersExportes, fluxArchive } from "@/lib/services/compliance/privacy-export-salarie-fichiers";
import { avantagesExportes, parcoursExporte } from "@/lib/services/compliance/privacy-export-salarie-parcours";
import {
  contratsExportes,
  paieExportee,
  registresExportes,
  signaturesPlanningExportees,
  tempsExporte,
} from "@/lib/services/compliance/privacy-export-salarie-travail";
import { isUuid, PrivacyError, P } from "@/lib/services/compliance/privacy-commun";

/** Fiche du salarié, numéro de sécurité sociale et IBAN en clair. */
async function ficheExportee({ dbx, org }: SalarieExporte, e: typeof schema.employees.$inferSelect) {
  const { socialSecurityEnc, ibanEnc, ...fiche } = e;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(and(eq(schema.establishments.id, e.establishmentId), eq(schema.establishments.organizationId, org)));
  return json("fiche.json", {
    ...fiche,
    establishment: est?.name ?? null,
    socialSecurityNumber: unseal(socialSecurityEnc),
    iban: unseal(ibanEnc),
  });
}

/** Compte de connexion et journal. `notes` : les précisions du LISEZMOI. */
async function compteExporte({ dbx, org }: SalarieExporte, e: { id: string; userId: string | null }) {
  const entries: ZipEntry[] = [];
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
    // Compte qui sert aussi dans une autre organisation : ses connexions ne regardent pas celle-ci (C13-186), comme à l'écran.
    const ailleurs = await hasMembershipOutside(dbx, e.userId, org);
    if (ailleurs)
      extra.push(
        "compte.json : dernière connexion, double authentification et appareils non joints, car ce compte sert aussi dans une autre organisation ; la personne les obtient elle-même (Mon compte, copie de mes données)",
      );
    const devices = ailleurs
      ? []
      : await dbx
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
              ...(ailleurs ? {} : { derniereConnexion: u.lastLoginAt, doubleAuthentification: !!u.totp }),
              roleDansOrganisation: m ? ROLE_LABEL[m.role] : null,
              membreDepuis: m?.createdAt ?? null,
              ...(ailleurs
                ? {}
                : {
                    appareils: devices.map((d) => ({
                      appareil: d.label,
                      derniereAdresseIp: d.ip,
                      premiereConnexion: d.firstSeenAt,
                      derniereConnexion: d.lastSeenAt,
                    })),
                  }),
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
  return { entries, notes: extra };
}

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
  const q: SalarieExporte = {
    dbx,
    org,
    mine: (t) => and(eq(t.organizationId as never, org), eq(t.employeeId as never, e.id)),
  };
  const compte = await compteExporte(q, e);
  const fichiers = await fichiersExportes(q);
  const entries = [
    await ficheExportee(q, e),
    ...(await contratsExportes(q)),
    ...(await tempsExporte(q)),
    ...(await paieExportee(q)),
    ...(await signaturesPlanningExportees(q)),
    ...(await registresExportes(q)),
    ...(await parcoursExporte(q)),
    ...(await avantagesExportes(q)),
    ...fichiers.lignes,
    ...compte.entries,
    await requestsCsv(ctx, eq(P.employeeId, e.id), dbx),
  ];
  const extra = [
    ...compte.notes,
    "compte.json : e-mail, nom, rôle dans cette organisation, appareils de connexion (jamais le mot de passe ni le secret de double authentification)",
    "compte : les préférences d'affichage, les notifications reçues et les sessions ouvertes ne sont pas jointes",
    "journal.csv : date, action et type d'objet (le contenu avant/après est exclu : il peut concerner des tiers)",
  ];
  entries.unshift(await readme(ctx, dbx, `salarié ${e.firstName} ${e.lastName}`.trim(), EMPLOYEE_EXPORT_TABLES, extra));

  const fileName = `rgpd-salarie-${slug(`${e.firstName}-${e.lastName}`)}-${todayParis()}.zip`;
  const count = entries.length + fichiers.pieces.length;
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
      after: { employeeId: e.id, requestId, files: count, bytes: fichiers.octets },
      ip: opts.ip ?? null,
    });
  });
  return { fileName, entries: fluxArchive(entries, fichiers.pieces), count };
}
