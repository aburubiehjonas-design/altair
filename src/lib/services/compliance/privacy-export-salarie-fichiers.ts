/**
 * Export RGPD d'un salarié, partie « fichiers » : ses documents, ses PDF à signer, et ses photos et signatures de pointage.
 * Seules les listes sont préparées ici ; chaque contenu est lu pendant l'envoi, un par un.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { extensionSure } from "@/lib/files/nom-fichier";
import { pieceOuAvis } from "@/lib/files/piece-illisible";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { readProfilePhoto } from "@/lib/services/account/profile-photo";
import { csvEntry, iso, type SalarieExporte } from "@/lib/services/compliance/privacy-export-commun";
import { PrivacyExportTooLargeError } from "@/lib/services/compliance/privacy-commun";
import { MAX_ZIP_BYTES } from "@/lib/services/finance/business-docs";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { fileCategoryLabel } from "@/lib/services/team/employee-fichiers";
import { lirePreuve, type SortePreuve } from "@/lib/services/team/preuves-pointage";
import { openFileData } from "@/lib/team/file-crypt";
import { todayParis } from "@/lib/web/scope";

type Piece = { name: string; lire: () => Promise<Uint8Array | null | undefined> };
type Ligne = (string | number | null)[];
/** `lignes` : les tableaux de l'archive ; `pieces` : les contenus à lire pendant l'envoi ; `octets` : leur poids. */
export type FichiersExportes = { lignes: ZipEntry[]; pieces: Piece[]; octets: number };

/** Documents de la fiche et PDF à signer. */
async function documentsExportes({ dbx, mine }: SalarieExporte, used: Set<string>): Promise<FichiersExportes> {
  const lignes: ZipEntry[] = [];
  const pieces: Piece[] = [];
  const F = schema.employeeFiles;
  const G = schema.signatureRequests;
  // Relu avec l'organisation ET le salarié : un identifiant ne sort jamais d'un autre dossier.
  const lireFichier = async (id: string) => {
    const [f] = await dbx
      .select({ data: F.data })
      .from(F)
      .where(and(eq(F.id, id), mine(F)));
    return f && openFileData(f.data);
  };
  const lirePdf = async (id: string, sorte: "doc" | "signed") => {
    const [g] = await dbx
      .select({ data: sorte === "doc" ? G.documentPdf : G.signedPdf })
      .from(G)
      .where(and(eq(G.id, id), mine(G)));
    return g?.data && openFileData(g.data);
  };
  // Fichiers et PDF : métadonnées seulement ici (taille comprise) ; le contenu est lu un par un pendant l'envoi.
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
  const fileRows: Ligne[] = [];
  for (const f of files) {
    const path = safeZipName(
      ["fichiers", `${todayParis(f.createdAt)} ${f.title}${extensionSure(f.fileName, f.mime)}`],
      used,
    );
    pieces.push({ name: path, lire: () => lireFichier(f.id) });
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
  lignes.push(
    csvEntry(
      "fichiers.csv",
      ["Fichier", "Catégorie", "Titre", "Mois", "Taille (octets)", "Visible par le salarié", "Déposé le", "SHA-256"],
      fileRows,
    ),
  );

  const sigRows: Ligne[] = [];
  for (const g of sigs) {
    const base = `${todayParis(g.createdAt)} ${g.title}`;
    const doc = safeZipName(["signatures", `${base} (envoyé).pdf`], used);
    pieces.push({ name: doc, lire: () => lirePdf(g.id, "doc") });
    let signed: string | null = null;
    if (g.signedSize !== null) {
      signed = safeZipName(["signatures", `${base} (signé).pdf`], used);
      pieces.push({ name: signed, lire: () => lirePdf(g.id, "signed") });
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
  lignes.push(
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
  const octets = files.reduce((a, f) => a + f.size, 0) + sigs.reduce((a, g) => a + g.docSize + (g.signedSize ?? 0), 0);
  return { lignes, pieces, octets };
}

/**
 * Photos et signatures de pointage encore gardées (31 jours au plus) : ce sont des données de la personne (C12-135).
 * L'archive ne les remettait pas et ne le disait pas.
 */
async function preuvesExportees({ dbx, org, mine }: SalarieExporte, used: Set<string>): Promise<FichiersExportes> {
  const K = schema.clockEvents;
  const pieces: Piece[] = [];
  const rows: Ligne[] = [];
  let octets = 0;
  for (const [sorte, T] of [
    ["photo", schema.clockEventPhotos],
    ["signature", schema.clockEventSignatures],
  ] as const satisfies readonly (readonly [SortePreuve, unknown])[]) {
    const preuves = await dbx
      .select({ id: T.eventId, mime: T.mime, at: K.at, size: sql<number>`octet_length(${T.data})`.mapWith(Number) })
      .from(T)
      .innerJoin(K, eq(K.id, T.eventId))
      .where(and(eq(T.organizationId, org), mine(K)))
      .orderBy(asc(K.at));
    for (const p of preuves) {
      const name = safeZipName(["pointages", `${todayParis(p.at)} ${sorte}${extensionSure("", p.mime)}`], used);
      octets += p.size;
      rows.push([name, sorte, iso(p.at)]);
      pieces.push({
        name,
        lire: async () => {
          const [r] = await dbx
            .select({ data: T.data })
            .from(T)
            .innerJoin(K, eq(K.id, T.eventId))
            .where(and(eq(T.eventId, p.id), eq(T.organizationId, org), mine(K)));
          return r && lirePreuve(sorte, org, p.id, r.data);
        },
      });
    }
  }
  return { lignes: [csvEntry("pointages_images.csv", ["Fichier", "Type", "Pointage du"], rows)], pieces, octets };
}

/** Tous les fichiers de la personne. Refuse avant toute lecture au-delà de 200 Mo. */
export async function fichiersExportes(q: SalarieExporte, userId: string | null): Promise<FichiersExportes> {
  const used = new Set<string>();
  const docs = await documentsExportes(q, used);
  const preuves = await preuvesExportees(q, used);
  const octets = docs.octets + preuves.octets;
  if (octets > MAX_ZIP_BYTES)
    throw new PrivacyExportTooLargeError(
      "Export trop volumineux (plus de 200 Mo de fichiers) : il n'a pas été préparé. Voir les problèmes connus (K-133).",
    );
  const portrait = userId ? await readProfilePhoto(userId, q.dbx) : null;
  const pieces = [...docs.pieces, ...preuves.pieces];
  if (portrait)
    pieces.push({
      name: `photo_de_profil${extensionSure("", sniffMime(portrait) ?? "")}`,
      lire: async () => portrait,
    });
  return { lignes: [...docs.lignes, ...preuves.lignes], pieces, octets: octets + (portrait?.length ?? 0) };
}

/** L'archive, fichier par fichier : jamais tous les contenus en mémoire. */
export async function* fluxArchive(lignes: ZipEntry[], pieces: Piece[]): AsyncGenerator<ZipEntry> {
  yield* lignes;
  for (const p of pieces) {
    const piece = await pieceOuAvis(p.name, p.lire);
    if (piece) yield piece;
  }
}
