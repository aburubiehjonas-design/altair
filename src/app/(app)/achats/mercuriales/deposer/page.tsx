import { redirect } from "next/navigation";

/** « Déposer une mercuriale » : ouvre l'import de tarifs du fournisseur choisi (fiche fournisseur › Importer des tarifs). */
export default async function DepositMercuriale({ searchParams }: { searchParams: Promise<{ fournisseur?: string }> }) {
  const { fournisseur } = await searchParams;
  redirect(fournisseur && /^[0-9a-f-]{36}$/i.test(fournisseur) ? `/fournisseurs/${fournisseur}/tarifs` : "/achats/mercuriales");
}
