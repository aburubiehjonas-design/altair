"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar({ limited, haccpOnly, unread, seenRelease, platformAdmin, testOrganization }: { limited?: boolean; haccpOnly?: boolean; unread?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return <Sidebar activePath={usePathname()} limited={limited} haccpOnly={haccpOnly} unread={unread} seenRelease={seenRelease} platformAdmin={platformAdmin} testOrganization={testOrganization} />;
}
