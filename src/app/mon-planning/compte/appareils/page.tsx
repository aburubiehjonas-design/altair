import { requirePage } from "@/lib/auth/session";
import { DeviceList } from "@/app/(app)/profil/appareils/liste";
import { BackLink } from "@/components/team/my-space/back-link";

export const metadata = { title: "Appareils connectés" };
export const dynamic = "force-dynamic";

export default async function MyDevicesPage() {
  const s = await requirePage("self.view");
  return (
    <>
      <BackLink href="/mon-planning/compte">Mon compte</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Appareils connectés</h1>
      <DeviceList session={s} />
    </>
  );
}
