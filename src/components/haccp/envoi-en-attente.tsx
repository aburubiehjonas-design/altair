"use client";
import dynamic from "next/dynamic";

/**
 * Envoi des saisies gardées depuis « Qui êtes-vous ? ». Chargé seulement là : la mise en page est commune à tout ALTAIR, et
 * l'importer directement alourdissait chaque page du code hors ligne de l'HACCP (appli HACCP, tour 18).
 */
const Envoi = dynamic(() => import("@/app/(app)/haccp/offline-sync").then((m) => m.HaccpOfflineSync), { ssr: false });
export const EnvoiEnAttente = () => <Envoi attente />;
