"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Sidebar } from "@/components/shell/sidebar";
import type { NavCategory } from "@/lib/shell/categories";
import { PlanningMenuRail } from "./planning/menu-rail";

export function ActiveSidebar(props: { categories: NavCategory[]; tools?: ReactNode; account?: ReactNode }) {
  return (
    <>
      <PlanningMenuRail />
      <Sidebar activePath={usePathname()} {...props} />
    </>
  );
}
