/** Dossier HACCP : étiquettes de cuisine, thermomètres, nuisibles et laboratoire. */
import { shelfText } from "@/lib/haccp/kitchen-labels";
import { type Block } from "@/lib/documents/pdf";
import { fmtDateTime, fmtLabelTime } from "@/lib/format/date-heure";
import { thermoActionLabel } from "@/lib/haccp/thermometers";
import { labResultLabel } from "@/lib/services/haccp/lab-sampling";
import { t, cancelled, ok, join, asc, fr, none } from "@/lib/services/haccp/haccp-dossier-commun";
import { texteSortie } from "@/lib/services/haccp/haccp-sorties";
import { type DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";

export const thawBlocks = ({ thaws, sorties }: DossierRows): Block[] => [
  { kind: "heading", text: "Décongélation (au froid, 0 à +4 °C ; jamais recongelé)" },
  ...(thaws.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Mis à décongeler", width: 2 },
            { label: "Produit, quantité", width: 3 },
            { label: "Lot", width: 1.8 },
            { label: "À consommer jusqu'au", width: 2 },
            { label: "Date d'origine", width: 1.8 },
            { label: "Par", width: 1.4 },
          ],
          rows: thaws.map(({ k, by }) => [
            fmtLabelTime(k.producedAt),
            join(k.productLabel, k.quantity, k.supplierLot ? `lot fournisseur ${k.supplierLot}` : null) + cancelled(k),
            k.lotNumber,
            join(
              `${fr(k.dlc)} (${shelfText(k)})`,
              k.cancelledAt ? null : texteSortie(sorties.get(k.traceLabelId ?? "")),
            ),
            k.originalDlc ? `${k.originalDateKind === "ddm" ? "DDM" : "DLC"} ${fr(k.originalDlc)}` : "-",
            by,
          ]),
        },
      ]
    : [none("décongélation")]),
];

export const witnessBlocks = ({ witnesses }: DossierRows): Block[] => [
  { kind: "heading", text: "Plats témoins" },
  ...(witnesses.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Prélevé", width: 2 },
            { label: "Plat, service", width: 3.4 },
            { label: "Lot", width: 1.8 },
            { label: "À garder jusqu'au", width: 2 },
            { label: "Par", width: 1.6 },
          ],
          rows: witnesses.map(({ k, by }) => [
            fmtLabelTime(k.producedAt),
            join(k.productLabel, k.service, k.quantity) + cancelled(k),
            k.lotNumber,
            fr(k.dlc),
            by,
          ]),
        },
      ]
    : [none("plats témoins")]),
];

export const thermometerBlocks = ({ thermoChecks }: DossierRows): Block[] => [
  { kind: "heading", text: "Vérification des thermomètres dans l'eau glacée (référence 0 °C, tolérance ± 1 °C)" },
  ...(thermoChecks.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date et heure", width: 2 },
            { label: "Thermomètre", width: 2.6 },
            { label: "Lu", width: 1, align: "right" as const },
            { label: "Écart", width: 1, align: "right" as const },
            { label: "Résultat, action", width: 3.4 },
            { label: "Par", width: 1.4 },
          ],
          rows: asc(thermoChecks).map((c) => [
            fmtDateTime(c.checkedAt),
            c.thermometer,
            t(c.measured),
            t(c.deviation),
            join(ok(c.conform), thermoActionLabel(c.action), c.comment) + cancelled(c),
            c.by,
          ]),
        },
      ]
    : [none("thermomètres")]),
];

export const pestBlocks = ({ pests }: DossierRows): Block[] => [
  { kind: "heading", text: "Lutte contre les nuisibles : passages du prestataire" },
  ...(pests.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date", width: 1.4 },
            { label: "Prestataire, technicien", width: 2.6 },
            { label: "Activité, nuisibles", width: 2.4 },
            { label: "Constat, actions", width: 4 },
            { label: "Signature", width: 1.8 },
          ],
          rows: pests.map(({ v, provider, cert }) => [
            fr(v.visitOn) + (v.kind === "curatif" ? "\ncuratif" : ""),
            join(provider, cert ? `Certibiocide ${cert}` : null, v.technicianName) || "-",
            join(
              v.activity === null
                ? "non renseignée"
                : v.activity === "aucune"
                  ? "aucune activité"
                  : `activité ${v.activity}`,
              v.pests.join(", "),
            ),
            (join(v.findings, v.actions, v.recommendations, v.products) || "-") + cancelled(v),
            v.signedAt ? `signé par ${v.signerName} le ${fmtDateTime(v.signedAt)}` : "non signé",
          ]),
        },
      ]
    : [none("nuisibles")]),
];

export const labBlocks = ({ labs }: DossierRows): Block[] => [
  { kind: "heading", text: "Analyses du laboratoire" },
  ...(labs.length
    ? [
        {
          kind: "table" as const,
          columns: [
            { label: "Date", width: 1.4 },
            { label: "Laboratoire, préleveur", width: 2.6 },
            { label: "Prélèvements", width: 3.4 },
            { label: "Résultat", width: 3.4 },
          ],
          rows: labs.map(({ v, provider }) => [
            fr(v.visitOn),
            join(provider, v.technicianName) || "-",
            v.samples || "-",
            join(
              v.result === "non_conforme" ? "NON CONFORME" : labResultLabel(v.result),
              v.resultNote,
              v.resultCorrectionReason ? `corrigé : ${v.resultCorrectionReason}` : null,
            ) + cancelled(v),
          ]),
        },
      ]
    : [none("laboratoire")]),
];
