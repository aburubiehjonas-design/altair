/** Accueil Achats : ce qu'il y a à faire, calculé une fois (voir `page.tsx`). */
import {
  ChefHat,
  ClipboardList,
  LayoutDashboard,
  Send,
  ShoppingCart,
  Store,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { draftsToFinish } from "@/lib/services/purchasing/orders-lecture";
import { ordersToTransmit } from "@/lib/services/purchasing/order-mail";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { expressDoneThisWeek } from "@/lib/services/purchasing/express-count";

type Session = Awaited<ReturnType<typeof requirePage>>;
type Lu<F extends (...a: never[]) => unknown> = Awaited<ReturnType<F>>;

export type Geste = { key: string; href: string; title: string; hint: string; icon: LucideIcon; tone?: "danger" };
export type Etape = { done: boolean; title: string; links: { href: string; label: string }[] };
export type Tuile = { href: string; title: string; value: string; hint: string; icon: LucideIcon; alert?: boolean };
export type Entree = { href: string; title: string; icon: LucideIcon };

/** Lignes montrées sous « À faire maintenant » ; au-delà, la page dit qu'il en reste (C12-148). */
export const MAX_GESTES = 8;
/** Restaurants dont le budget est lu sur l'accueil. */
export const MAX_BUDGETS = 6;

// « À faire maintenant » (audit Achats A-02) : livraisons du jour et en retard. Plus de rappel « Commander <fournisseur> »
// ni « Comme d'habitude » ici (Jonas 15/12/2026 : « on sait ce qu'on doit commander et quand »).
export async function gestesDuMoment({
  s,
  establishmentIds,
  estName,
  canOrder,
  transmit,
  days,
  unfinished,
  firstSent,
}: {
  s: Session;
  establishmentIds: string[];
  estName: Map<string, string>;
  canOrder: boolean;
  transmit: Lu<typeof ordersToTransmit>;
  days: Lu<typeof receptionsByDate>["days"];
  unfinished: Lu<typeof draftsToFinish>;
  firstSent: boolean;
}): Promise<{ now: Geste[]; left: boolean }> {
  const multi = establishmentIds.length > 1;
  const drafts = canOrder ? unfinished : [];
  const all: Geste[] = [
    // Lecture seule : ni bon à transmettre ni brouillon à finir, la personne ne pourrait rien y faire (tour 130).
    ...(canOrder ? transmit : []).map((o) => ({
      key: `t-${o.id}`,
      href: `/achats/commandes/${o.id}`,
      icon: Send,
      title: `Transmettre à ${o.supplierName}`,
      hint: [o.state.kind === "echec" ? "e-mail non parti" : "aucun e-mail parti", multi ? o.establishmentName : null]
        .filter(Boolean)
        .join(" · "),
      tone: "danger" as const,
    })),
    ...days
      .flatMap((d) => d.orders)
      .filter((o) => o.state === "aujourdhui" || o.state === "en_retard")
      .map((o) => ({
        key: `r-${o.id}`,
        href: `/achats/commandes/${o.id}#reception`,
        icon: Truck,
        title: `${canOrder ? "Recevoir" : "Livraison"} ${o.supplierName}`,
        hint: [o.state === "en_retard" ? "en retard" : "attendue aujourd'hui", multi ? o.establishmentName : null]
          .filter(Boolean)
          .join(" · "),
        ...(o.state === "en_retard" ? { tone: "danger" as const } : {}),
      })),
    // Brouillon pas envoyé : lien direct vers le bon (la tuile Commander ouvre le catalogue, où il ne se voit pas).
    ...drafts.slice(0, 3).map((o) => ({
      key: `d-${o.id}`,
      href: `/achats/commandes/${o.id}`,
      icon: ShoppingCart,
      title: `Finir la commande ${o.supplierName}`,
      hint: ["brouillon pas envoyé", multi ? (estName.get(o.establishmentId) ?? null) : null]
        .filter(Boolean)
        .join(" · "),
    })),
  ];
  const now = all.slice(0, MAX_GESTES);
  const left = all.length > now.length || drafts.length > 3;
  // Inventaire express de la semaine (audit Achats A-21) : tant qu'il n'est pas fait, une ligne par établissement (3 au plus),
  // seulement une fois que des commandes sont passées (sinon il n'y a rien à compter).
  if (hasPermission(s.ctx, "stock.manage") && firstSent) {
    const ests = establishmentIds.slice(0, 3);
    const done = await Promise.all(ests.map((e) => expressDoneThisWeek(s.ctx, e)));
    ests.forEach((e, i) => {
      if (!done[i])
        now.push({
          key: `x-${e}`,
          href: `/stocks/inventaires/express?e=${e}`,
          icon: ClipboardList,
          title: "Inventaire express",
          hint: ["cette semaine, 5 minutes", multi ? (estName.get(e) ?? null) : null].filter(Boolean).join(" · "),
        });
    });
  }
  return { now, left };
}

// Premier démarrage (audit ACHATS-001) : un compte neuf n'a ni fournisseur ni prix. Trois étapes, cochées toutes seules,
// jusqu'à la première commande envoyée ; la carte disparaît ensuite.
export function etapesDeDepart({
  s,
  firstSent,
  sups,
  refs,
  priced,
}: {
  s: Session;
  firstSent: boolean;
  sups: Lu<typeof listSuppliers>;
  refs: Lu<typeof supplierReferenceCounts>;
  priced: number;
}): Etape[] | null {
  const refTotal = [...refs.values()].reduce((a, r) => a + r.refs, 0);
  const canSetUp = hasPermission(s.ctx, "purchases.manage") && hasPermission(s.ctx, "stock.manage");
  const noPrices = sups.find((x) => !refs.get(x.id)?.refs);
  return canSetUp && !firstSent
    ? [
        {
          done: sups.length > 0,
          title: "Mes fournisseurs",
          links: [
            { href: "/fournisseurs/importer", label: "Importer" },
            { href: "/fournisseurs?nouveau=1#nouveau", label: "Ajouter" },
          ],
        },
        {
          done: refTotal + priced > 0,
          title: "Leurs prix",
          links: sups.length
            ? [{ href: `/fournisseurs/${(noPrices ?? sups[0]!).id}/tarifs`, label: "Photo ou fichier" }]
            : [],
        },
        {
          done: false,
          title: "1re commande",
          links: refTotal + priced > 0 ? [{ href: "/achats/catalogue", label: "Commander" }] : [],
        },
      ]
    : null;
}

export function tuilesDuJour({
  s,
  canOrder,
  canStock,
  unfinished,
  days,
  drafts,
}: {
  s: Session;
  canOrder: boolean;
  canStock: boolean;
  unfinished: Lu<typeof draftsToFinish>;
  days: Lu<typeof receptionsByDate>["days"];
  drafts: number;
}): Tuile[] {
  const waiting = days.flatMap((d) => d.orders).filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  return [
    ...(canOrder
      ? [
          {
            href: "/achats/catalogue",
            title: "Commander",
            value: unfinished.length ? String(unfinished.length) : "",
            hint: unfinished.length ? (unfinished.length > 1 ? "brouillons à finir" : "brouillon à finir") : "",
            icon: ShoppingCart,
          },
        ]
      : []),
    {
      href: "/achats/receptions",
      title: "Réceptions",
      value: waiting.length ? String(waiting.length) : "",
      hint: waiting.length ? (late ? `dont ${late} en retard` : "à recevoir") : "",
      icon: Truck,
      alert: late > 0,
    },
    ...(canStock
      ? [
          {
            href: "/stocks/inventaires",
            title: "Inventaire",
            value: drafts ? String(drafts) : "",
            hint: drafts ? "en cours" : "",
            icon: ClipboardList,
          },
        ]
      : []),
    ...(hasPermission(s.ctx, "recipes.view")
      ? [{ href: "/menus", title: "Fiches techniques", value: "", hint: "", icon: ChefHat }]
      : []),
  ];
}

// Le reste du module, en deux entrées (audit Achats A-02) : chaque page y retrouve ses onglets.
export const autresPages = (central: boolean): Entree[] =>
  central
    ? []
    : [
        { href: "/fournisseurs", title: "Fournisseurs et prix", icon: Store },
        { href: "/achats/tableau-de-bord", title: "Suivi", icon: LayoutDashboard },
      ];
