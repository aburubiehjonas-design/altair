/**
 * Export complet des données d'un compte (AUTONOMIE-001, v0.416) : un ZIP avec un fichier CSV par sorte de donnée et tous les
 * fichiers (photos, PDF, signatures), pour partir avec ses données (portabilité RGPD art. 20), archiver avant une suppression
 * (REG-013) ou fermer son compte (AUTONOMIE-004).
 *
 * - Réservé au propriétaire avec accès à tous les établissements (comme la suppression : structure-deletion-rights.ts).
 *   Tout le compte est exporté, tous établissements confondus : pas de filtre par établissement (requireEstablishment sans objet).
 * - Les tables sont lues dans le catalogue PostgreSQL (colonne organization_id) : une table ajoutée plus tard est exportée
 *   sans modifier ce fichier. Filtre organization_id explicite, en plus de l'isolation RLS de la session.
 * - Jamais exportés : sessions, invitations, abonnements push, et toute colonne de secret (mot de passe, jeton, code, clé
 *   chiffrée). Exception : l'IBAN et le n° de sécurité sociale des salariés, déchiffrés (ce sont les données du restaurant).
 *   Les textes scellés (registre des accidents bénins, allergies) sortent en clair aussi : les tables sont lues sans passer
 *   par Drizzle, et sans la clé d'ALTAIR l'archive serait illisible, alors que ce registre se garde 5 ans (C06-133).
 * - Valeurs telles qu'en base (texte PostgreSQL, aucun flottant) ; nombres décimaux avec une virgule ; CSV « ; » en UTF-8.
 * - Archive produite en flux (src/lib/files/zip.ts) : chaque fichier est lu au moment de l'ajouter.
 * - Chaque export est tracé au journal d'audit avant le premier octet. Le journal des téléchargements (source
 *   « organization_export ») n'est écrit qu'une fois l'archive lue jusqu'au bout : c'est lui qui prouve que l'archive a été
 *   prise avant une suppression ou une fermeture (hasRecentExport), un téléchargement coupé n'autorise rien (C07-029).
 */
import { extensionSure } from "@/lib/files/nom-fichier";
import { lirePreuve, preuveDeTable } from "@/lib/services/team/preuves-pointage";
import { FILE_SEAL_MAGIC, isSealedFile, openFileData } from "@/lib/team/file-crypt";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, ROLE_LABEL, type AccessContext, type Role } from "@/lib/auth/permissions";
import { assertNotAssistance, lecteurReel } from "@/lib/services/core/assistance-guard";
import { open } from "@/lib/auth/secret-box";
import { SEALED_TEXT_COLUMNS, openText } from "@/lib/db/sealed-text";
import { csvCell, csvTable } from "@/lib/web/csv";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { todayParis } from "@/lib/web/scope";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { safetyArchiveFiles } from "@/lib/services/account/export-securite";
import { writeAudit } from "@/lib/services/core/audit";
import { columnLabel } from "@/lib/compliance/journal-fields";
import { tableLabel } from "@/lib/services/account/establishment-deletion";
import { assertCanDeleteStructure, fullScope } from "@/lib/services/account/structure-deletion-rights";
import { NotFoundError } from "@/lib/errors";

/**
 * Tables jamais exportées : connexions, invitations, abonnements et témoins techniques (aucune donnée du restaurant).
 * Les morceaux de vidéo sortent recollés, un fichier par vidéo (`videos`).
 */
const SKIP_TABLES = new Set([
  "sessions",
  "account_invites",
  "push_subscriptions",
  "change_marks",
  "social_video_parts",
]);
/** Colonnes de secret, jamais exportées (mot de passe, jeton, code, clé chiffrée). */
const SECRET_COLUMN = /(password|secret|totp|token)|_enc$|(pin|code)_hash$/;
/** Colonnes chiffrées rendues en clair : données des salariés utiles au restaurant (paie, déclarations). */
const DECRYPT: Record<string, Record<string, string>> = {
  employees: { iban_enc: "iban", social_security_enc: "numero_securite_sociale" },
};

const SEALED_TEXT = new Set(SEALED_TEXT_COLUMNS.map((x) => `${x.table}.${x.column}`));

interface Col {
  name: string;
  udt: string;
}
interface Table {
  name: string;
  cols: Col[];
  pk: string | null;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Extension d'un fichier d'après ses premiers octets (hexadécimal). */
export function extensionFromHeader(hex: string): string {
  const h = hex.toLowerCase();
  if (h.startsWith("25504446")) return "pdf";
  if (h.startsWith("89504e47")) return "png";
  if (h.startsWith("ffd8ff")) return "jpg";
  if (h.startsWith("47494638")) return "gif";
  if (h.startsWith("52494646") && h.slice(16, 24) === "57454250") return "webp";
  if (h.slice(8, 16) === "66747970")
    return h.slice(16, 24) === "68656963" || h.slice(16, 24) === "68656978" ? "heic" : "mp4";
  if (h.startsWith("504b0304")) return "zip";
  if (h.startsWith("3c737667") || h.startsWith("3c3f786d")) return "svg";
  return "bin";
}

/** Fichier rangé dans le dossier (C12-010) : la base n'en garde que la sorte. */
const extensionFromMime = (mime: string) =>
  ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" })[mime] ?? "bin";

/** Début d'une pièce chiffrée dans la base (file-crypt.ts), en hexadécimal : ses premiers octets ne disent pas son format. */
const SEALED_HEADER = FILE_SEAL_MAGIC.subarray(0, 12).toString("hex");

/** Extension d'un fichier exporté : ses premiers octets, sinon (pièce chiffrée) le nom d'origine gardé sur la même ligne. */
export function exportedExtension(header: string, fileName: string | null | undefined, mime?: string | null): string {
  if (header.toLowerCase() !== SEALED_HEADER) return extensionFromHeader(header);
  return extensionSure(fileName, mime).slice(1) || "bin";
}

async function loadTables(dbx: DB): Promise<Table[]> {
  const cols = (
    await dbx.execute(sql`
    SELECT c.table_name AS t, c.column_name AS c, c.udt_name AS u
    FROM information_schema.columns c JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND c.table_name IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id')
    ORDER BY c.table_name, c.ordinal_position`)
  ).rows as { t: string; c: string; u: string }[];
  const pks = (
    await dbx.execute(sql`
    SELECT c.relname AS t, a.attname AS c FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indisprimary AND c.relnamespace = 'public'::regnamespace AND array_length(i.indkey::int2[], 1) = 1`)
  ).rows as { t: string; c: string }[];
  const pk = new Map(pks.map((p) => [p.t, p.c]));
  const by = new Map<string, Col[]>();
  for (const r of cols) by.set(r.t, [...(by.get(r.t) ?? []), { name: r.c, udt: r.u }]);
  return [...by]
    .filter(([t]) => !SKIP_TABLES.has(t) && t !== "organizations")
    .map(([name, c]) => ({
      name,
      pk: pk.get(name) ?? null,
      cols: c.filter((x) => DECRYPT[name]?.[x.name] || !SECRET_COLUMN.test(x.name)),
    }));
}

/** Chemin lisible du CSV d'une table : « Thème/Libellé.csv », ou « Autres données/nom_technique.csv ». */
function csvPath(table: string) {
  const l = tableLabel(table);
  return l ? [l.group, `${l.label}.csv`] : ["Autres données", `${table}.csv`];
}

/** Lignes lues par paquet (PERF-04) : la mémoire ne dépend plus de la taille de la plus grosse table (journal d'audit). */
const EXPORT_PAGE = 2000;

/**
 * CSV d'une table en flux (PERF-04, audit performance du 19/12/2026) : lu par paquets de EXPORT_PAGE lignes dans l'ordre de
 * la clé, chaque paquet converti et compressé avant de lire le suivant. Avant : toute la table en mémoire, puis le CSV
 * entier, puis ses octets (export complet +450 Mo sur 3 ans d'historique). `files` se remplit pendant la lecture du CSV :
 * l'archive le lit en entier avant de passer aux fichiers.
 */
async function tableEntries(
  dbx: DB,
  orgId: string,
  t: Table,
  used: Set<string>,
): Promise<{ csv: ZipEntry | null; files: { path: string; col: string; key: string }[] }> {
  const select = t.cols
    .map((c) =>
      c.udt === "bytea"
        ? `CASE WHEN ${q(c.name)} IS NULL THEN NULL ELSE encode(substring(${q(c.name)} from 1 for 12), 'hex') END AS ${q(c.name)}`
        : `${q(c.name)}::text AS ${q(c.name)}`,
    )
    .join(", ");
  // Tri sur la colonne de la table, nommée en entier (C07-034) : seule, elle désignait la colonne convertie en texte, donc
  // toute la table relue et triée à chaque paquet, et un ordre faux pour une clé numérique (« 10 » avant « 9 »).
  const page = async (after: string | null) =>
    (
      await dbx.execute(
        t.pk
          ? sql`SELECT ${sql.raw(select)} FROM ${sql.raw(q(t.name))} WHERE organization_id = ${orgId}::uuid${after === null ? sql`` : sql` AND ${sql.raw(q(t.pk))} > ${after}`} ORDER BY ${sql.raw(`${q(t.name)}.${q(t.pk)}`)} LIMIT ${EXPORT_PAGE}`
          : sql`SELECT ${sql.raw(select)} FROM ${sql.raw(q(t.name))} WHERE organization_id = ${orgId}::uuid`,
      )
    ).rows as Record<string, string | null>[];
  const first = await page(null);
  if (!first.length) return { csv: null, files: [] };
  const files: { path: string; col: string; key: string }[] = [];
  const folder = tableLabel(t.name)?.label ?? t.name;
  const head = t.cols.map((c) => DECRYPT[t.name]?.[c.name] ?? columnLabel(c.name));
  const cells = (r: Record<string, string | null>) =>
    t.cols.map((c) => {
      const v = r[c.name];
      if (v === null || v === undefined) return null;
      if (DECRYPT[t.name]?.[c.name]) {
        try {
          return open(v);
        } catch {
          return "illisible (clé de chiffrement)";
        }
      }
      if (SEALED_TEXT.has(`${t.name}.${c.name}`)) return openText(v);
      if (c.udt === "bytea") {
        const key = t.pk ? r[t.pk] : null;
        if (!key) return "fichier non exporté";
        const path = safeZipName(
          [
            "Fichiers",
            folder,
            `${key.slice(0, 36)}-${c.name}.${v === "" && r.mime ? extensionFromMime(r.mime) : exportedExtension(v, r.file_name, r.mime)}`,
          ],
          used,
        );
        files.push({ path, col: c.name, key });
        return path;
      }
      return c.udt === "numeric" ? v.replace(".", ",") : v;
    });
  const enc = new TextEncoder();
  async function* parts(): AsyncGenerator<Uint8Array> {
    let rows = first;
    // En-tête seul (avec BOM) puis chaque paquet précédé d'un saut de ligne : même fichier que csvTable(head, toutes).
    yield enc.encode(csvTable(head, []));
    for (;;) {
      yield enc.encode(rows.map((r) => "\r\n" + cells(r).map(csvCell).join(";")).join(""));
      if (!t.pk || rows.length < EXPORT_PAGE) return;
      rows = await page(rows.at(-1)![t.pk]!);
      if (!rows.length) return;
    }
  }
  return { csv: { name: safeZipName(csvPath(t.name), used), parts: parts(), compress: true }, files };
}

/** Vidéos des réseaux sociaux, morceaux remis bout à bout, un seul en mémoire à la fois (C07-246 : elles manquaient). */
async function* videos(dbx: DB, orgId: string, used: Set<string>): AsyncGenerator<ZipEntry> {
  const V = schema.socialVideos,
    P = schema.socialVideoParts;
  const list = await dbx
    .select({ id: V.id, fileName: V.fileName, mime: V.mime })
    .from(V)
    .where(and(eq(V.organizationId, orgId), eq(V.status, "pret")))
    .orderBy(asc(V.createdAt));
  for (const v of list) {
    async function* parts(): AsyncGenerator<Uint8Array> {
      for (let idx = -1; ;) {
        const [p] = await dbx
          .select({ idx: P.idx, data: P.data })
          .from(P)
          .where(and(eq(P.organizationId, orgId), eq(P.videoId, v.id), gt(P.idx, idx)))
          .orderBy(asc(P.idx))
          .limit(1);
        if (!p) return;
        idx = p.idx;
        yield new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength);
      }
    }
    const ext = extensionSure(v.fileName, v.mime).slice(1) || "mp4";
    yield { name: safeZipName(["Fichiers", "vidéos", `${v.id}.${ext}`], used), parts: parts() };
  }
}

async function* entries(
  dbx: DB,
  ctx: AccessContext,
  intro: ZipEntry[],
  onComplete: () => Promise<void>,
): AsyncGenerator<ZipEntry> {
  const orgId = ctx.organizationId;
  for (const e of intro) yield e;
  const unreadable: string[] = [];
  const used = new Set<string>(intro.map((e) => e.name.toLowerCase()));
  for (const t of await loadTables(dbx)) {
    const { csv, files } = await tableEntries(dbx, orgId, t, used);
    if (!csv) continue;
    yield csv;
    for (const f of files) {
      const [row] = (
        await dbx.execute(
          // Clé comparée dans son propre type (C10-021) : convertie en texte, toute la table était relue pour chaque fichier.
          sql`SELECT ${sql.raw(q(f.col))} AS b FROM ${sql.raw(q(t.name))} WHERE organization_id = ${orgId}::uuid AND ${sql.raw(q(t.pk!))} = ${f.key}`,
        )
      ).rows as { b: Buffer | null }[];
      if (!row?.b) continue;
      // Pièces des salariés chiffrées dans la base (A-06, N-06) : l'archive les rend lisibles.
      // Une pièce illisible (clé changée, contenu abîmé) est signalée à la fin, sans priver du reste de l'archive (C07-030).
      let plain: Buffer;
      try {
        const preuve = row.b.length ? null : preuveDeTable(t.name);
        if (preuve) {
          const bytes = await lirePreuve(preuve, orgId, f.key, row.b);
          if (!bytes) throw new Error("fichier absent du dossier");
          yield { name: f.path, bytes: new Uint8Array(bytes) };
          continue;
        }
        plain = isSealedFile(row.b) ? openFileData(row.b) : row.b;
      } catch (e) {
        console.error("[export complet] pièce illisible", t.name, f.key, e);
        unreadable.push(f.path);
        continue;
      }
      yield { name: f.path, bytes: new Uint8Array(plain.buffer, plain.byteOffset, plain.byteLength) };
    }
  }
  yield* videos(dbx, orgId, used);
  // Droit vérifié plus haut (assertCanDeleteStructure) : l'archive est celle du propriétaire, tous établissements.
  for (const f of await safetyArchiveFiles({ ...fullScope(ctx), role: "owner" }, dbx)) {
    const name = safeZipName(f.path, used);
    try {
      yield { name, bytes: await f.pdf() };
    } catch (e) {
      console.error("[export complet] registre non produit", name, e);
      unreadable.push(name);
    }
  }
  if (unreadable.length)
    yield {
      name: "FICHIERS-ILLISIBLES.txt",
      compress: true,
      bytes: new TextEncoder().encode(
        `Ces fichiers n'ont pas pu être relus et manquent dans l'archive :\n\n${unreadable.join("\n")}\n`,
      ),
    };
  await onComplete();
}

const README = (org: string, date: string) => `Export complet ALTAIR, compte « ${org} », le ${date}.

- Un fichier CSV par sorte de donnée, rangé par thème (séparateur « ; », UTF-8, s'ouvre dans Excel ou LibreOffice).
- Le dossier « Fichiers » contient les photos, PDF et signatures ; la colonne du CSV indique le chemin de chacun.
- Le dossier « Registres de sécurité » contient, en PDF, chaque version publiée du document unique, le registre de sécurité,
  celui des accidents bénins et la fiche des équipements remis aux salariés.
- Les titres de colonnes courants sont en français, suivis du nom d'origine entre parenthèses (utile pour reprendre les
  données ailleurs). Les colonnes plus techniques gardent seulement leur nom d'origine.
- Les dates sont en temps universel (UTC). Les montants gardent tous leurs chiffres, avec une virgule.
- Pour reprendre ces données dans ALTAIR : « Équipe et paie/salariés.csv » se dépose dans Équipe › Importer son équipe,
  « Achats et factures/fournisseurs.csv » dans Fournisseurs › Importer. Les fiches archivées ne sont pas recréées. Pour les
  produits, les prix et les logos, prenez « Exporter mes fournisseurs » ; pour l'hygiène, l'historique HACCP.
- Mots de passe, jetons et codes de connexion ne sont jamais exportés.

Gardez cette archive : registre du personnel, paie, HACCP, document unique et registre des accidents ont des durées de
conservation légales.
`;

/**
 * Prépare l'export complet (archive en flux). Trace l'export (audit) avant le premier octet, puis l'archive prise à la fin.
 */
export async function exportOrganizationData(
  ctx: AccessContext,
  opts: { ip?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertNotAssistance(() => new PermissionDeniedError("structure.manage"));
  await assertCanDeleteStructure(ctx, dbx);
  if (!UUID.test(ctx.organizationId)) throw new Error("Organisation invalide.");
  const [org] = await dbx.select().from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  if (!org) throw new NotFoundError("Organisation introuvable.");
  const date = todayParis();
  const slug = org.slug.replace(/[^a-z0-9-]/gi, "").slice(0, 40) || "compte";
  const fileName = `altair-export-${slug}-${date}.zip`;
  const m = schema.memberships,
    u = schema.users;
  const members = await dbx
    .select({
      name: u.displayName,
      email: u.email,
      role: m.role,
      all: m.allEstablishments,
      places: sql<
        string | null
      >`(SELECT string_agg(e.name, ', ' ORDER BY e.name) FROM membership_establishments me JOIN establishments e ON e.id = me.establishment_id WHERE me.membership_id = ${m.id})`,
      // Compte partagé créé ailleurs : sa dernière connexion ne regarde pas cette organisation, comme à l'écran (C13-186).
      lastLoginAt: sql<string | null>`CASE WHEN ${u.createdByOrganizationId} IS DISTINCT FROM ${org.id}
        AND EXISTS (SELECT 1 FROM memberships autre WHERE autre.user_id = ${u.id} AND autre.organization_id <> ${org.id})
        THEN NULL ELSE ${u.lastLoginAt}::text END`,
    })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(eq(m.organizationId, org.id))
    .orderBy(asc(u.displayName));
  const intro: ZipEntry[] = [
    { name: "LISEZ-MOI.txt", bytes: new TextEncoder().encode(README(org.name, date)), compress: true },
    {
      name: "Compte/Organisation.csv",
      compress: true,
      bytes: new TextEncoder().encode(
        csvTable(
          ["nom", "identifiant", "modules", "cree_le"],
          [[org.name, org.slug, org.modulePacks.join(", "), org.createdAt.toISOString()]],
        ),
      ),
    },
    {
      name: "Compte/Membres.csv",
      compress: true,
      bytes: new TextEncoder().encode(
        csvTable(
          ["nom", "email", "role", "tous_les_etablissements", "etablissements", "derniere_connexion"],
          members.map((x) => [
            x.name,
            x.email,
            ROLE_LABEL[x.role as Role] ?? x.role,
            x.all ? "oui" : "non",
            x.all ? null : x.places,
            x.lastLoginAt,
          ]),
        ),
      ),
    },
  ];
  const taken = async () => {
    await dbx.insert(schema.fileDownloads).values({
      organizationId: org.id,
      userId: lecteurReel(ctx),
      source: "organization_export",
      fileName,
      sensitivity: "confidentiel",
      disposition: "zip",
      ip: opts.ip ?? null,
    });
  };
  await dbx.transaction(async (tx) => {
    await writeAudit(tx, {
      organizationId: org.id,
      userId: ctx.userId,
      action: "organization.export",
      entityType: "organization",
      entityId: org.id,
      after: { fileName },
    });
    // Toutes les données du compte sortent d'ALTAIR : le propriétaire le sait, même si sa session a servi à un autre (C07-058).
    await noticeOwners(tx, org.id, {
      kind: "archive_telechargee",
      title: "Archive complète du compte téléchargée",
      body: `Elle contient toutes les données de « ${org.name} », salariés et paie compris. Si ce n'était pas vous, changez votre mot de passe dans Mon compte.`,
      href: "/profil",
    });
  });
  return { fileName, entries: entries(dbx, ctx, intro, taken) };
}
