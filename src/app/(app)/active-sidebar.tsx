"use client";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/sidebar";

export function ActiveSidebar() {
  return <Sidebar activePath={usePathname()} />;
}
