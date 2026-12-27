/** Dossier HACCP : synthèse (nombre d'enregistrements, non conformes) et registres attendus ou manquants. */
import { type Block } from "@/lib/documents/pdf";
import { pluriel } from "@/lib/format/pluriel";
import { fr } from "@/lib/services/haccp/haccp-dossier-commun";
import { type DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";

const nc = (rows: { conform: boolean | null; cancelledAt: unknown }[]) =>
  rows.filter((r) => r.conform === false && !r.cancelledAt).length;

/** Nombre d'enregistrements valides, annulés et non conformes de chaque registre. */
export function dossierCounts({
  readings,
  sensorDays,
  receptions,
  coolings,
  productTemps,
  oils,
  cleaning,
  checklists,
  traces,
  thaws,
  witnesses,
  thermoChecks,
  pests,
  labs,
}: DossierRows) {
  // HACCP-19 : « Nombre » compte les enregistrements valides ; les annulés sont dits à part.
  const isCancelled = (o: unknown): boolean => {
    if (!o || typeof o !== "object") return false;
    const r = o as Record<string, unknown>;
    if ("cancelledAt" in r) return !!r.cancelledAt;
    return Object.values(r).some(
      (v) => !!v && typeof v === "object" && !(v instanceof Date) && "cancelledAt" in v && !!v.cancelledAt,
    );
  };
  const rawCounts = [
    {
      label: "Relevés de température",
      n: readings.length + sensorDays.reduce((t, d) => t + Number(d.n), 0),
      nc: nc(readings.map((r) => r.reading)),
    },
    { label: "Contrôles à réception", n: receptions.length, nc: nc(receptions.map((r) => r.control)) },
    { label: "Refroidissements rapides", n: coolings.length, nc: nc(coolings.map((r) => r.row)) },
    { label: "Températures produit", n: productTemps.length, nc: nc(productTemps.map((r) => r.row)) },
    { label: "Huiles de friture", n: oils.length, nc: nc(oils.map((r) => r.check)) },
    { label: "Nettoyage", n: cleaning.length, nc: 0 },
    {
      label: "Listes de contrôle",
      n: checklists.length,
      nc: checklists.filter((c) => c.run.noCount > 0 && !c.run.cancelledAt).length,
    },
    { label: "Traçabilité (étiquettes)", n: traces.length, nc: 0 },
    { label: "Décongélations", n: thaws.length, nc: 0 },
    { label: "Plats témoins", n: witnesses.length, nc: 0 },
    { label: "Vérifications des thermomètres", n: thermoChecks.length, nc: nc(thermoChecks) },
    {
      label: "Passages nuisibles",
      n: pests.length,
      nc: pests.filter((p) => !p.v.cancelledAt && p.v.activity && p.v.activity !== "aucune").length,
    },
    {
      label: "Analyses du laboratoire",
      n: labs.length,
      nc: labs.filter((x) => !x.v.cancelledAt && x.v.result === "non_conforme").length,
    },
  ];
  const sizes = new Map<string, unknown[]>([
    ["Relevés de température", readings],
    ["Contrôles à réception", receptions],
    ["Refroidissements rapides", coolings],
    ["Températures produit", productTemps],
    ["Huiles de friture", oils],
    ["Nettoyage", cleaning],
    ["Listes de contrôle", checklists],
    ["Traçabilité (étiquettes)", traces],
    ["Décongélations", thaws],
    ["Vérifications des thermomètres", thermoChecks],
    ["Passages nuisibles", pests],
    ["Plats témoins", witnesses],
    ["Analyses du laboratoire", labs],
  ]);
  return rawCounts.map((c) => {
    const cancelled = (sizes.get(c.label) ?? []).filter(isCancelled).length;
    return { ...c, n: c.n - cancelled, cancelled };
  });
}

export const countBlocks = (counts: ReturnType<typeof dossierCounts>): Block[] => [
  { kind: "heading", text: "Synthèse" },
  {
    kind: "table",
    columns: [
      { label: "Enregistrements", width: 3 },
      { label: "Nombre", width: 1, align: "right" },
      { label: "Non conformes", width: 1, align: "right" },
    ],
    rows: counts.map((c) => [
      c.label,
      c.cancelled
        ? `${c.n.toLocaleString("fr-FR")} (+ ${c.cancelled} annulé${c.cancelled > 1 ? "s" : ""})`
        : c.n.toLocaleString("fr-FR"),
      ["Nettoyage", "Décongélations", "Plats témoins"].includes(c.label) || c.label.startsWith("Traçabilité")
        ? "-"
        : String(c.nc),
    ]),
    size: 9,
  },
];

export function completenessBlocks({ comp }: DossierRows): Block[] {
  const frDays = (ds: string[]) => ds.map(fr).join(", ");
  return [
    { kind: "heading", text: "Registres attendus et faits" },
    {
      kind: "table",
      columns: [
        { label: "Registre", width: 3 },
        { label: "Attendus", width: 1, align: "right" },
        { label: "Faits", width: 1, align: "right" },
        { label: "En retard", width: 1, align: "right" },
        { label: "Manquants", width: 1, align: "right" },
      ],
      rows: [
        [
          "Relevés de température (par équipement et par jour)",
          String(comp.temperatures.expected),
          String(comp.temperatures.done),
          String(comp.temperatures.late),
          String(comp.temperatures.missing),
        ],
        [
          "Nettoyage quotidien (par poste et par jour)",
          String(comp.cleaning.expected),
          String(comp.cleaning.done),
          String(comp.cleaning.late),
          String(comp.cleaning.missing),
        ],
        [
          "Listes de contrôle (par liste et par jour)",
          String(comp.checklists.expected),
          String(comp.checklists.done),
          String(comp.checklists.late),
          String(comp.checklists.missing),
        ],
      ],
      size: 9,
    },
    {
      kind: "para",
      size: 9,
      text: `${pluriel(comp.openDays, "jour ouvert contrôlé")} (jour en cours exclu). ${
        comp.closedDays.length
          ? `${pluriel(comp.closedDays.length, "jour fermé exclu")} : ${frDays(comp.closedDays)}.`
          : "Aucun jour fermé."
      } « En retard » : saisie reçue plus de 15 minutes après l'heure indiquée.`,
    },
    {
      kind: "para",
      size: 9,
      bold: comp.incompleteDays.length > 0,
      text: comp.incompleteDays.length
        ? `${comp.incompleteDays.length} jour${comp.incompleteDays.length > 1 ? "s" : ""} incomplet${comp.incompleteDays.length > 1 ? "s" : ""} : ${frDays(comp.incompleteDays.map((d) => d.day))}.`
        : "Aucun jour incomplet.",
    },
    ...(comp.incompleteDays.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Jour", width: 1.4 },
              { label: "Manquant", width: 5 },
              { label: "Action corrective", width: 3 },
            ],
            rows: comp.incompleteDays.map((d) => [
              fr(d.day),
              d.details.join(", "),
              // Une liste oubliée n'ouvre pas d'écart automatique : rien n'est à réclamer pour elle seule.
              d.corrective ?? (d.temperatures || d.cleaning ? "AUCUNE ACTION CORRECTIVE ENREGISTRÉE" : "-"),
            ]),
            size: 8,
          },
        ]
      : []),
  ];
}
