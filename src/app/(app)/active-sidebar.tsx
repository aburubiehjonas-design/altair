"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar(props: { personal: string[]; modules: string[]; limited?: boolean; unread?: number; drafts?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return <Sidebar activePath={usePathname()} {...props} />;
}
