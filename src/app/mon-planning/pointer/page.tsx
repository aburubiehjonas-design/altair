import { requirePage } from "@/lib/auth/session";
import type { Metadata } from "next";
import { PunchScreen } from "@/components/team/my-space/punch-screen";

export const metadata: Metadata = { title: "Pointer" };
export const dynamic = "force-dynamic";

/** Mon espace › Pointer (audit RH RHP-07, v0.598) : pointage au téléphone et QR code de la borne, dans l'application salarié. */
export default async function MySpacePunch({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage("self.view");
  return <PunchScreen sp={await searchParams} homeHref="/mon-planning" />;
}
