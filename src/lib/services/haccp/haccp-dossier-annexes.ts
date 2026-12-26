/** Dossier HACCP : historique importé, allergènes de la carte et personnel. */
import { type Block } from "@/lib/documents/pdf";
import { fmtDateTime } from "@/lib/format/date-heure";
import { allergenLabel } from "@/lib/recipes/allergens";
import { type MatrixDish } from "@/lib/services/haccp/allergen-matrix";
import { serviceDay } from "@/lib/haccp/service-time";
import {
  importedMoment,
  importKindLabel,
  listHaccpImports,
  listImportedRecords,
} from "@/lib/services/haccp/haccp-import";
import { IMPORT_KINDS } from "@/lib/imports/haccp-history";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { pluriel } from "@/lib/format/pluriel";
import { ok, join, fr } from "@/lib/services/haccp/haccp-dossier-commun";

/** Historique importé : dit clairement que rien n'a été saisi dans ALTAIR, avec les fichiers d'origine et leur empreinte. */
export function importedBlocks(
  rows: Awaited<ReturnType<typeof listImportedRecords>>,
  files: Awaited<ReturnType<typeof listHaccpImports>>,
): Block[] {
  if (!files.length) return [];
  const blocks: Block[] = [
    { kind: "heading", text: "Enregistrements importés d'un autre logiciel" },
    {
      kind: "para",
      size: 9,
      text: `Ces enregistrements n'ont pas été saisis dans ALTAIR. Ils sont repris de l'ancien logiciel de l'établissement, sans modification : ALTAIR ne garantit ni leur horodatage ni leur auteur, et ne les compte pas dans la synthèse. Les fichiers d'origine sont conservés.`,
    },
    {
      kind: "table",
      columns: [
        { label: "Fichier d'origine", width: 3 },
        { label: "Importé le", width: 1.8 },
        { label: "Par", width: 1.6 },
        { label: "Lignes", width: 1, align: "right" },
        { label: "Empreinte (SHA-256)", width: 3 },
      ],
      rows: files.map((f) => [
        `${f.fileName}\n${importKindLabel(f.kind)}`,
        fmtDateTime(f.createdAt),
        f.by,
        f.recordCount ? String(f.recordCount) : f.periodFrom ? "document" : "document, dates non lues",
        f.sha256.replace(/(.{22})(?=.)/g, "$1 "),
      ]),
      size: 8,
    },
  ];
  for (const k of IMPORT_KINDS) {
    const mine = rows.filter(({ r }) => r.kind === k.code).reverse();
    if (!mine.length) continue;
    blocks.push(
      { kind: "para", bold: true, text: `Importé : ${k.label.toLowerCase()} (${mine.length})` },
      {
        kind: "table",
        columns: [
          { label: "Date et heure", width: 2 },
          { label: "Élément", width: 3.4 },
          { label: "Valeur", width: 1.8 },
          { label: "Résultat, action", width: 2.6 },
          { label: "Par", width: 1.6 },
        ],
        rows: mine.map(({ r }) => [
          importedMoment(r),
          [r.item, r.detail].filter(Boolean).join("\n"),
          r.value || "-",
          join(r.conform === null ? null : ok(r.conform), r.correctiveAction, r.comment) || "-",
          r.doneBy ?? "non indiqué",
        ]),
      },
    );
  }
  return blocks;
}

/**
 * Rubrique « Allergènes de la carte » du dossier (v0.383) : l'information du consommateur exigée par le règlement
 * UE 1169/2011 (et le décret 2015-447), datée, avec les plats dont la fiche est incomplète signalés en premier.
 */
export function allergenDossierBlocks(dishes: readonly MatrixDish[], updatedAt: Date | null, now: Date): Block[] {
  const heading: Block = { kind: "heading", text: "Allergènes de la carte (14 allergènes, règlement UE 1169/2011)" };
  if (!dishes.length)
    return [
      heading,
      { kind: "para", text: "Aucun plat vendu enregistré dans les fiches techniques : donnée manquante." },
    ];
  const missing = dishes.filter((d) => d.undeclared.length);
  const intro =
    `État au ${fmtDateTime(now)}${updatedAt ? `, fiches techniques modifiées pour la dernière fois le ${fmtDateTime(updatedAt)}` : ""}. Calcul depuis les produits et sous-recettes de chaque fiche. ` +
    (missing.length
      ? `${pluriel(missing.length, "plat")} sur ${dishes.length} ${missing.length > 1 ? "ont" : "a"} des allergènes non renseignés ou non vérifiés : ils ne sont jamais annoncés sans allergène au client.`
      : `Les ${dishes.length} plats ont des allergènes renseignés et vérifiés.`);
  const ordered = [...missing, ...dishes.filter((d) => !d.undeclared.length)];
  return [
    heading,
    { kind: "para", text: intro, size: 9 },
    {
      kind: "table",
      columns: [
        { label: "Plat", width: 3 },
        { label: "Contient", width: 3.4 },
        { label: "Traces possibles", width: 2.4 },
        { label: "État de la fiche", width: 3 },
      ],
      rows: ordered.map((d) => [
        `${d.name}\n${d.courseLabel}`,
        d.contains.map(allergenLabel).join(", ") || (d.undeclared.length ? "-" : "aucun"),
        d.traces.map(allergenLabel).join(", ") || "-",
        d.undeclared.length ? `À COMPLÉTER : ${d.undeclared.join(", ")}` : "Complète",
      ]),
      size: 8,
    },
  ];
}

/** Personnel (H-15) : formation hygiène la plus récente, attestation déposée, règles d'hygiène signées. */
export function personnelBlocks(p: Awaited<ReturnType<typeof personnelBoard>>, now: Date): Block[] {
  const heading: Block = { kind: "heading", text: "Personnel : formation à l'hygiène et règles d'hygiène signées" };
  if (!p.rows.length)
    return [
      heading,
      { kind: "para", text: "Aucun salarié enregistré dans l'équipe de l'établissement : donnée manquante." },
    ];
  return [
    heading,
    // Un dossier de l'an dernier liste l'équipe d'aujourd'hui : c'est écrit, comme pour les allergènes (C01-183).
    { kind: "para", size: 9, text: `Équipe présente au ${fr(serviceDay(now))}, jour d'édition de ce dossier.` },
    {
      kind: "table",
      columns: [
        { label: "Salarié", width: 2.4 },
        { label: "Formation hygiène", width: 3.2 },
        { label: "Attestation", width: 1.4 },
        { label: "Règles d'hygiène", width: 2.6 },
      ],
      rows: p.rows.map((r) => [
        r.name,
        r.training
          ? join(
              r.training.title,
              r.training.doneOn ? `le ${fr(r.training.doneOn)}` : null,
              r.training.validUntil ? `à renouveler le ${fr(r.training.validUntil)}` : null,
            )
          : "Aucune enregistrée",
        r.training?.hasFile ? "Déposée" : "-",
        r.signedAt
          ? `Signées le ${fmtDateTime(r.signedAt)}${r.signedVersion && r.signedVersion !== p.version ? " (ancienne version)" : ""}`
          : "Non signées",
      ]),
    },
  ];
}
