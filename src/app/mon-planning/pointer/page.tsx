import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { myPhoneClock } from "@/lib/services/team/clock";
import { PunchScreen } from "@/components/team/my-space/punch-screen";

export const metadata: Metadata = { title: "Pointer" };
export const dynamic = "force-dynamic";

/**
 * Mon espace › Pointer (audit RH RHP-07, v0.598) : pointage au téléphone et QR code de la borne, dans l'application salarié.
 * v0.676 : sans pointage au téléphone activé et sans lien de QR code (?b=…&t=…), plus d'impasse « pas activé ici » :
 * retour au planning (l'onglet est aussi masqué).
 */
export default async function MySpacePunch({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const fromQr = typeof sp.b === "string" && typeof sp.t === "string";
  if (!fromQr) {
    const phone = await myPhoneClock(s.ctx).then(
      (spots) => spots.some((p) => p.phoneEnabled),
      () => true,
    );
    if (!phone) redirect("/mon-planning");
  }
  return <PunchScreen sp={sp} homeHref="/mon-planning" />;
}
