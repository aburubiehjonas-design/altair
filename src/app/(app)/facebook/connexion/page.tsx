import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse : Google, Facebook et Instagram se relient dans Réglages › Connexions (v0.569, demande du porteur). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/administration/connexions", await searchParams);
}
