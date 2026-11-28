import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { recipeItemOptions } from "@/lib/services/stock";
import { Card, PageHeader } from "@/components/ui/primitives";
import { RecipeForm } from "../recipe-form";

export const metadata: Metadata = { title: "Nouvelle fiche technique" };

export default async function NewRecipePage() {
  const s = await requirePage("recipes.manage");
  const items = await recipeItemOptions(s.ctx);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Menus" title="Nouvelle fiche technique" description="Indiquez les quantités pour la recette entière et le nombre de portions qu'elle produit." />
      <Card><RecipeForm items={items} initial={{ name: "", course: "plat", portions: "1", sellingPriceTtc: "", vatRate: "0.10", method: "", lines: [] }} /></Card>
    </>
  );
}
