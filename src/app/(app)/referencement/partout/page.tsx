import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse : « Visible partout » retiré du sous-menu Google (v0.568, demande du porteur du 18/12/2026). Données gardées. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/referencement", await searchParams);
}
