import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Statistiques réunies d'Instagram et de Facebook sur une seule page (v0.569, demande du porteur). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/reseaux-sociaux/statistiques", await searchParams);
}
