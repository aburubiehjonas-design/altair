import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse : « Mes notes partout » retiré (v0.569, demande du porteur du 18/12/2026). Données gardées. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/reputation", await searchParams);
}
