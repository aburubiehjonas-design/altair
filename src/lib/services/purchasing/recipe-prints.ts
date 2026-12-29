/**
 * Fiches techniques en PDF (tour 107 de l'appli Commande) : les mêmes documents que les pages imprimées depuis un
 * navigateur, pour les applications des stores où la commande d'impression n'existe pas.
 */
import QRCode from "qrcode";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { allergenMatrix, getAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";
import { getRecipe, productionPlan } from "@/lib/services/purchasing/recipes-lecture";
import {
  D,
  Money,
  PORTION_UNIT,
  convertQuantity,
  formatEUR,
  formatQuantity,
  formatUnitPrice,
  grossQuantity,
} from "@/lib/finance";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { allergenLabel } from "@/lib/recipes/allergens";
import { uncheckedAllergens } from "@/lib/recipes/recipe-allergens";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { dateFr } from "@/lib/format/premier-du-mois";

export interface PrintedFile {
  bytes: Uint8Array;
  fileName: string;
}
type Recipe = NonNullable<Awaited<ReturnType<typeof getRecipe>>>;

const MISSING = "Donnée manquante";
const longDay = (d: Date) =>
  dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(d);
const portions = (n: string) => pluriel(formatQuantity(n), "portion");
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",").replace(/^-/, "−")} %`;
const courseLabel = (code: string) => COURSES.find((c) => c.code === code)?.label ?? code;
/** Nom de fichier lisible : sans barre, guillemet ni retour à la ligne. */
const named = (what: string, name?: string) =>
  `${[what, name]
    .filter(Boolean)
    .join(" - ")
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)}.pdf`;

/** Fiche de fabrication pour le nombre de portions demandé : la page et son PDF calculent la même chose. */
export async function productionSheet(ctx: AccessContext, id: string, asked: string | null, dbx: DB = defaultDb) {
  const data = await getRecipe(ctx, id, dbx);
  if (!data) return null;
  const { recipe: r, lines, allergens } = data;
  const base = new D(r.portions);
  const raw = asked === null ? "" : typedNumber(asked, "");
  const wanted = /^\d{1,5}(\.\d{1,2})?$/.test(raw) && new D(raw).gt(0) ? new D(raw) : base;
  const factor = wanted.div(base);
  // Portions de la préparation à produire pour une ligne (lien vers sa propre fiche de fabrication).
  const subPortions = async (subId: string, q: D, unit: string): Promise<string | null> => {
    if (unit === PORTION_UNIT) return q.toDecimalPlaces(2, D.ROUND_UP).toString();
    const sub = await getRecipe(ctx, subId, dbx);
    if (!sub?.recipe.yieldQuantity || !sub.recipe.yieldUnit) return null;
    try {
      return convertQuantity(q, unit, sub.recipe.yieldUnit)
        .div(sub.recipe.yieldQuantity)
        .times(sub.recipe.portions)
        .toDecimalPlaces(2, D.ROUND_UP)
        .toString();
    } catch {
      return null;
    }
  };
  const rows = await Promise.all(
    lines.map(async (l) => {
      const q = new D(grossQuantity(l.line.quantity, l.line.wastePct)).times(factor);
      const net = l.line.wastePct ? new D(l.line.quantity).times(factor) : null;
      return { l, q, net, link: l.kind === "recipe" ? await subPortions(l.line.subRecipeId!, q, l.line.unit) : null };
    }),
  );
  return {
    recipe: r,
    allergens,
    rows,
    base,
    wanted,
    factor,
    /** Nombre demandé mais illisible : le dire, au lieu d'afficher la recette de base comme si c'était la bonne. */
    unread: raw !== "" && wanted === base,
    course: courseLabel(r.course),
  };
}

function allergenBlocks(a: Recipe["allergens"]): Block[] {
  const unchecked = uncheckedAllergens(a);
  const lines = [
    ...(a.contains.length ? [`Contient : ${a.contains.map(allergenLabel).join(", ")}`] : []),
    ...(a.traces.length ? [`Traces possibles : ${a.traces.map(allergenLabel).join(", ")}`] : []),
    ...(unchecked ? [unchecked] : []),
  ];
  return [
    { kind: "heading", text: "Allergènes" },
    { kind: "para", text: lines.length ? lines.join("\n") : "Aucun des 14 allergènes déclaré." },
  ];
}
const stepBlocks = (r: Recipe["recipe"]): Block[] => [
  ...(r.steps.length
    ? ([
        { kind: "heading", text: "Étapes" },
        ...r.steps.map((s, i) => ({ kind: "para", text: `${i + 1}. ${s}` })),
      ] as Block[])
    : []),
  ...(r.method
    ? ([
        { kind: "heading", text: "Notes, dressage, conservation" },
        { kind: "para", text: r.method },
      ] as Block[])
    : []),
];

export async function productionSheetPdf(
  ctx: AccessContext,
  id: string,
  asked: string | null,
  org: string,
  dbx: DB = defaultDb,
): Promise<PrintedFile | null> {
  const s = await productionSheet(ctx, id, asked, dbx);
  if (!s) return null;
  const { recipe: r, factor, wanted } = s;
  const about = [
    `Pour ${portions(wanted.toString())}`,
    ...(factor.eq(1) ? [] : [`recette de base × ${formatQuantity(factor.toDecimalPlaces(3, D.ROUND_HALF_UP))}`]),
    ...(r.yieldQuantity && r.yieldUnit
      ? [`rendement ${kitchenQty(new D(r.yieldQuantity).times(factor), r.yieldUnit)}`]
      : []),
  ].join(" · ");
  const bytes = await renderPdf(
    [
      { kind: "title", text: r.name },
      { kind: "subtitle", text: `Fiche de fabrication · ${s.course}\n${about}` },
      { kind: "heading", text: "Ingrédients" },
      s.rows.length
        ? {
            kind: "table",
            size: 10,
            columns: [
              { label: "Ingrédient", width: 60 },
              { label: "Quantité", width: 40, align: "right" },
            ],
            rows: s.rows.map(({ l, q, net }) => [
              `${l.name}${l.kind === "recipe" ? " (préparation)" : ""}`,
              `${kitchenQty(q, l.line.unit)}${net ? `\nbrut · net ${kitchenQty(net, l.line.unit)} (perte ${formatQuantity(l.line.wastePct!)} %)` : ""}`,
            ]),
          }
        : { kind: "para", text: "Aucun ingrédient." },
      ...stepBlocks(r),
      ...allergenBlocks(s.allergens),
    ],
    { title: `Fiche de fabrication · ${r.name}`, author: org, footer: `${org} · Édité le ${longDay(new Date())}` },
  );
  return { bytes, fileName: named("Fiche de fabrication", r.name) };
}

export async function recipePdf(
  ctx: AccessContext,
  id: string,
  org: string,
  dbx: DB = defaultDb,
): Promise<PrintedFile | null> {
  const data = await getRecipe(ctx, id, dbx);
  if (!data) return null;
  const { recipe: r, lines, cost, shares, allergens } = data;
  const about = [
    courseLabel(r.course),
    portions(r.portions),
    ...(r.yieldQuantity && r.yieldUnit ? [`rendement ${kitchenQty(new D(r.yieldQuantity), r.yieldUnit)}`] : []),
    ...(r.archivedAt ? ["archivée"] : []),
  ].join(" · ");
  const bytes = await renderPdf(
    [
      { kind: "title", text: r.name },
      { kind: "subtitle", text: `Fiche technique · ${about}` },
      { kind: "heading", text: "Ingrédients" },
      lines.length
        ? {
            kind: "table",
            size: 9,
            columns: [
              { label: "Ingrédient", width: 38 },
              { label: "Quantité", width: 22, align: "right" },
              { label: "Prix HT", width: 20, align: "right" },
              { label: "Coût", width: 12, align: "right" },
              { label: "Part", width: 11, align: "right" },
            ],
            rows: lines.map((l, i) => [
              `${l.name}${l.kind === "recipe" ? " (préparation)" : ""}`,
              `${kitchenQty(new D(l.line.quantity), l.line.unit)}${
                l.line.wastePct
                  ? `\nnet · brut ${kitchenQty(new D(grossQuantity(l.line.quantity, l.line.wastePct)), l.line.unit)}`
                  : ""
              }`,
              l.kind === "recipe"
                ? "voir la fiche"
                : l.price
                  ? `${formatUnitPrice(l.price.price)} / ${l.itemUnit}${l.price.source === "catalogue" ? " (catalogue)" : ""}`
                  : MISSING,
              cost.lineCosts[i] ? formatEUR(cost.lineCosts[i]!.round()) : "—",
              shares[i] ? pct(shares[i]!) : "—",
            ]),
          }
        : { kind: "para", text: "Aucun ingrédient." },
      { kind: "heading", text: "Coût de revient" },
      {
        kind: "table",
        size: 9,
        columns: [
          { label: "Au dernier prix d'achat connu", width: 60 },
          { label: "Montant", width: 40, align: "right" },
        ],
        rows: [
          ["Coût matière total", cost.totalCost ? formatEUR(cost.totalCost) : MISSING],
          ["Coût par portion", cost.costPerPortion ? formatEUR(cost.costPerPortion) : MISSING],
          ["Prix de vente TTC", r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : "Non renseigné"],
          ["Coût nourriture", cost.foodCostPct ? pct(cost.foodCostPct) : "—"],
        ],
      },
      {
        kind: "para",
        size: 8,
        text: `${cost.missingPrices > 0 ? `${pluriel(cost.missingPrices, "ingrédient")} sans prix d'achat : coût incomplet. ` : ""}${lines.flatMap((l) => (l.issue ? [`Coût inconnu : ${l.issue} `] : [])).join("")}Estimation de gestion, non validée par la comptabilité.`,
      },
      ...allergenBlocks(allergens),
      ...stepBlocks(r),
    ],
    { title: `Fiche technique · ${r.name}`, author: org, footer: `${org} · Édité le ${longDay(new Date())}` },
  );
  return { bytes, fileName: named("Fiche technique", r.name) };
}

/** Matrice des allergènes, en toutes lettres : quatorze colonnes penchées ne se lisent pas sur une feuille en hauteur. */
export async function allergenMatrixPdf(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<PrintedFile> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const { dishes, updatedAt } = await allergenMatrix(ctx, dbx);
  const names = (codes: readonly string[]) => (codes.length ? codes.map(allergenLabel).join(", ") : "—");
  const bytes = await renderPdf(
    [
      { kind: "title", text: "Allergènes" },
      {
        kind: "subtitle",
        text: `${est.name} · Allergènes à déclaration obligatoire (règlement UE 1169/2011)\nÉdité le ${longDay(new Date())}${updatedAt ? ` · fiches mises à jour le ${longDay(updatedAt)}` : ""}`,
      },
      dishes.length
        ? {
            kind: "table",
            size: 9,
            columns: [
              { label: "Plat", width: 30 },
              { label: "Contient", width: 34 },
              { label: "Peut contenir (traces)", width: 24 },
              { label: "À vérifier", width: 24 },
            ],
            rows: dishes.map((d) => [d.name, names(d.contains), names(d.traces), d.undeclared.join(", ") || "—"]),
          }
        : { kind: "para", text: "Aucun plat vendu." },
      {
        kind: "para",
        size: 8,
        text: "« À vérifier » : produits dont les allergènes n'ont pas encore été vérifiés sur l'étiquette ; ces plats ne sont jamais présentés comme sans allergène. Information à vérifier par l'exploitant ; en cas d'allergie, le client le signale au personnel.",
      },
    ],
    { title: "Allergènes", author: est.name, footer: est.name },
  );
  return { bytes, fileName: named("Allergènes", est.name) };
}

/** Affichette à poser en salle : le QR de la page des clients. `null` tant que la page n'est pas activée. */
export async function allergenPosterPdf(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  dbx: DB = defaultDb,
): Promise<PrintedFile | null> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const page = await getAllergenPage(ctx, est.id, dbx);
  if (!page?.enabled) return null;
  const url = `${origin}/allergenes/${page.token}`;
  const bytes = await renderPdf(
    [
      { kind: "space", size: 60 },
      { kind: "para", bold: true, align: "center", size: 30, text: "Allergènes" },
      { kind: "para", align: "center", size: 16, text: est.name },
      { kind: "space", size: 20 },
      // Imprimé sur 9 cm : 400 points suffisent, et l'image se prépare cinq fois plus vite que 900 (C10-116).
      { kind: "qr", png: new Uint8Array(await QRCode.toBuffer(url, { margin: 1, width: 400 })), side: 260 },
      {
        kind: "para",
        align: "center",
        size: 14,
        text: "Scannez ce code avec votre téléphone pour voir les allergènes de nos plats.",
      },
      { kind: "para", align: "center", size: 11, text: "En cas d'allergie, signalez-le aussi à notre équipe." },
      { kind: "space", size: 10 },
      { kind: "para", align: "center", size: 9, text: url },
    ],
    { title: `QR allergènes · ${est.name}`, author: est.name, footer: est.name },
  );
  return { bytes, fileName: named("QR allergènes", est.name) };
}

export async function productionPlanPdf(
  ctx: AccessContext,
  plan: { recipeId: string; servings: number }[],
  org: string,
  dbx: DB = defaultDb,
): Promise<PrintedFile> {
  const { dishes, result } = await productionPlan(ctx, plan, dbx);
  const planned = new Map(plan.map((p) => [p.recipeId, p.servings]));
  const list = (title: string, rows: { name: string; quantity: string; unit: string }[], empty: string): Block[] => [
    { kind: "heading", text: title },
    rows.length
      ? {
          kind: "table",
          size: 10,
          columns: [
            { label: "Fait", width: 10 },
            { label: "Nom", width: 60 },
            { label: "Quantité", width: 30, align: "right" },
          ],
          rows: rows.map((p) => ["[   ]", p.name, kitchenQty(new D(p.quantity), p.unit)]),
        }
      : { kind: "para", text: empty },
  ];
  const bytes = await renderPdf(
    [
      { kind: "title", text: "Mise en place" },
      {
        kind: "subtitle",
        text:
          dishes
            .filter((d) => planned.has(d.id))
            .map((d) => `${d.name} : ${pluriel(planned.get(d.id)!, "couvert")}`)
            .join(" · ") || "Aucun plat demandé",
      },
      ...(result.unknownYield.length
        ? ([
            {
              kind: "para",
              bold: true,
              text: `Rendement à compléter dans leur fiche, produits non comptés : ${result.unknownYield.join(", ")}.`,
            },
          ] as Block[])
        : []),
      ...list("Préparations à faire", result.preparations, "Aucune préparation de base dans ces plats."),
      ...list("Produits à sortir", result.products, "Aucun produit dans ces fiches."),
      {
        kind: "para",
        size: 8,
        text: "Quantités brutes (pertes de préparation comprises), calculées depuis les fiches techniques : à ajuster selon le service.",
      },
    ],
    { title: "Mise en place", author: org, footer: `${org} · Édité le ${longDay(new Date())}` },
  );
  return { bytes, fileName: named("Mise en place") };
}
