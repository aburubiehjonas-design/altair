import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { DeviceList } from "@/app/(app)/profil/appareils/liste";

export const metadata = { title: "Appareils connectés" };
export const dynamic = "force-dynamic";

export default async function MyDevicesPage() {
  const s = await requirePage("self.view");
  return (
    <>
      <Link
        href="/mon-planning/compte"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
      >
        ← Mon compte
      </Link>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Appareils connectés</h1>
      <DeviceList session={s} />
    </>
  );
}
