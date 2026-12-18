import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse : les réponses aux avis se règlent dans Réglages › Modules (v0.568, demande du porteur). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/administration/modules/reponses-avis", await searchParams);
}
