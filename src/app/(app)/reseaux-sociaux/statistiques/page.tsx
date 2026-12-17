import { redirect } from "next/navigation";

/** Ancienne adresse des réseaux sociaux : Instagram et Facebook ont leurs entrées dans Marketing (v0.449). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])) as [string, string][],
  ).toString();
  redirect(`/instagram/statistiques${q ? `?${q}` : ""}`);
}
