import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage } from "@/lib/auth/session";
import { PunchScreen } from "@/components/team/my-space/punch-screen";

export const metadata: Metadata = { title: "Pointer" };
export const dynamic = "force-dynamic";

/**
 * Adresse du QR code de la borne. Audit RH RHP-07 (v0.598) : dans un navigateur, le salarié arrive dans « Mon espace »
 * (onglet Pointer) avec le même lien ; l'application POINTEUSE des stores, qui n'ouvre pas Mon espace, pointe ici.
 */
export default async function PunchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage("self.view");
  const sp = await searchParams;
  if (!storeAppFromUserAgent((await headers()).get("user-agent"))) {
    const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"));
    redirect(`/mon-planning/pointer${q.size ? `?${q}` : ""}`);
  }
  return <PunchScreen sp={sp} homeHref="/moi" />;
}
