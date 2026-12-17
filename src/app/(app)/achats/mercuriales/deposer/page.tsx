import { redirect } from "next/navigation";

/** Ancienne adresse « Déposer une mercuriale » : ouvre Mercuriales › Importer, fournisseur gardé s'il est donné. */
export default async function DepositMercuriale({ searchParams }: { searchParams: Promise<{ fournisseur?: string }> }) {
  const { fournisseur } = await searchParams;
  redirect(
    fournisseur && /^[0-9a-f-]{36}$/i.test(fournisseur)
      ? `/achats/mercuriales/importer?fournisseur=${fournisseur}`
      : "/achats/mercuriales/importer",
  );
}
