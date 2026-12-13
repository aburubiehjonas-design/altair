import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpAllergens } from "@/lib/services/allergen-matrix";
import { dishesToComplete } from "@/lib/haccp/allergens";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { TeamAllergens } from "./team-allergens";

export const metadata: Metadata = { title: "Allergènes" };

const fmt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/**
 * Allergènes pour l'équipe (v0.388) : un client demande « il y a du gluten ? », le serveur ou le cuisinier
 * touche l'allergène sur la tablette et lit la réponse plat par plat. Données des fiches techniques, jamais saisies ici.
 */
export default async function HaccpAllergensPage() {
  const s = await requirePage("haccp.view");
  const { dishes, updatedAt } = await haccpAllergens(s.ctx);
  const toComplete = dishesToComplete(dishes);
  const canFix = !s.tablet && hasPermission(s.ctx, "recipes.manage");
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Allergènes"
        description="Un client a une allergie ? Touchez ce qu'il ne mange pas : chaque plat dit s'il convient, s'il en contient ou s'il peut en avoir des traces. Calculé depuis les fiches techniques, mis à jour dès qu'une fiche change." />
      {!dishes.length ? (
        <EmptyState title="Aucun plat à la carte">Les plats apparaissent ici dès qu&apos;une fiche technique a un prix de vente (hors préparations de base).{canFix && <> <Link href="/menus" className="text-accent underline underline-offset-2">Ouvrir les fiches techniques</Link></>}</EmptyState>
      ) : (
        <div className="space-y-5">
          {toComplete.length > 0 && (
            <Alert tone="warning" title={`${toComplete.length} plat(s) aux allergènes non renseignés : ne rien garantir au client`}>
              <ul className="mt-1 space-y-0.5" data-allergens-missing>
                {toComplete.slice(0, 8).map((d) => <li key={d.id}><strong>{d.name}</strong> : {d.undeclared.slice(0, 4).join(", ")}{d.undeclared.length > 4 ? "…" : ""}</li>)}
                {toComplete.length > 8 && <li>et {toComplete.length - 8} autre(s).</li>}
              </ul>
              <p className="mt-2">{canFix
                ? <>Complétez les produits (allergènes cochés puis « J&apos;ai vérifié les allergènes ») ou la fiche : <Link href="/menus/allergenes" className="underline underline-offset-2">matrice des allergènes</Link>.</>
                : "Prévenez le responsable : il complète la fiche technique ou le produit en cause."}</p>
            </Alert>
          )}
          <TeamAllergens dishes={dishes.map(({ id, name, courseLabel, contains, traces, undeclared }) => ({ id, name, courseLabel, contains, traces, undeclared }))} />
          <p className="text-xs text-muted">Règlement UE 1169/2011, 14 allergènes à déclaration obligatoire.{updatedAt ? ` Fiches modifiées pour la dernière fois le ${fmt(updatedAt)}.` : ""} Information sous la responsabilité de l&apos;exploitant : en cas de doute, ne rien garantir.</p>
        </div>
      )}
    </>
  );
}
