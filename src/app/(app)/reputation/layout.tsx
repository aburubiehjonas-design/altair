import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";
import { GoogleSubNav } from "@/components/google/google-sub-nav";

export default async function ReputationLayout({ children }: { children: ReactNode }) {
  await requirePage("reviews.view");
  return (
    <>
      <GoogleSubNav />
      {children}
    </>
  );
}
