"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Sidebar } from "@/components/shell/sidebar";
import type { NavCategory } from "@/lib/shell/categories";

export function ActiveSidebar(props: {
  categories: NavCategory[];
  tools?: ReactNode;
  account?: ReactNode;
  drafts?: number;
}) {
  return <Sidebar activePath={usePathname()} {...props} />;
}
