import { redirect } from "next/navigation";

/** v0.383 : la charte graphique vit dans Marketing › Ma charte (une seule charte pour tous les visuels). */
export default async function BrandPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const e = (await searchParams).e;
  redirect(typeof e === "string" ? `/affichage/charte?e=${encodeURIComponent(e)}` : "/affichage/charte");
}
