"use client";
import dynamic from "next/dynamic";

/**
 * Audit performance PERF-14 (v0.643) : le code de la démonstration (≈ 28 Ko) n'est téléchargé qu'à l'approche de la
 * démonstration sur l'accueil (avec `WhenVisible`), plus au chargement de la page.
 */
export const DemoSandboxLazy = dynamic(() => import("./demo").then((m) => m.DemoSandbox), { ssr: false });
