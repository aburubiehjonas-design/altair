/** Partie en saisie de la page Inventaire (découpée au tour 125 de l'audit 360°, chantier 12). */
import { LienIci } from "@/components/ui/lien-ici";
import { AskForm } from "@/components/ui/ask-form";
import Link from "next/link";
import { Alert, Button, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { CountForm } from "./count-form";
import { deleteDraftAction } from "../../actions";
import type { lignesACompter } from "./comptage-donnees";

/** Inventaire en brouillon, pour une personne qui peut compter. */
export function Comptage({
  id,
  imported,
  rows,
  zones,
  late,
}: { id: string; imported: boolean } & Awaited<ReturnType<typeof lignesACompter>>) {
  return (
    <Card>
      <CardTitle>Comptage</CardTitle>
      <div className="mb-4 space-y-2">
        {imported && <Alert tone="success" title="Inventaire importé : vérifiez puis validez." />}
        {late.length > 0 && (
          <Alert
            tone="warning"
            title={`${late.length} commande${late.length > 1 ? "s" : ""} pas encore réceptionnée${late.length > 1 ? "s" : ""}`}
          >
            <LienIci href="/achats/commandes?statut=a_recevoir" className="underline underline-offset-2">
              Réceptionner avant de compter
            </LienIci>
          </Alert>
        )}
      </div>
      {!rows.length ? (
        <EmptyState
          title="Aucun produit à compter"
          action={
            <Link href="/stocks/produits/nouveau" className="text-sm text-accent underline underline-offset-2">
              Créer un produit
            </Link>
          }
        >
          Créez vos produits (ou déposez la mercuriale d&apos;un fournisseur) pour pouvoir les compter.
        </EmptyState>
      ) : (
        <CountForm id={id} rows={rows} zones={zones} />
      )}
      <AskForm
        action={deleteDraftAction}
        confirmLabel="Supprimer"
        message="Supprimer ce comptage ? Toutes les quantités déjà comptées sont perdues, pour toute l'équipe."
        className="mt-6 border-t border-border pt-4"
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" size="sm">
          Supprimer ce brouillon
        </Button>
      </AskForm>
    </Card>
  );
}
