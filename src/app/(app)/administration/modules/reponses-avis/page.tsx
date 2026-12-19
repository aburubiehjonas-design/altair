import { redirectKeepingQuery } from "@/lib/web/redirect-keep";

/** Ancienne adresse (v0.569 à v0.634) : les réponses aux avis sont de nouveau sous Marketing › Google, avec son menu (v0.634.8). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirectKeepingQuery("/reputation/reponses", await searchParams);
}
