"use client";
import dynamic from "next/dynamic";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";

/**
 * Envoi des saisies gardées depuis « Qui êtes-vous ? ». Chargé seulement là : la mise en page est commune à tout ALTAIR, et
 * l'importer directement alourdissait chaque page du code hors ligne de l'HACCP (appli HACCP, tour 18).
 */
const Envoi = dynamic(
  () => auRetourDuReseau(() => import("@/app/(app)/haccp/offline-sync").then((m) => m.HaccpOfflineSync)),
  { ssr: false },
);
export const EnvoiEnAttente = () => <Envoi attente />;
