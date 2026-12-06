import { MODULE_APP_CODES, moduleApp, moduleManifest } from "@/lib/pwa/module-apps";

/**
 * Manifeste de l'application installable d'un module (HACCP, Achats, Planning, Pointeuse), v0.224.
 * Public et sans donnée : seulement le nom, la page de départ et les icônes du module.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return MODULE_APP_CODES.map((code) => ({ code }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const app = moduleApp((await params).code);
  if (!app) return new Response("Introuvable", { status: 404 });
  return new Response(JSON.stringify(moduleManifest(app)), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
