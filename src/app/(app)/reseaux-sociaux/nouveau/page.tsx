import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";

/**
 * MKT-03 (choix de Jonas du 17/12/2026 : « Partir d'une photo ») : une publication part d'une photo (Mes photos), plus
 * d'un visuel du Studio (module masqué). L'ancienne adresse mène à « Programmer » d'Instagram, établissement gardé.
 */
export default async function NewPostPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage("marketing.manage");
  const sp = await searchParams;
  const e = typeof sp.e === "string" ? sp.e : null;
  redirect(`/instagram/programmer${e ? `?${new URLSearchParams({ e })}` : ""}`);
}
