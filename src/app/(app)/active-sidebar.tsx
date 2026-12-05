"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";
import type { MenuCategory } from "@/lib/shell/menu";

export function ActiveSidebar(props: { personal: string[]; menu: MenuCategory[]; favorites: string[]; limited?: boolean; unread?: number; drafts?: number; seenRelease?: string | null; platformAdmin?: boolean; testOrganization?: boolean }) {
  return <Sidebar activePath={usePathname()} {...props} />;
}
