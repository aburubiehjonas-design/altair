/**
 * Démonstration « tout relié » du super-administrateur (bouton « Démonstration », src/lib/demo/demo-mode.ts) :
 * compléments de src/lib/demo/build.ts pour que chaque écran affiche des chiffres, comme si la caisse, la comptabilité,
 * la banque, Google, Meta et les plateformes de réservation étaient reliées.
 *
 * - Ventes au ticket (format pivot v2) : produits, serveurs, services, moyens de paiement, couverts, sur les 45 derniers jours
 *   et la même période un an plus tôt (comparaisons N-1) ; ailleurs une ligne par catégorie et par service (historique N-2).
 * - Achats : fournisseurs, factures mensuelles ligne à ligne avec hausse de prix, copies « Pennylane » (lecture seule simulée).
 * - Fiches techniques reliées aux produits vendus (marges, menu engineering, stock théorique).
 * - Équipe complète, plannings validés depuis l'embauche (masse salariale estimée), coefficient de charges.
 * - Avis clients et publications Instagram / Facebook (statistiques fictives).
 *
 * Données 100 % fictives, déterministes (graine fixe), uniquement dans une organisation `is_demo = true`.
 * Aucun appel externe : les publications « publiées » n'ont jamais quitté ALTAIR.
 */
import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { importSalesFile } from "@/lib/services/sales";
import { createInvoice, createSupplier } from "@/lib/services/purchases";
import { saveRecipe } from "@/lib/services/stock";
import { recordLoss } from "@/lib/services/products";
import { setProductMapping } from "@/lib/services/sales-recipes";
import { createEmployee } from "@/lib/services/team";
import { savePayrollParameters } from "@/lib/services/payroll-cost";
import { addReview, saveReply } from "@/lib/services/reputation";
import { mondayOf } from "@/lib/team/planning";
import { createLead, setStage } from "@/lib/services/commercial";
import { parisInstant } from "@/lib/social/rules";

type Est = { id: string; name: string };
interface Product { cat: string; name: string; ttc: number; vat: 10 | 20; kind: "main" | "starter" | "dessert" | "soft" | "alcohol" | "coffee"; weight: number; midiOnly?: boolean }

const BRASSERIE_MENU: Product[] = [
  { cat: "Entrées", name: "Œuf mayonnaise", ttc: 7.5, vat: 10, kind: "starter", weight: 3 },
  { cat: "Entrées", name: "Soupe à l'oignon", ttc: 9, vat: 10, kind: "starter", weight: 2 },
  { cat: "Cuisine", name: "Formule midi", ttc: 19.9, vat: 10, kind: "main", weight: 6, midiOnly: true },
  { cat: "Cuisine", name: "Entrecôte frites", ttc: 26.5, vat: 10, kind: "main", weight: 5 },
  { cat: "Cuisine", name: "Blanquette de veau", ttc: 22, vat: 10, kind: "main", weight: 4 },
  { cat: "Cuisine", name: "Burger maison", ttc: 19.5, vat: 10, kind: "main", weight: 5 },
  { cat: "Cuisine", name: "Pavé de saumon", ttc: 23, vat: 10, kind: "main", weight: 3 },
  { cat: "Cuisine", name: "Salade César", ttc: 17.5, vat: 10, kind: "main", weight: 3 },
  { cat: "Desserts", name: "Crème brûlée", ttc: 8.5, vat: 10, kind: "dessert", weight: 4 },
  { cat: "Desserts", name: "Tarte Tatin", ttc: 9, vat: 10, kind: "dessert", weight: 3 },
  { cat: "Desserts", name: "Café gourmand", ttc: 10.5, vat: 10, kind: "dessert", weight: 3 },
  { cat: "Boissons sans alcool", name: "Eau minérale 75 cl", ttc: 6, vat: 10, kind: "soft", weight: 4 },
  { cat: "Boissons sans alcool", name: "Coca-Cola", ttc: 4.5, vat: 10, kind: "soft", weight: 3 },
  { cat: "Boissons sans alcool", name: "Café", ttc: 2.4, vat: 10, kind: "coffee", weight: 1 },
  { cat: "Boissons alcoolisées", name: "Verre de vin rouge", ttc: 7, vat: 20, kind: "alcohol", weight: 5 },
  { cat: "Boissons alcoolisées", name: "Pinte de bière", ttc: 8, vat: 20, kind: "alcohol", weight: 4 },
  { cat: "Boissons alcoolisées", name: "Bouteille de Bordeaux", ttc: 34, vat: 20, kind: "alcohol", weight: 1 },
];
const CAFE_MENU: Product[] = [
  { cat: "Cuisine", name: "Formule midi", ttc: 15.5, vat: 10, kind: "main", weight: 6, midiOnly: true },
  { cat: "Cuisine", name: "Croque-monsieur", ttc: 11, vat: 10, kind: "main", weight: 5 },
  { cat: "Cuisine", name: "Quiche du jour", ttc: 12, vat: 10, kind: "main", weight: 4 },
  { cat: "Desserts", name: "Cookie", ttc: 3.5, vat: 10, kind: "dessert", weight: 4 },
  { cat: "Desserts", name: "Cheesecake", ttc: 6.5, vat: 10, kind: "dessert", weight: 3 },
  { cat: "Boissons sans alcool", name: "Cappuccino", ttc: 4.2, vat: 10, kind: "soft", weight: 4 },
  { cat: "Boissons sans alcool", name: "Jus d'orange pressé", ttc: 5.5, vat: 10, kind: "soft", weight: 3 },
  { cat: "Boissons sans alcool", name: "Thé", ttc: 3.8, vat: 10, kind: "soft", weight: 2 },
  { cat: "Boissons sans alcool", name: "Café", ttc: 2.2, vat: 10, kind: "coffee", weight: 1 },
  { cat: "Boissons alcoolisées", name: "Verre de vin", ttc: 6, vat: 20, kind: "alcohol", weight: 3 },
  { cat: "Boissons alcoolisées", name: "Bière pression", ttc: 6.5, vat: 20, kind: "alcohol", weight: 3 },
];

const SEASON = [0.82, 0.86, 0.95, 1.02, 1.08, 1.1, 1.05, 0.8, 1.0, 1.03, 0.98, 1.12] as const;
function addDays(iso: string, n: number) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const fr = (n: number) => n.toFixed(2).replace(".", ",");

function pick<T extends { weight: number }>(list: T[], r: number): T {
  const total = list.reduce((s, x) => s + x.weight, 0);
  let x = r * total;
  for (const it of list) { x -= it.weight; if (x <= 0) return it; }
  return list[list.length - 1]!;
}

const HEADER = "type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;remise_ttc;offert_ttc;couverts;mode_paiement";

/** Ventes au ticket d'un établissement, importées mois par mois par le vrai parcours d'import (format v2). */
async function importTicketSales(ctx: AccessContext, est: Est, menu: Product[], o: { scale: number; closedSunday: boolean; servers: string[]; code: string; today: string; historyStart: string; detailDays: number; rnd: () => number }) {
  const { today, rnd } = o;
  const byMonth = new Map<string, string[]>();
  // Détail au ticket sur les derniers jours ET sur la même période un an plus tôt (comparaisons N-1 justes) ;
  // ailleurs, une ligne par catégorie et par service (montants et couverts justes, détail des produits non repris).
  const detailFrom = addDays(today, -o.detailDays);
  const detailFromN1 = addDays(detailFrom, -364), detailToN1 = addDays(today, -364 + 7);
  let n = 0;
  for (let date = o.historyStart; date <= today; date = addDays(date, 1)) {
    const dow = new Date(date + "T00:00:00Z").getUTCDay();
    if (o.closedSunday && dow === 0) continue;
    const yearsAgo = (Date.parse(today) - Date.parse(date)) / (365 * 86_400_000);
    const act = SEASON[Number(date.slice(5, 7)) - 1]! * Math.pow(1 / 1.06, yearsAgo) * (dow === 5 || dow === 6 ? 1.35 : dow === 1 ? 0.8 : 1);
    const lines = byMonth.get(date.slice(0, 7)) ?? [];
    byMonth.set(date.slice(0, 7), lines);
    for (const service of ["Midi", "Soir"] as const) {
      const covers = Math.max(2, Math.round((service === "Midi" ? 75 : 65) * (0.85 + rnd() * 0.3) * o.scale * act));
      const items = menu.filter((p) => service === "Midi" || !p.midiOnly);
      const mains = items.filter((p) => p.kind === "main"), starters = items.filter((p) => p.kind === "starter"), desserts = items.filter((p) => p.kind === "dessert");
      const softs = items.filter((p) => p.kind === "soft"), alcohols = items.filter((p) => p.kind === "alcohol"), coffee = items.find((p) => p.kind === "coffee");
      const detailed = date >= detailFrom || (date >= detailFromN1 && date <= detailToN1);
      // Ticket = une table ; hors période détaillée, un ticket par service (montants et couverts justes, détail par produit non repris).
      const tables: number[] = [];
      if (detailed) { let left = covers; while (left > 0) { const c = Math.min(left, 1 + Math.floor(rnd() * 4)); tables.push(c); left -= c; } }
      else tables.push(covers);
      tables.forEach((c, ti) => {
        const ref = `${o.code}-${date.replace(/-/g, "")}-${service[0]}${String(ti + 1).padStart(3, "0")}`;
        const basket = new Map<Product, number>();
        const add = (p: Product | undefined, q = 1) => { if (p) basket.set(p, (basket.get(p) ?? 0) + q); };
        for (let k = 0; k < c; k++) {
          add(pick(mains, rnd()));
          if (starters.length && rnd() < 0.3) add(pick(starters, rnd()));
          if (rnd() < 0.45) add(pick(desserts, rnd()));
          if (rnd() < (service === "Soir" ? 0.75 : 0.45)) add(pick(alcohols, rnd())); else if (rnd() < 0.7) add(pick(softs, rnd()));
          if (rnd() < 0.55) add(coffee);
        }
        const hour = service === "Midi" ? `${12 + Math.floor(rnd() * 2)}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}` : `${19 + Math.floor(rnd() * 3)}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}`;
        const server = o.servers[(ti + (service === "Soir" ? 1 : 0)) % o.servers.length]!;
        const pay = rnd() < 0.78 ? "CB" : service === "Midi" && rnd() < 0.5 ? "Ticket restaurant" : "Espèces";
        let line = 0;
        let first = true;
        if (!detailed) {
          // Journée résumée : une ligne par catégorie (quantité = articles, montant = somme des articles).
          const byCat = new Map<string, { q: number; amount: number; vat: number }>();
          for (const [p, q] of basket) { const c0 = byCat.get(p.cat) ?? { q: 0, amount: 0, vat: p.vat }; c0.q += q; c0.amount += p.ttc * q; byCat.set(p.cat, c0); }
          for (const [cat, v] of byCat) {
            lines.push(`article;${date};${hour};${ref};${++line};${service};sur place;;;${cat};${cat} (journée résumée);${v.q};${fr(v.amount)};${v.vat};;;${first ? c : ""};${pay}`);
            first = false;
            n++;
          }
          return;
        }
        for (const [p, q] of basket) {
          line++;
          const gift = detailed && p.kind === "coffee" && rnd() < 0.05;
          const discount = detailed && !gift && p.kind === "main" && rnd() < 0.03 ? Math.round(p.ttc * q * 10) / 100 : 0;
          const amount = gift ? 0 : p.ttc * q - discount;
          const label = p.name;
          lines.push(`article;${date};${hour};${ref};${line};${service};sur place;${server};${detailed ? 1 + ((ti * 7) % 18) : ""};${p.cat};${label};${q};${fr(amount)};${p.vat};${discount ? fr(discount) : ""};${gift ? fr(p.ttc * q) : ""};${first ? c : ""};${pay}`);
          first = false;
          n++;
        }
      });
    }
  }
  for (const [month, lines] of [...byMonth].sort()) {
    if (!lines.length) continue;
    const r = await importSalesFile(ctx, { establishmentId: est.id, fileName: `caisse-${o.code.toLowerCase()}-${month}.csv`, content: [HEADER, ...lines].join("\n"), today, format: "v2" });
    if (!r.ok) throw new Error(`Import démo refusé (${est.name}, ${month}) : ${JSON.stringify(r.errors.slice(0, 3))}`);
  }
  return n;
}

/** Ingrédients achetés (prix HT de départ, unité d'achat, catégorie) et fournisseur. */
const INGREDIENTS = [
  { name: "Bœuf entrecôte", unit: "kg", price: 24.5, cat: "food", supplier: "boucher" },
  { name: "Veau épaule", unit: "kg", price: 16.8, cat: "food", supplier: "boucher" },
  { name: "Steak haché 150 g", unit: "pièce", price: 1.95, cat: "food", supplier: "boucher" },
  { name: "Pavé de saumon", unit: "kg", price: 21.4, cat: "food", supplier: "maree" },
  { name: "Pommes de terre", unit: "kg", price: 1.15, cat: "food", supplier: "primeur" },
  { name: "Salade romaine", unit: "pièce", price: 1.3, cat: "food", supplier: "primeur" },
  { name: "Oignons", unit: "kg", price: 1.6, cat: "food", supplier: "primeur" },
  { name: "Pommes Golden", unit: "kg", price: 2.2, cat: "food", supplier: "primeur" },
  { name: "Œufs frais", unit: "pièce", price: 0.28, cat: "food", supplier: "cremier" },
  { name: "Crème 35 %", unit: "L", price: 4.6, cat: "food", supplier: "cremier" },
  { name: "Beurre doux", unit: "kg", price: 9.8, cat: "food", supplier: "cremier" },
  { name: "Pain burger", unit: "pièce", price: 0.42, cat: "food", supplier: "grossiste" },
  { name: "Farine T55", unit: "kg", price: 1.1, cat: "food", supplier: "grossiste" },
  { name: "Café en grains", unit: "kg", price: 17.5, cat: "beverage", supplier: "grossiste" },
  { name: "Eau minérale 75 cl", unit: "bouteille", price: 0.62, cat: "beverage", supplier: "cave" },
  { name: "Coca-Cola 33 cl", unit: "bouteille", price: 0.71, cat: "beverage", supplier: "cave" },
  { name: "Vin rouge AOP", unit: "bouteille", price: 5.9, cat: "beverage", supplier: "cave" },
  { name: "Bordeaux supérieur", unit: "bouteille", price: 9.4, cat: "beverage", supplier: "cave" },
  { name: "Bière pression fût 30 L", unit: "fût", price: 118, cat: "beverage", supplier: "cave" },
  { name: "Lait entier", unit: "L", price: 1.05, cat: "food", supplier: "cremier" },
  { name: "Oranges à jus", unit: "kg", price: 2.1, cat: "food", supplier: "primeur" },
] as const;
const SUPPLIERS = { boucher: "Boucherie fictive (démo)", maree: "Marée fictive (démo)", primeur: "Primeur fictif (démo)", cremier: "Crémerie fictive (démo)", grossiste: "Épicerie en gros fictive (démo)", cave: "Cave fictive (démo)" } as const;

/** Fiches techniques (quantités pour 1 portion) des produits vendus. */
const RECIPES: { name: string; course: string; ttc: number; lines: [string, string, string][] }[] = [
  { name: "Entrecôte frites", course: "plat", ttc: 26.5, lines: [["Bœuf entrecôte", "0.28", "kg"], ["Pommes de terre", "0.3", "kg"], ["Beurre doux", "0.02", "kg"]] },
  { name: "Blanquette de veau", course: "plat", ttc: 22, lines: [["Veau épaule", "0.25", "kg"], ["Crème 35 %", "0.08", "L"], ["Oignons", "0.05", "kg"]] },
  { name: "Burger maison", course: "plat", ttc: 19.5, lines: [["Steak haché 150 g", "1", "pièce"], ["Pain burger", "1", "pièce"], ["Pommes de terre", "0.25", "kg"], ["Salade romaine", "0.1", "pièce"]] },
  { name: "Pavé de saumon", course: "plat", ttc: 23, lines: [["Pavé de saumon", "0.18", "kg"], ["Pommes de terre", "0.2", "kg"], ["Beurre doux", "0.02", "kg"]] },
  { name: "Salade César", course: "plat", ttc: 17.5, lines: [["Salade romaine", "0.5", "pièce"], ["Œufs frais", "1", "pièce"], ["Pain burger", "0.5", "pièce"]] },
  { name: "Formule midi", course: "plat", ttc: 19.9, lines: [["Veau épaule", "0.18", "kg"], ["Pommes de terre", "0.25", "kg"], ["Crème 35 %", "0.05", "L"]] },
  { name: "Œuf mayonnaise", course: "entree", ttc: 7.5, lines: [["Œufs frais", "2", "pièce"], ["Salade romaine", "0.1", "pièce"]] },
  { name: "Soupe à l'oignon", course: "entree", ttc: 9, lines: [["Oignons", "0.2", "kg"], ["Beurre doux", "0.015", "kg"], ["Pain burger", "0.5", "pièce"]] },
  { name: "Crème brûlée", course: "dessert", ttc: 8.5, lines: [["Crème 35 %", "0.12", "L"], ["Œufs frais", "2", "pièce"]] },
  { name: "Tarte Tatin", course: "dessert", ttc: 9, lines: [["Pommes Golden", "0.2", "kg"], ["Beurre doux", "0.03", "kg"], ["Farine T55", "0.05", "kg"]] },
  { name: "Café gourmand", course: "dessert", ttc: 10.5, lines: [["Café en grains", "0.008", "kg"], ["Crème 35 %", "0.04", "L"], ["Farine T55", "0.03", "kg"]] },
  { name: "Croque-monsieur", course: "plat", ttc: 11, lines: [["Pain burger", "1", "pièce"], ["Beurre doux", "0.02", "kg"], ["Lait entier", "0.05", "L"]] },
  { name: "Quiche du jour", course: "plat", ttc: 12, lines: [["Œufs frais", "2", "pièce"], ["Crème 35 %", "0.06", "L"], ["Farine T55", "0.06", "kg"]] },
  { name: "Cappuccino", course: "boisson", ttc: 4.2, lines: [["Café en grains", "0.008", "kg"], ["Lait entier", "0.15", "L"]] },
  { name: "Jus d'orange pressé", course: "boisson", ttc: 5.5, lines: [["Oranges à jus", "0.4", "kg"]] },
  { name: "Café", course: "boisson", ttc: 2.4, lines: [["Café en grains", "0.008", "kg"]] },
  { name: "Verre de vin rouge", course: "boisson", ttc: 7, lines: [["Vin rouge AOP", "0.2", "bouteille"]] },
  { name: "Bouteille de Bordeaux", course: "boisson", ttc: 34, lines: [["Bordeaux supérieur", "1", "bouteille"]] },
  { name: "Eau minérale 75 cl", course: "boisson", ttc: 6, lines: [["Eau minérale 75 cl", "1", "bouteille"]] },
  { name: "Coca-Cola", course: "boisson", ttc: 4.5, lines: [["Coca-Cola 33 cl", "1", "bouteille"]] },
];

export async function populateShowcase(ctx: AccessContext, today: string, ests: { brasserie: Est; cafe: Est }, log: (line: string) => void = () => {}) {
  const rnd = ((seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; })(20261201);
  const historyStart = `${Number(today.slice(0, 4)) - 2}-01-01`;
  const { brasserie, cafe } = ests;
  const t0 = Date.now();

  // 1. Équipe complète (fictive) et plannings validés depuis l'embauche.
  const team = [
    { est: brasserie, team: "Cuisine", firstName: "Malik", birthName: "Fictif", position: "Second de cuisine", level: "III", hours: "39", rate: "14,20" },
    { est: brasserie, team: "Cuisine", firstName: "Inès", birthName: "Exemple", position: "Cuisinière", level: "II", hours: "39", rate: "13,10" },
    { est: brasserie, team: "Cuisine", firstName: "Hugo", birthName: "Modèle", position: "Plongeur", level: "I", hours: "35", rate: "12,10" },
    { est: brasserie, team: "Salle", firstName: "Julie", birthName: "Essai", position: "Serveuse", level: "I", hours: "39", rate: "12,40" },
    { est: brasserie, team: "Salle", firstName: "Yanis", birthName: "Démo", position: "Serveur", level: "I", hours: "35", rate: "12,20" },
    { est: brasserie, team: "Salle", firstName: "Emma", birthName: "Fictive", position: "Barmaid", level: "II", hours: "39", rate: "12,90" },
    { est: brasserie, team: "Direction", firstName: "Paul", birthName: "Exemple", position: "Directeur de salle", level: "V", hours: "39", rate: "19,50" },
    { est: cafe, team: "Salle", firstName: "Zoé", birthName: "Modèle", position: "Serveuse", level: "I", hours: "35", rate: "12,20" },
    { est: cafe, team: "Cuisine", firstName: "Nathan", birthName: "Essai", position: "Cuisinier", level: "II", hours: "35", rate: "12,80" },
  ] as const;
  for (const p of team) {
    await createEmployee(ctx, { establishmentId: p.est.id, team: p.team, firstName: p.firstName, birthName: p.birthName, email: `${p.firstName.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}.demo@exemple.invalid`,
      contract: { kind: "cdi", startDate: historyStart, endDate: null, cddReason: null, position: p.position, level: p.level, step: "1", weeklyHours: p.hours, hourlyRateGross: p.rate } });
  }
  // Contrats des CDI déjà présents (build.ts) avancés au début de l'historique : leurs heures comptent aussi.
  await db.update(schema.employeeContracts).set({ startDate: historyStart })
    .where(and(eq(schema.employeeContracts.organizationId, ctx.organizationId), eq(schema.employeeContracts.kind, "cdi")));
  const emps = await db.select({ id: schema.employees.id, est: schema.employees.establishmentId, team: schema.employees.team, firstName: schema.employees.firstName, start: schema.employeeContracts.startDate, end: schema.employeeContracts.endDate, kind: schema.employeeContracts.kind })
    .from(schema.employees).innerJoin(schema.employeeContracts, eq(schema.employeeContracts.employeeId, schema.employees.id))
    .where(eq(schema.employees.organizationId, ctx.organizationId));
  const monday = mondayOf(today);
  const shifts: (typeof schema.shifts.$inferInsert)[] = [];
  for (const e of emps) {
    if (e.kind === "extra") continue;
    const from = e.start > historyStart ? e.start : historyStart;
    const until = addDays(monday, 13); // planning de cette semaine et de la suivante
    for (let d = from; d <= until && (!e.end || d <= e.end); d = addDays(d, 1)) {
      const dow = new Date(d + "T00:00:00Z").getUTCDay();
      // Deux jours de repos consécutifs propres à chaque salarié : l'établissement tourne tous les jours (le café ferme le dimanche).
      const rest = emps.indexOf(e) % 6 + 1;
      const off = (e.est === cafe.id && dow === 0) || dow === rest % 7 || dow === (rest + 1) % 7;
      if (off) continue;
      // Planning de la semaine en cours déjà créé par build.ts pour les premiers salariés : pas de doublon.
      if (d >= monday && ["Camille", "Alex", "Lou"].includes(e.firstName)) continue;
      const past = d < today;
      const am = e.team === "Cuisine" ? { startTime: "09:30", endTime: "14:30" } : { startTime: "11:00", endTime: "15:00" };
      for (const s of [{ ...am, tag: "Matin" }, { startTime: "18:30", endTime: e.est === cafe.id ? "21:00" : "22:30", tag: "Soir" }]) {
        shifts.push({ organizationId: ctx.organizationId, establishmentId: e.est, employeeId: e.id, team: e.team, date: d, ...s, breakMinutes: 0, createdBy: ctx.userId,
          ...(past ? { actualStart: s.startTime, actualEnd: s.endTime, actualBreakMinutes: 0, meals: 1, validatedAt: new Date(`${d}T23:30:00Z`), validatedBy: ctx.userId } : {}) });
      }
    }
  }
  for (let i = 0; i < shifts.length; i += 2000) await db.insert(schema.shifts).values(shifts.slice(i, i + 2000));
  for (const est of [brasserie, cafe]) {
    await db.insert(schema.planningWeeks).values([monday, addDays(monday, 7)].map((w) => ({ organizationId: ctx.organizationId, establishmentId: est.id, weekStart: w, publishedAt: new Date(), publishedBy: ctx.userId })))
      .onConflictDoNothing();
    await savePayrollParameters(ctx, { establishmentId: est.id, effectiveFrom: historyStart, employerChargePct: "42", laborAlertPct: "36", sourceNote: "Taux d'exemple (démonstration)" });
  }
  log(`Équipe et plannings : ${shifts.length} créneaux (${Date.now() - t0} ms)`);

  // 2. Ventes au ticket.
  const salle = (estId: string) => emps.filter((e) => e.est === estId && e.team === "Salle").map((e) => e.firstName);
  const nb = await importTicketSales(ctx, brasserie, BRASSERIE_MENU, { scale: 1, closedSunday: false, servers: salle(brasserie.id), code: "BRA", today, historyStart, detailDays: 45, rnd });
  const nc = await importTicketSales(ctx, cafe, CAFE_MENU, { scale: 0.45, closedSunday: true, servers: salle(cafe.id), code: "CAF", today, historyStart, detailDays: 45, rnd });
  log(`Ventes au ticket : ${nb + nc} lignes (${Date.now() - t0} ms)`);

  // 3. Achats : factures mensuelles par fournisseur (hausse de prix d'environ 4 % par an), sur 14 mois.
  const supplierIds: Record<string, string> = {};
  for (const [k, name] of Object.entries(SUPPLIERS)) supplierIds[k] = (await createSupplier(ctx, { name })).id;
  const pennylane: (typeof schema.pennylaneRecords.$inferInsert)[] = [];
  for (let back = 13; back >= 0; back--) {
    const d = new Date(today.slice(0, 7) + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - back);
    const month = d.toISOString().slice(0, 7);
    // Une facture à la date d'aujourd'hui et au même jour il y a un an : coût des marchandises présent aussi en vue « jour » (N-1).
    const invoiceDate = back === 0 ? today : back === 12 ? `${month}-${today.slice(8)}` : `${month}-${String(8 + Math.floor(rnd() * 15)).padStart(2, "0")}`;
    const drift = Math.pow(1.04, (14 - back) / 12);
    const season = SEASON[d.getUTCMonth()]!;
    for (const est of [brasserie, cafe]) {
      const k = (est === cafe ? 0.4 : 1) * season * (back === 0 ? 0.1 : 1);
      for (const [sup, supplierId] of Object.entries(supplierIds)) {
        const items = INGREDIENTS.filter((i) => i.supplier === sup);
        const lines = items.map((i) => {
          const base = i.unit === "fût" ? 14 : i.unit === "bouteille" ? 260 : i.unit === "pièce" ? 900 : i.unit === "L" ? 120 : 110;
          return { label: `${i.name} (démo)`, category: i.cat, quantity: String(Math.max(1, Math.round(base * k * (0.85 + rnd() * 0.3)))), unit: i.unit, unitPriceHt: (i.price * drift).toFixed(2), vatRate: i.cat === "beverage" && !i.name.startsWith("Eau") && !i.name.startsWith("Coca") && !i.name.startsWith("Café") ? "20" : "5,5", trackPrice: true };
        });
        const number = `DEMO-${sup.slice(0, 3).toUpperCase()}-${est === cafe ? "C" : "B"}-${month.replace("-", "")}`;
        const inv = await createInvoice(ctx, { establishmentId: est.id, supplierId, invoiceNumber: number, invoiceDate, lines });
        const ttc = (inv as { totalTtc?: string }).totalTtc ?? null;
        pennylane.push({ organizationId: ctx.organizationId, establishmentId: est.id, kind: "supplier_invoice", externalId: `demo-${number}`, number, label: `Facture ${SUPPLIERS[sup as keyof typeof SUPPLIERS]}`,
          thirdParty: SUPPLIERS[sup as keyof typeof SUPPLIERS], date: invoiceDate, dueDate: addDays(invoiceDate, 30), amount: ttc, remaining: back <= 1 ? ttc : "0", paymentStatus: back <= 1 ? "unpaid" : "paid", currency: "EUR", raw: { demo: true } });
      }
    }
  }
  // Factures échues : réglées à l'échéance (le reste à payer ne garde que le mois en cours).
  await db.execute(sql`UPDATE purchase_invoices SET paid_at = due_date WHERE organization_id = ${ctx.organizationId} AND due_date < ${addDays(today, -1)}`);
  // Copies « Pennylane » des factures clients (devis acceptés, événements) et des encaissements.
  for (let back = 13; back >= 0; back--) {
    const d = addDays(today, -back * 30 - 5);
    const amount = (1800 + Math.round(rnd() * 2400)).toFixed(2);
    pennylane.push({ organizationId: ctx.organizationId, establishmentId: brasserie.id, kind: "customer_invoice", externalId: `demo-cli-${back}`, number: `FC-DEMO-${String(100 + 14 - back)}`, label: "Privatisation / séminaire (démo)",
      thirdParty: ["Société Exemple (démo)", "Association fictive (démo)", "Cabinet modèle (démo)"][back % 3]!, date: d, dueDate: addDays(d, 30), amount, remaining: back < 1 ? amount : "0", paymentStatus: back < 1 ? "unpaid" : "paid", currency: "EUR", raw: { demo: true } });
  }
  const pl = pennylane.filter((r) => r.amount !== null);
  if (pl.length) await db.insert(schema.pennylaneRecords).values(pl).onConflictDoNothing();
  log(`Achats et copies Pennylane : ${pl.length} pièces (${Date.now() - t0} ms)`);

  // 4. Fiches techniques reliées aux produits vendus.
  const items = await db.select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name }).from(schema.purchaseItems).where(eq(schema.purchaseItems.organizationId, ctx.organizationId));
  const itemId = (n: string) => items.find((i) => i.name === `${n} (démo)`)?.id;
  for (const r of RECIPES) {
    const lines = r.lines.map(([n, quantity, unit]) => ({ itemId: itemId(n) ?? null, quantity, unit })).filter((l) => l.itemId);
    if (!lines.length) continue;
    const saved = await saveRecipe(ctx, null, { name: r.name, course: r.course, portions: "1", sellingPriceTtc: String(r.ttc), vatRate: r.course === "boisson" && /vin|Bordeaux/i.test(r.name) ? "0.20" : "0.10", allergens: [], allergenTraces: [], lines });
    const id = (saved as { id: string }).id;
    await setProductMapping(ctx, { label: r.name, recipeId: id }).catch(() => {});
  }
  // Pertes déclarées (péremption, casse, repas du personnel) sur les 60 derniers jours, dont une aujourd'hui.
  const lossItems = ["Crème 35 %", "Salade romaine", "Pavé de saumon", "Vin rouge AOP", "Œufs frais"].map((n) => ({ n, id: itemId(n) })).filter((x) => x.id);
  const reasons = ["peremption", "casse", "repas_personnel", "erreur_production"] as const;
  for (let i = 0; i <= 60; i += 4) {
    const it = lossItems[i % lossItems.length]!;
    const unit = INGREDIENTS.find((g) => g.name === it.n)!.unit;
    await recordLoss(ctx, { establishmentId: brasserie.id, itemId: it.id!, lossDate: addDays(today, -i), quantity: unit === "kg" || unit === "L" ? "0.8" : "2", unit, reason: reasons[i % reasons.length]!, comment: "Démonstration" }).catch(() => {});
  }
  log(`Fiches techniques : ${RECIPES.length} (${Date.now() - t0} ms)`);

  // 5. Avis clients sur deux ans (Google, TripAdvisor, TheFork), certains avec réponse.
  const texts = [
    [5, "Service impeccable et entrecôte parfaitement cuite."], [5, "Une adresse qu'on recommande, cadre chaleureux."], [4, "Très bon rapport qualité-prix le midi."],
    [4, "Bonne cuisine, un peu bruyant le vendredi soir."], [5, "Desserts maison excellents, mention spéciale à la tarte Tatin."], [3, "Correct, mais attente longue entre les plats."],
    [2, "Plat arrivé tiède, dommage."], [5, "Équipe aux petits soins, merci pour l'anniversaire !"], [4, "Burger généreux, frites maison."], [1, "Réservation non trouvée à notre arrivée."],
  ] as const;
  const sources = ["google", "google", "google", "tripadvisor", "thefork"] as const;
  let reviewCount = 0;
  for (let m = 0; m < 24; m++) {
    const per = 4 + Math.floor(rnd() * 4);
    for (let j = 0; j < per; j++) {
      const ago = m * 30 + Math.floor(rnd() * 30);
      const x = rnd();
      const wanted = x < 0.47 ? 5 : x < 0.78 ? 4 : x < 0.9 ? 3 : x < 0.96 ? 2 : 1;
      const choices = texts.filter(([r]) => r === wanted);
      const [rating, text] = choices[Math.floor(rnd() * choices.length)] ?? texts[0]!;
      const est = rnd() < 0.75 ? brasserie : cafe;
      const added = await addReview(ctx, { establishmentId: est.id, source: sources[reviewCount % sources.length]!, reviewedOn: addDays(today, -ago), rating, author: `Client ${++reviewCount} (démo)`, text: `${text} (démo)` }, today);
      // Réponses déjà publiées, sauf sur les avis des derniers jours (réponses préparées à valider).
      if (ago > 4) await saveReply(ctx, added.id, rating >= 4 ? "Merci beaucoup pour votre retour, à très bientôt ! L'équipe (démo)" : "Merci pour votre retour, nous en avons parlé en équipe et corrigeons ce point. L'équipe (démo)");
    }
  }
  log(`Avis : ${reviewCount} (${Date.now() - t0} ms)`);

  // 6. Publications Instagram / Facebook : publiées (statistiques fictives) et planifiées. Jamais envoyées à Meta.
  const captions = ["Le plat du jour est servi ! (démo)", "Ce soir, soirée vins du Sud-Ouest. (démo)", "Nouvelle carte d'hiver à découvrir. (démo)", "Merci pour vos 5 étoiles ! (démo)", "Le brunch revient dimanche. (démo)"];
  const posts: (typeof schema.socialPosts.$inferInsert)[] = [];
  for (let i = -60; i <= 14; i += 3) {
    const day = addDays(today, i);
    const published = i <= 0;
    const reach = 400 + Math.floor(rnd() * 2600);
    posts.push({ organizationId: ctx.organizationId, establishmentId: brasserie.id, source: "manuel", networks: ["instagram", "facebook"], caption: captions[(i + 60) % captions.length]!,
      scheduledAt: parisInstant(day, i === 0 ? "08:30" : "11:30"), status: published ? "publie" : i < 7 ? "planifie" : "a_valider", publicToken: randomBytes(24).toString("base64url"), createdBy: ctx.userId,
      ...(published ? { publishedAt: parisInstant(day, i === 0 ? "08:30" : "11:30"), approvedBy: ctx.userId, approvedAt: parisInstant(addDays(day, -1), "18:00"), attempts: 1, statsAt: new Date(),
        stats: { instagram: { reach: String(reach), likes: String(Math.floor(reach * 0.08)), comments: String(Math.floor(reach * 0.006)), shares: String(Math.floor(reach * 0.005)), saved: String(Math.floor(reach * 0.01)) },
          facebook: { reach: String(Math.floor(reach * 0.6)), likes: String(Math.floor(reach * 0.03)), comments: String(Math.floor(reach * 0.003)), shares: String(Math.floor(reach * 0.004)), saved: "0" } } } : {}) });
  }
  await db.insert(schema.socialPosts).values(posts);
  log(`Publications : ${posts.length} (${Date.now() - t0} ms)`);

  // 7. Pointages des 14 derniers jours (borne), alignés sur les créneaux validés, à quelques minutes près.
  const clock: (typeof schema.clockEvents.$inferInsert)[] = [];
  const since = addDays(today, -14);
  for (const sh of shifts) {
    if (!sh.validatedAt || !sh.employeeId || sh.date < since) continue;
    const at = (hm: string, delta: number) => { const [h, m] = hm.split(":").map(Number) as [number, number]; return new Date(parisInstant(sh.date, `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`).getTime() + delta * 60_000); };
    clock.push({ organizationId: ctx.organizationId, establishmentId: sh.establishmentId, employeeId: sh.employeeId, kind: "in", at: at(sh.startTime, -Math.floor(rnd() * 6)), day: sh.date, source: "borne", createdBy: ctx.userId });
    clock.push({ organizationId: ctx.organizationId, establishmentId: sh.establishmentId, employeeId: sh.employeeId, kind: "out", at: at(sh.endTime, Math.floor(rnd() * 12)), day: sh.date, source: "borne", createdBy: ctx.userId });
  }
  for (let i = 0; i < clock.length; i += 2000) await db.insert(schema.clockEvents).values(clock.slice(i, i + 2000));

  // 8. Tâches cochées sur les 30 derniers jours (tâches quotidiennes).
  const tasks = await db.select({ id: schema.taskDefinitions.id, est: schema.taskDefinitions.establishmentId, frequency: schema.taskDefinitions.frequency }).from(schema.taskDefinitions)
    .where(eq(schema.taskDefinitions.organizationId, ctx.organizationId));
  const done: (typeof schema.taskCompletions.$inferInsert)[] = [];
  for (const t of tasks.filter((x) => x.frequency === "daily")) {
    for (let i = 30; i >= 1; i--) if (rnd() < 0.92) done.push({ organizationId: ctx.organizationId, establishmentId: t.est, taskId: t.id, occurrence: addDays(today, -i), doneAt: parisInstant(addDays(today, -i), "10:05"), doneBy: ctx.userId });
  }
  if (done.length) await db.insert(schema.taskCompletions).values(done);

  // 9. Demandes commerciales des 12 derniers mois : gagnées et perdues (taux de transformation).
  for (let i = 0; i < 10; i++) {
    const day = addDays(today, -30 * (i + 1));
    const lead = await createLead(ctx, { establishmentId: brasserie.id, title: `${["Séminaire", "Anniversaire", "Repas d'équipe", "Mariage (cocktail)"][i % 4]} (démo)`, eventKind: (["seminaire", "privatisation", "groupe", "mariage"] as const)[i % 4],
      eventDate: day, guests: 20 + (i * 7) % 60, budgetTtc: String(1500 + i * 350), contactName: `Contact ${i + 1} (démo)`, source: i % 2 ? "site" : "telephone" }).catch(() => null);
    if (lead) await setStage(ctx, lead.id, i % 3 === 2 ? "perdu" : "gagne", { lostReason: i % 3 === 2 ? "Budget trop élevé (démo)" : null }).catch(() => {});
  }
  log(`Pointages, tâches et demandes commerciales (${Date.now() - t0} ms)`);
}

