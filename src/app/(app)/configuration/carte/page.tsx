import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { menuCandidates } from "@/lib/services/setup-autofill";
import { COURSES } from "@/lib/services/stock";
import { D, formatEUR, Money } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { menuFromSalesAction } from "../import-actions";

export const metadata: Metadata = { title: "Carte depuis les ventes" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const pct = (rate: string) => `${new D(rate).times(100).toDecimalPlaces(2).toString().replace(".", ",")} %`;

export default async function MenuFromSalesPage() {
  const s = await requirePage("recipes.manage");
  const items = await menuCandidates(s.ctx);
  return (
    <>
      <PageHeader eyebrow="Configuration guidée" title="Votre carte, depuis vos ventes"
        description="ALTAIR lit les produits vendus dans les fichiers de caisse déjà importés : chaque produit devient une fiche à son dernier prix de vente TTC, reliée aussitôt aux ventes. Vous cochez, vous validez ; rien n'est créé sans vous."
        actions={<Link href="/configuration" className={buttonClass("secondary", "sm")}>Retour à la configuration</Link>} />
      {s.ctx.establishmentIds !== null && <div className="mb-4"><Alert tone="warning" title="Réservé à un compte qui voit tous les établissements : la carte est commune à l'organisation." /></div>}
      {!items.length ? (
        <EmptyState title="Aucun nouveau produit vendu à reprendre" action={<Link className={buttonClass()} href="/ventes">Importer les ventes</Link>}>
          Importez un fichier de ventes détaillé (format ALTAIR v2, avec la colonne produit) : les produits apparaîtront ici. Les produits déjà reliés à une fiche ne sont pas reproposés.
        </EmptyState>
      ) : (
        <Card>
          <ActionForm action={menuFromSalesAction} submit={`Créer les fiches cochées`} pending="Création…">
            <div className="max-h-[60vh] overflow-auto">
              <table className={tableClass} data-menu-candidates>
                <thead><tr><th>Créer</th><th>Produit vendu</th><th>Type</th><th className="text-right">Prix TTC</th><th>TVA</th><th className="text-right">Vendus</th><th>Dernière vente</th></tr></thead>
                <tbody>{items.map((c) => (
                  <tr key={c.key} data-candidate={c.label}>
                    <td><input type="checkbox" name="key" value={c.key} defaultChecked aria-label={`Créer la fiche ${c.label}`} /></td>
                    <td>{c.label}{c.category && <span className="block text-[11px] text-muted">{c.category}</span>}</td>
                    <td><select name={`course:${c.key}`} defaultValue={c.course} className="h-8 rounded-md border border-border bg-surface-2 px-2 text-xs" aria-label={`Type de ${c.label}`}>
                      {COURSES.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</select></td>
                    <td className="num text-right">{c.priceTtc ? formatEUR(Money.of(c.priceTtc)) : <span className="text-muted">Donnée manquante</span>}</td>
                    <td className="num">{pct(c.vatRate)}</td>
                    <td className="num text-right">{c.quantity}</td>
                    <td className="num">{frDay(c.lastSale)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted">Les fiches sont créées sans ingrédients : leur coût matière reste « Donnée manquante » jusqu&apos;à ce que vous les complétiez dans Menus.</p>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
