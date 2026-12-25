import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { returnTarget } from "@/lib/notify/company-link";
import { openCompany } from "@/lib/notify/open-company";

/**
 * Même chose que `/api/notifications/ouvrir`, après une connexion : la page de connexion ne ramène que vers un chemin sans
 * paramètre. Une page et non une route : la connexion garderait sinon cette adresse dans la barre du navigateur.
 */
export default async function OpenAlert({
  params,
}: {
  params: Promise<{ societe: string; cle: string; vers: string }>;
}) {
  const p = await params;
  const { to, notice } = returnTarget(p.vers);
  redirect(await openCompany(await headers(), p.societe, p.cle, to, notice));
}
