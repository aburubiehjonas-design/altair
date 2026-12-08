import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";
import { GoogleSubNav } from "@/components/google/google-sub-nav";

/** Référencement (v0.280) : rangé dans le sous-menu Google du module Marketing. */
export default async function ReferencementLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <GoogleSubNav />
      {children}
    </>
  );
}
