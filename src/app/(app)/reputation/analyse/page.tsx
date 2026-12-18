import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse : l'analyse des notes est dans « Avis », à gauche de la répartition (v0.569, demande du porteur). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { p: _period, ...sp } = await searchParams;
  redirectKeepingQuery("/reputation", sp);
}
