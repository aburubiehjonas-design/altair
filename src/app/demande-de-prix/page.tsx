import { PublicLinkBrand } from "@/components/brand/public-link";
import type { Metadata } from "next";
import { PriceRequestView } from "./view";

export const metadata: Metadata = { title: "Demande de prix", robots: { index: false } };

export default function PriceRequestPublicPage() {
  return (
    <main className="relative min-h-dvh px-4 py-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative mx-auto w-full max-w-2xl">
        <PublicLinkBrand />
        <PriceRequestView />
      </div>
    </main>
  );
}
