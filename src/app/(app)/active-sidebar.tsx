"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar({ limited, unread }: { limited?: boolean; unread?: number }) {
  return <Sidebar activePath={usePathname()} limited={limited} unread={unread} />;
}
