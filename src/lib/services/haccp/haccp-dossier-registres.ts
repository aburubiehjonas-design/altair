/** Dossier HACCP : registres tenus chaque jour (températures, réceptions, nettoyage, traçabilité). */
import { bonLivraison } from "@/lib/haccp/bon-livraison";
import { type Block } from "@/lib/documents/pdf";
import { fmtDateTime, fmtLabelTime } from "@/lib/format/date-heure";
import { entryNote } from "@/lib/haccp/offline-time";
import {
  cleaningFrequencyLabel,
  equipmentKindLabel,
  formatRange,
  oilCheckKindLabel,
  productTempKindLabel,
  receptionGoodsLabel,
  receptionCategoryLabel,
  traceUsageLabel,
} from "@/lib/haccp/rules";
import { allergenLabel } from "@/lib/recipes/allergens";
import type { Period } from "@/lib/finance";
import { serviceDay, minutesEntamees } from "@/lib/haccp/service-time";
import { composeAction, proposalValidated } from "@/lib/haccp/corrective-text";
import { correctiveSourceLabel } from "@/lib/haccp/automation";
import { decisionLabel, savedLineProblems } from "@/lib/services/haccp/haccp-livraisons";
import { coolingSummaryText, dangerExitText } from "@/lib/haccp/cooling-text";
import { sortCurve } from "@/lib/haccp/cooling";
import { t, cancelled, ok, join, asc, fr, none } from "@/lib/services/haccp/haccp-dossier-commun";
import { texteSortie } from "@/lib/services/haccp/haccp-sorties";
import { type DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";

export const correctiveBlocks = ({ corrective, pannes }: DossierRows, period: Period): Block[] => [
  { kind: "heading", text: "Actions correctives (registre)" },
  ...(corrective.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Détecté le", width: 2 },
            { label: "Écart", width: 4 },
            { label: "Origine", width: 2 },
            { label: "Action menée", width: 3.4 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(corrective).map(({ action: a, closedByName, createdByName, proposedByName }) => [
            fmtDateTime(a.detectedAt),
            // C01-094 : un écart plus ancien, encore à traiter au début de la période, reste au dossier.
            [serviceDay(a.detectedAt) < period.from ? `${a.title} (avant la période)` : a.title, pannes.get(a.id)]
              .filter(Boolean)
              .join("\n"),
            `${correctiveSourceLabel(a.source)}${createdByName ? ` (${createdByName})` : " (automatique)"}`,
            // C01-326 : l'action dite par un salarié et son auteur se lisaient à l'écran, pas dans le dossier.
            a.closedAt
              ? `${a.actionTaken} (le ${fmtDateTime(a.closedAt)})`
              : a.proposedAt && a.proposedAction
                ? `À VALIDER : ${composeAction(a.immediateAction, a.proposedAction)} (le ${fmtDateTime(a.proposedAt)})`
                : "À TRAITER",
            a.closedAt
              ? proposedByName && proposalValidated(a)
                ? `${proposedByName}\nvalidée par ${closedByName ?? "-"}`
                : (closedByName ?? "-")
              : (proposedByName ?? "-"),
          ]),
        },
      ]
    : [none("actions correctives")]),
];

export const equipmentBlocks = ({ equipment }: DossierRows): Block[] => [
  { kind: "heading", text: "Équipements suivis" },
  ...(equipment.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Équipement", width: 3 },
            { label: "Type", width: 2 },
            { label: "Plage", width: 2 },
            { label: "Relevés / jour", width: 1, align: "right" as const },
            { label: "État", width: 1 },
          ],
          rows: equipment.map((e) => [
            e.name,
            equipmentKindLabel(e.kind),
            e.tempTracked ? formatRange(e.tempMin, e.tempMax) : "non suivi",
            e.tempTracked ? String(e.readingsPerDay) : "-",
            e.archivedAt ? "archivé" : "actif",
          ]),
        },
      ]
    : [none("équipements")]),
];

export const temperatureBlocks = ({ readings }: DossierRows): Block[] => [
  { kind: "heading", text: "Relevés de température des équipements" },
  ...(readings.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Équipement", width: 2.4 },
            { label: "T°", width: 1, align: "right" as const },
            { label: "Plage", width: 1.6 },
            { label: "Résultat, action", width: 3.4 },
            { label: "Par", width: 1.6 },
          ],
          rows: asc(readings).map(({ reading: r, equipmentName, by }) => [
            fmtDateTime(r.readAt),
            equipmentName,
            t(r.temperature),
            formatRange(r.tempMin, r.tempMax),
            join(
              ok(r.conform),
              r.correctiveAction,
              r.comment,
              r.enteredOffline ? "saisi hors ligne" : null,
              entryNote(r.readAt, r.createdAt)?.toUpperCase(),
            ) + cancelled(r),
            by,
          ]),
        },
      ]
    : [none("températures")]),
];

export const sensorBlocks = ({ sensorDays }: DossierRows): Block[] => [
  // HACCP-07 : sondes connectées, relevés conformes résumés (un relevé toutes les 15 minutes ne tiendrait pas dans le dossier).
  ...(sensorDays.length
    ? [
        { kind: "heading" as const, text: "Sondes connectées : relevés conformes, résumé par jour" },
        {
          kind: "table" as const,
          columns: [
            { label: "Jour", width: 1.6 },
            { label: "Équipement", width: 3 },
            { label: "Relevés", width: 1.2, align: "right" as const },
            { label: "Minimum", width: 1.4, align: "right" as const },
            { label: "Maximum", width: 1.4, align: "right" as const },
          ],
          rows: sensorDays.map((d) => [
            d.day.split("-").reverse().join("/"),
            d.equipmentName,
            String(d.n),
            t(d.min),
            t(d.max),
          ]),
        },
      ]
    : []),
];

export const receptionBlocks = ({ receptionDetails }: DossierRows): Block[] => [
  { kind: "heading", text: "Contrôles à réception" },
  ...(receptionDetails.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Fournisseur, camion", width: 2.4 },
            { label: "Produits contrôlés", width: 4.4 },
            { label: "Décision, action", width: 2.4 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(receptionDetails).map(({ control: c, lines, by }) => [
            fmtDateTime(c.receivedAt),
            join(
              c.supplierName,
              c.deliveryNote ? bonLivraison(c.deliveryNote) : null,
              c.goods.length ? c.goods.map(receptionGoodsLabel).join(", ") : null,
              c.truckTemperature ? `camion ${t(c.truckTemperature)}` : null,
              c.vehicleClean === false ? "camion sale" : null,
            ),
            (lines.length ? "" : c.goods.length ? "sans température (produits secs)" : "") +
              lines
                .map((l) =>
                  join(
                    l.label,
                    receptionCategoryLabel(l.category),
                    l.temperature ? t(l.temperature) : null,
                    l.dlc ? `DLC ${fr(l.dlc)}` : null,
                    l.lotNumber ? `lot ${l.lotNumber}` : null,
                    l.note,
                    l.conform ? null : `NON CONFORME (${savedLineProblems(l, c.receivedAt).join(", ")})`,
                  ),
                )
                .join("\n"),
            join(decisionLabel(c.decision), c.problem, c.correctiveAction, c.comment) + cancelled(c),
            by,
          ]),
        },
      ]
    : [none("réceptions")]),
];

export const coolingBlocks = ({ coolings }: DossierRows): Block[] => [
  {
    kind: "heading",
    text: "Refroidissement rapide : courbe mesurée (de 63 °C à moins de 10 °C en 2 h au plus : obligatoire en restauration collective, repère du guide de bonnes pratiques en restauration commerciale)",
  },
  ...(coolings.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Début", width: 1.8 },
            { label: "Produit, méthode", width: 2.6 },
            { label: "Mesures (heure, T°, étape)", width: 3.2 },
            { label: "Zone de danger quittée", width: 2 },
            { label: "Résultat, action", width: 2.4 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(coolings).map(({ row: p, curve, by, endBy }) => [
            fmtDateTime(p.startAt),
            `${p.productLabel}\n${coolingSummaryText(p)}`,
            sortCurve(curve)
              .map(
                (x) =>
                  `${fmtDateTime(x.at).slice(-5)} ${t(x.temp)}${x.kind === "debut" ? " départ" : x.kind === "fin" ? " fin" : ""}${x.note ? ` (${x.note})` : ""}${x.by ? ` · ${x.by}` : ""}`,
              )
              .join("\n"),
            dangerExitText(p),
            join(ok(p.conform), p.correctiveAction, p.comment) + cancelled(p),
            endBy && endBy !== by ? `${by}\nfin : ${endBy}` : by,
          ]),
        },
      ]
    : [none("refroidissements")]),
];

export const productTempBlocks = ({ productTemps }: DossierRows): Block[] => [
  { kind: "heading", text: "Températures produit (remise en température, contrôle à cœur)" },
  ...(productTemps.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Début", width: 2 },
            { label: "Produit, type", width: 3 },
            { label: "Départ", width: 1, align: "right" as const },
            { label: "Fin", width: 2.2 },
            { label: "Résultat, action", width: 3 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(productTemps).map(({ row: p, by, endBy }) => [
            fmtDateTime(p.startAt),
            `${p.productLabel}\n${productTempKindLabel(p.kind)}`,
            t(p.startTemp),
            p.endAt
              ? `${t(p.endTemp)} à ${fmtDateTime(p.endAt).slice(-5)} (${minutesEntamees(p.startAt, p.endAt)} min)`
              : p.status === "en_cours" && !p.cancelledAt
                ? "en cours"
                : "-",
            join(ok(p.conform), p.correctiveAction, p.comment) + cancelled(p),
            endBy && endBy !== by ? `${by}\nfin : ${endBy}` : by,
          ]),
        },
      ]
    : [none("températures produit")]),
];

export const oilBlocks = ({ oils }: DossierRows): Block[] => [
  { kind: "heading", text: "Huiles de friture" },
  ...(oils.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Bac", width: 2 },
            { label: "Type", width: 1.8 },
            { label: "T°", width: 1, align: "right" as const },
            { label: "Polaires", width: 1, align: "right" as const },
            { label: "Résultat, action", width: 3 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(oils).map(({ check: c, fryer, by }) => [
            fmtDateTime(c.checkedAt),
            fryer,
            oilCheckKindLabel(c.kind).split(" (")[0]!,
            t(c.temperature),
            c.polarPct ? `${c.polarPct.replace(".", ",")} %` : "-",
            join(ok(c.conform), c.correctiveAction, c.comment, entryNote(c.checkedAt, c.createdAt)?.toUpperCase()) +
              cancelled(c),
            by,
          ]),
        },
      ]
    : [none("huiles")]),
];

export const cleaningBlocks = ({ cleaning }: DossierRows): Block[] => [
  { kind: "heading", text: "Plan de nettoyage : postes réalisés" },
  ...(cleaning.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Zone", width: 2 },
            { label: "Poste", width: 3.4 },
            { label: "Fréquence", width: 1.4 },
            { label: "Commentaire", width: 2.2 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(cleaning).map(({ record: r, zone, task, frequency, by, hasPhoto }) => [
            fmtDateTime(r.doneAt),
            zone,
            task,
            cleaningFrequencyLabel(frequency),
            join(r.comment, hasPhoto ? "photo" : null, entryNote(r.doneAt, r.createdAt)?.toUpperCase()) + cancelled(r),
            by,
          ]),
        },
      ]
    : [none("nettoyage")]),
];

export const checklistBlocks = ({ checklists }: DossierRows): Block[] => [
  { kind: "heading", text: "Listes de contrôle" },
  ...(checklists.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Liste de contrôle", width: 2 },
            { label: "Oui / Non / N.É.", width: 1.6 },
            { label: "Points « Non », commentaire", width: 4.4 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(checklists).map(({ run: r, by }) => [
            fmtDateTime(r.doneAt),
            r.templateName,
            `${r.yesCount} / ${r.noCount} / ${r.naCount}`,
            (r.answers
              .filter((a) => a.answer === "non")
              .map((a) => join(a.label, a.comment))
              // C01-301 : le commentaire général se lisait à l'écran, pas dans le dossier.
              .concat(r.comment ? [`Commentaire : ${r.comment}`] : [])
              .concat(entryNote(r.doneAt, r.createdAt)?.toUpperCase() ?? [])
              .join("\n") || "-") + cancelled(r),
            by,
          ]),
        },
      ]
    : [none("listes de contrôle")]),
];

export const traceBlocks = ({ traces, sorties }: DossierRows): Block[] => [
  { kind: "heading", text: "Traçabilité des étiquettes" },
  ...(traces.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Produit", width: 3 },
            { label: "Lot, DLC", width: 2.2 },
            { label: "Utilisation", width: 2 },
            { label: "Allergènes", width: 2 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(traces).map((x) => [
            fmtLabelTime(x.takenAt),
            join(x.productLabel, x.brand, x.supplierName, x.weight) + cancelled(x),
            join(x.lotNumber ? `lot ${x.lotNumber}` : null, x.dlc ? `DLC ${fr(x.dlc)}` : null) || "-",
            join(
              traceUsageLabel(x.usage),
              x.productionName,
              x.hasPhoto ? "photo" : null,
              x.cancelledAt ? null : texteSortie(sorties.get(x.id)),
            ),
            (x.allergens ?? []).map(allergenLabel).join(", ") || "-",
            x.by,
          ]),
        },
      ]
    : [none("traçabilité")]),
];
