import { entryNote } from "@/lib/haccp/offline-time";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { formatTemperature, receptionCategoryLabel, receptionGoodsLabel } from "@/lib/haccp/rules";
import { publicPhoto } from "@/lib/images/public-photo";
import { recalledLots } from "@/lib/services/haccp/haccp-alerts";
import {
  checklistRunPhotoIndexes,
  getChecklistRun,
  readChecklistPhoto,
} from "@/lib/services/haccp/haccp-listes-controle";
import { decisionLabel, savedLineReasons } from "@/lib/services/haccp/haccp-livraisons";
import { getReceptionControl, readReceptionPhoto } from "@/lib/services/haccp/haccp-livraisons-lecture";

type Pdf = { bytes: Uint8Array; fileName: string };
type Photo = { data: Uint8Array; mime: string };

const day = (d: string) => d.split("-").reverse().join("/");
const para = (text: string, bold = false): Block => ({ kind: "para", text, bold });

/** Photos réduites en JPEG, une à la fois : une photo illisible est dite, jamais oubliée en silence. */
async function photoBlocks(title: string, reads: (() => Promise<Photo>)[]): Promise<Block[]> {
  if (!reads.length) return [];
  const jpegs: Uint8Array[] = [];
  for (const read of reads) {
    const { data, mime } = await read();
    const j = await publicPhoto(Buffer.from(data), mime, {
      maxBytes: 1_500_000,
      maxWidth: 1200,
      maxHeight: 1200,
      quality: 82,
      png: false,
    });
    if (j) jpegs.push(j.data);
  }
  const lost = reads.length - jpegs.length;
  return [
    ...(jpegs.length
      ? ([
          { kind: "heading", text: title, keep: 230 },
          { kind: "photos", jpegs },
        ] as Block[])
      : []),
    ...(lost ? [para(`${pluriel(lost, "photo illisible", "photos illisibles")}, à revoir dans ALTAIR.`)] : []),
  ];
}

/** Contrôle à réception en PDF (tour 84 de l'appli HACCP) : le même contenu que la page, annulation et lots rappelés compris. */
export async function receptionPdf(ctx: AccessContext, id: string, org: string, dbx: DB = defaultDb): Promise<Pdf> {
  const r = await getReceptionControl(ctx, id, dbx);
  const c = r.control;
  const recalled = c.cancelledAt
    ? []
    : await recalledLots(
        ctx,
        r.lines.map((l) => l.lotNumber),
        dbx,
      );
  const facts = [
    ...(c.goods.length ? [`Produits livrés : ${c.goods.map(receptionGoodsLabel).join(", ")}`] : []),
    ...(c.declaredConform !== null ? [`État déclaré : ${c.declaredConform ? "Conforme" : "Non conforme"}`] : []),
    `Bon de livraison : ${c.deliveryNote ?? "—"}`,
    ...(c.truckTemperature ? [`Température du camion : ${formatTemperature(c.truckTemperature)}`] : []),
    ...(c.vehicleClean !== null || !c.goods.length
      ? [`Camion propre : ${c.vehicleClean === null ? "Non vérifié" : c.vehicleClean ? "Oui" : "Non"}`]
      : []),
    ...(c.problem ? [`Problème constaté : ${c.problem}`] : []),
    ...(c.correctiveAction ? [`Action corrective : ${c.correctiveAction}`] : []),
    ...(c.comment ? [`Commentaire : ${c.comment}`] : []),
  ];
  const blocks: Block[] = [
    { kind: "title", text: "Contrôle à réception" },
    { kind: "subtitle", text: `${c.supplierName} · ${fmtDateTime(c.receivedAt)}` },
    para(`${r.establishmentName} · contrôlé par ${r.by}`),
    para(`Décision : ${decisionLabel(c.decision)}`, true),
    ...(c.cancelledAt
      ? [
          para(
            `${r.replacedById ? "Contrôle corrigé" : "Contrôle annulé"} le ${fmtDateTime(c.cancelledAt)}${c.cancelReason ? ` : ${c.cancelReason}` : ""}`,
            true,
          ),
        ]
      : []),
    ...(recalled.length
      ? [
          para(
            `${recalled.length > 1 ? "Lots rappelés" : "Lot rappelé"} par le fournisseur : ${recalled.join(", ")}. Ne pas utiliser, mettre à part et prévenir le responsable.`,
            true,
          ),
        ]
      : []),
    ...(c.replacesId ? [para("Cette réception corrige un contrôle précédent.")] : []),
    { kind: "heading", text: "Livraison" },
    { kind: "list", items: facts },
    { kind: "heading", text: c.goods.length ? "Températures relevées" : "Produits contrôlés", keep: 60 },
    r.lines.length
      ? {
          kind: "table",
          size: 9,
          columns: [
            { label: "Produit", width: 30 },
            { label: "Température", width: 18 },
            { label: "DLC", width: 14 },
            { label: "Lot", width: 18 },
            { label: "Contrôle", width: 20 },
          ],
          rows: r.lines.map((l) => [
            receptionCategoryLabel(l.category) !== l.label
              ? `${l.label}\n${receptionCategoryLabel(l.category)}`
              : l.label,
            `${l.temperature ? formatTemperature(l.temperature) : "—"}${l.tempMax ? `\nmax ${formatTemperature(l.tempMax)}` : ""}`,
            l.dlc ? day(l.dlc) : "—",
            l.lotNumber ?? "—",
            [l.conform ? "Conforme" : "Non conforme", ...savedLineReasons(l, c.receivedAt)].join("\n"),
          ]),
        }
      : para("Aucune température à relever (produits secs)."),
    ...(await photoBlocks("Photo du bon de livraison", r.hasPhoto ? [() => readReceptionPhoto(ctx, id, dbx)] : [])),
  ];
  const title = `Réception ${c.supplierName} ${fmtDateTime(c.receivedAt).slice(0, 10).replaceAll("/", "-")}`;
  const bytes = await renderPdf(blocks, { title, author: org, footer: `${r.establishmentName} · ${title}` });
  return { bytes, fileName: `${title}.pdf` };
}

const ANSWER = { oui: "Oui", non: "Non", na: "Non évalué" } as const;

/** Liste de contrôle remplie en PDF (tour 84 de l'appli HACCP) : réponses, remarques et photos de preuve. */
export async function checklistRunPdf(ctx: AccessContext, id: string, org: string, dbx: DB = defaultDb): Promise<Pdf> {
  const row = await getChecklistRun(ctx, id, dbx);
  const r = row.run;
  const photos = r.photoCount > 0 ? (await checklistRunPhotoIndexes(ctx, id, dbx)).sort((a, b) => a - b) : [];
  const blocks: Block[] = [
    { kind: "title", text: "Liste de contrôle" },
    { kind: "subtitle", text: `${r.templateName} · ${fmtDateTime(r.doneAt)}` },
    para([row.establishmentName, `par ${row.by}`, entryNote(r.doneAt, r.createdAt)].filter(Boolean).join(" · ")),
    ...(r.cancelledAt
      ? [para(`Annulée le ${fmtDateTime(r.cancelledAt)}${r.cancelReason ? ` : ${r.cancelReason}` : ""}`, true)]
      : []),
    para(`${r.yesCount} oui · ${r.noCount} non · ${pluriel(r.naCount, "non évalué", "non évalués")}`, true),
    {
      kind: "table",
      size: 9,
      columns: [
        { label: "Point", width: 80 },
        { label: "Réponse", width: 20 },
      ],
      rows: r.answers.map((a, i) => [
        `${i + 1}. ${a.label}${a.comment ? `\n${a.comment}` : ""}`,
        `${ANSWER[a.answer]}${photos.includes(i) ? "\navec photo" : ""}`,
      ]),
    },
    ...(r.comment ? [para(`Commentaire : ${r.comment}`)] : []),
    ...(await photoBlocks(
      `Photos de preuve : ${photos.length > 1 ? "points" : "point"} ${photos.map((i) => i + 1).join(", ")}`,
      photos.map((i) => () => readChecklistPhoto(ctx, id, i, dbx)),
    )),
  ];
  const title = `${r.templateName} ${fmtDateTime(r.doneAt).slice(0, 10).replaceAll("/", "-")}`;
  const bytes = await renderPdf(blocks, { title, author: org, footer: `${row.establishmentName} · ${title}` });
  return { bytes, fileName: `${title}.pdf` };
}
