/**
 * Présentation des archives HACCP (C01-233) : une carte par établissement supprimé, ses dossiers dans l'ordre des dates.
 * Un PDF importé d'un autre logiciel est rangé sous le nom « Site · fichier importé « x.pdf » » (haccp-archive.ts) : il
 * rejoint la carte de son site. Fonctions pures : tests/unit/haccp-archives-groupes.test.ts.
 */
export interface ArchiveRow {
  id: string;
  sourceEstablishmentId: string;
  establishmentName: string;
  bytes: number;
  periodFrom: string;
  periodTo: string;
  createdAt: Date;
}
export interface ArchiveDocument {
  id: string;
  bytes: number;
  /** « Du 16/01/2025 au 17/07/2025 », ou le nom du fichier importé. */
  title: string;
  detail: string;
}
export interface ArchiveSite {
  id: string;
  name: string;
  /** Période couverte par les dossiers, null quand le site n'a laissé que des fichiers sans dates lues. */
  from: string | null;
  to: string | null;
  archivedAt: Date;
  documents: ArchiveDocument[];
}

const IMPORTED = /^(.*?) · fichier importé « (.*) »(, dates non lues, importé le)?$/;
const fr = (iso: string) => iso.split("-").reverse().join("/");
const span = (from: string, to: string) => (from === to ? `Le ${fr(from)}` : `Du ${fr(from)} au ${fr(to)}`);

export function archiveSites(rows: readonly ArchiveRow[]): ArchiveSite[] {
  const sites = new Map<string, ArchiveSite>();
  for (const r of [...rows].sort((a, b) => a.periodFrom.localeCompare(b.periodFrom))) {
    const file = IMPORTED.exec(r.establishmentName);
    const undated = !!file?.[3];
    const site = sites.get(r.sourceEstablishmentId) ?? {
      id: r.sourceEstablishmentId,
      name: file?.[1] ?? r.establishmentName,
      from: null,
      to: null,
      archivedAt: r.createdAt,
      documents: [],
    };
    if (!undated) {
      if (!site.from || r.periodFrom < site.from) site.from = r.periodFrom;
      if (!site.to || r.periodTo > site.to) site.to = r.periodTo;
    }
    site.documents.push({
      id: r.id,
      bytes: r.bytes,
      title: file ? file[2]! : span(r.periodFrom, r.periodTo),
      detail: !file
        ? "Dossier HACCP complet"
        : undated
          ? `Fichier importé le ${fr(r.periodFrom)}, dates non lues`
          : `Fichier importé · ${span(r.periodFrom, r.periodTo).toLowerCase()}`,
    });
    sites.set(site.id, site);
  }
  return [...sites.values()].sort((a, b) => +b.archivedAt - +a.archivedAt || a.name.localeCompare(b.name, "fr"));
}
