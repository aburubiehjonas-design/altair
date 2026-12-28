import { Fragment } from "react";
import { deNom } from "@/lib/format/lieu";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { D, Money, formatEUR } from "@/lib/finance";
import { expressCountSheet } from "@/lib/services/purchasing/express-count";
import { expressUnvalued, type ExpressCountLine } from "@/lib/purchasing/express-count";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, Input } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { pluriel } from "@/lib/format/pluriel";
import { restaurantDuStock } from "../../commun";
import { ChoixRestaurant } from "../../choix-restaurant";
import { loadScope } from "../../../scope-data";
import { saveExpressCountAction } from "./actions";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Inventaire express" };

const longDay = (iso: string) =>
  dateFr({
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
const euros = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));

/** « , hors 2 produits non chiffrés » : le total ne les compte pas (C03-319). */
const horsTotal = (c: { gapValue: string | null; lines: ExpressCountLine[] }) => {
  const n = expressUnvalued(c.lines);
  return c.gapValue !== null && n > 0 ? `, hors ${pluriel(n, "produit non chiffré", "produits non chiffrés")}` : "";
};

function GapTable({ lines }: { lines: ExpressCountLine[] }) {
  const size = (l: ExpressCountLine) => (l.gapValue === null ? new D(-1) : new D(l.gapValue).abs());
  const sorted = [...lines].sort((a, b) => size(b).cmp(size(a)));
  return (
    <ul className="mt-3 divide-y divide-border" data-express-gaps>
      {sorted.map((l) => {
        const g = l.gap === null ? null : new D(l.gap);
        const tone = g === null || g.isZero() ? "text-muted" : g.isNegative() ? "text-danger" : "text-success";
        return (
          <li key={l.itemId} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]">{l.name}</span>
              <span className="block text-xs text-muted">
                Compté {unitCount(new D(l.counted).toDecimalPlaces(2), l.unit)}
                {l.expected !== null
                  ? ` · attendu ${unitCount(new D(l.expected).toDecimalPlaces(2), l.unit)}`
                  : " · stock attendu : Donnée manquante"}
              </span>
            </span>
            <span className={`shrink-0 text-right font-semibold tabular-nums ${tone}`}>
              {g === null ? "—" : `${g.isNegative() ? "−" : "+"}${unitCount(g.abs().toDecimalPlaces(2), l.unit)}`}
              <span className="block text-xs font-normal">
                {l.gapValue !== null ? euros(l.gapValue) : g === null ? "" : "coût inconnu"}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export default async function ExpressCountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const estId = await restaurantDuStock(s.ctx, scope);
  const est = scope.establishments.find((e) => e.id === estId) ?? scope.establishments[0]!;
  const sheet = await expressCountSheet(s.ctx, est.id);
  const canManage = hasPermission(s.ctx, "stock.manage");
  const done = sheet.thisWeek;
  // Un seul comptage, fait une autre semaine, ne s'affichait nulle part (CMD-368).
  const before = sheet.history.slice(done ? 1 : 0);
  return (
    // Repartir de zéro pour chaque restaurant : une saisie commencée pour l'un restait affichée pour l'autre.
    <Fragment key={est.id}>
      <ModuleHeader title="Inventaire express" back="/stocks/inventaires" />
      <p className="mb-4 text-sm text-muted">
        {est.name} · les produits qui pèsent le plus, à compter en 5 minutes chaque semaine. Ne change pas le stock.
      </p>

      <ChoixRestaurant id="x-e" establishments={scope.establishments} est={est.id} />

      {done && (
        <Card className="mb-4" data-express-done>
          <CardTitle>
            Fait {longDay(done.countDate)} · écart {euros(done.gapValue)}
            {horsTotal(done)}
          </CardTitle>
          <p className="text-sm text-muted">
            En rouge, ce qui manque par rapport au stock attendu (perte, casse, oubli de saisie) ; en vert, ce qui est
            en plus (livraison non saisie, erreur de comptage).
          </p>
          <GapTable lines={done.lines} />
        </Card>
      )}

      {!sheet.items.length ? (
        <EmptyState title="Rien à compter pour l'instant">
          Il faut des produits achetés avec un prix (commandes reçues ou factures) pour choisir les plus importants.
        </EmptyState>
      ) : canManage ? (
        <Card>
          <CardTitle>{done ? "Recompter" : "Compter maintenant"}</CardTitle>
          <ActionForm
            action={saveExpressCountAction}
            uneFois
            hidden={{ establishmentId: est.id }}
            submit="Voir les écarts"
            pending="Calcul…"
          >
            <ol className="divide-y divide-border" data-express-sheet>
              {sheet.items.map((i, n) => (
                <li key={i.itemId} className="flex items-center justify-between gap-3 py-2.5">
                  <label htmlFor={`q-${i.itemId}`} className="min-w-0 flex-1 text-sm">
                    <span className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]">
                      {n + 1}. {i.name}
                    </span>
                    <span className="block text-xs text-muted">
                      Attendu :{" "}
                      {i.expected === null
                        ? "Donnée manquante"
                        : unitCount(new D(i.expected).toDecimalPlaces(2), i.unit)}
                    </span>
                  </label>
                  <span className="flex shrink-0 items-center gap-2">
                    <input type="hidden" name={`u:${i.itemId}`} value={i.unit} />
                    <Input
                      id={`q-${i.itemId}`}
                      name={`q:${i.itemId}`}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="—"
                      className="w-24 text-right"
                      aria-label={`Quantité comptée ${deNom(i.name)} (${i.unit})`}
                    />
                    <span className="min-w-10 text-xs text-muted">{i.unit}</span>
                  </span>
                </li>
              ))}
            </ol>
          </ActionForm>
        </Card>
      ) : (
        <Alert tone="info" title="Seules les personnes qui gèrent le stock peuvent compter." />
      )}

      {before.length > 0 && (
        <Card className="mt-4">
          <CardTitle>Semaines précédentes</CardTitle>
          <ul className="mt-2 divide-y divide-border text-sm" data-express-history>
            {before.map((h) => (
              <li key={h.id} className="flex justify-between py-2">
                <span>{longDay(h.countDate)}</span>
                <span className="text-right tabular-nums">
                  {euros(h.gapValue)}
                  {horsTotal(h)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-4 text-xs text-muted">
        Pour corriger le stock, faites un{" "}
        <LienIci href="/stocks/inventaires" className="text-accent hover:underline">
          inventaire complet
        </LienIci>
        .
      </p>
    </Fragment>
  );
}
