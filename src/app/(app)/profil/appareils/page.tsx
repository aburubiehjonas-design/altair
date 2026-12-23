import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/primitives";
import { DeviceList } from "./liste";

export const metadata: Metadata = { title: "Appareils connectés" };
export const dynamic = "force-dynamic";

export default async function ConnectedDevicesPage() {
  const s = await requirePage();
  return (
    <>
      <PageHeader eyebrow="Mon compte" title="Appareils connectés" />
      <DeviceList session={s} />
    </>
  );
}
