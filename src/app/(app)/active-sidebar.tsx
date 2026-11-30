"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar({ limited, haccpOnly, unread, drafts, seenRelease, platformAdmin, testOrganization }: { limited?: boolean; haccpOnly?: boolean; unread?: number; drafts?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return <Sidebar activePath={usePathname()} limited={limited} haccpOnly={haccpOnly} unread={unread} drafts={drafts} seenRelease={seenRelease} platformAdmin={platformAdmin} testOrganization={testOrganization} />;
}
