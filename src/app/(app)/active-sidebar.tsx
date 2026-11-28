"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar({ limited, haccpOnly, unread }: { limited?: boolean; haccpOnly?: boolean; unread?: number }) {
  return <Sidebar activePath={usePathname()} limited={limited} haccpOnly={haccpOnly} unread={unread} />;
}
