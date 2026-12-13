import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";
import { SubNav } from "@/components/shell/sub-nav";

/** Influenceurs (module Marketing, v0.383) : collaborations et kit presse. */
export default async function InfluenceursLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav label="Sections Influenceurs" items={[
        { href: "/influenceurs", label: "Collaborations", exact: true, match: ["/influenceurs/"], exclude: ["/influenceurs/kit"] },
        { href: "/influenceurs/kit", label: "Kit presse" },
      ]} />
      {children}
    </>
  );
}
