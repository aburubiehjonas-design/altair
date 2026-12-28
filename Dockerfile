# ALTAIR — image de production multi-étapes.
#   cible « app »   : serveur Next.js autonome (utilisateur non root)
#   cible « tools » : migrations et création de compte administrateur

# Image de base épinglée par son empreinte (audit ChatGPT SEC-11) : la même image à chaque construction ; Dependabot propose
# chaque mois la nouvelle empreinte, testée par la CI.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
# Correctifs appliqués par pnpm à l'installation (patches/README.md).
COPY patches ./patches
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Clé des actions serveur STABLE d'une version à l'autre (20/12/2026, « le site bug à chaque mise en ligne ») : sans elle,
# Next.js en tire une au hasard à chaque construction et renomme TOUTES les actions (enregistrer, valider…) ; un onglet
# ouvert avant la mise en ligne échouait alors au premier clic. Fournie par la CI en secret de construction (jamais
# dans une couche de l'image ni dans les journaux) ; absente (construction locale), Next.js en tire une comme avant.
RUN --mount=type=secret,id=actions_key \
  if [ -s /run/secrets/actions_key ]; then export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/actions_key)"; fi; \
  ALTAIR_CARTES=1 pnpm build && node scripts/cartes-erreurs.mjs /app/cartes-erreurs
# Carte du code pour Admin ALTAIR › Développeurs (v0.485) : mesurée ici, jamais commitée.
RUN node_modules/.bin/tsx scripts/code-map.ts /app/code-map.json
# Modèle de détourage des photos (v0.239, U²-Netp, Apache-2.0) : téléchargé ici, empreinte vérifiée.
RUN node scripts/fetch-cutout-model.mjs /app/models

# Outils d'exploitation : migrations Drizzle, création d'administrateur (tsx).
FROM deps AS tools
COPY . .
ENV NODE_ENV=production ALTAIR_ENV=production
USER node
CMD ["node_modules/.bin/tsx", "scripts/migrate.ts"]

FROM ${NODE_IMAGE} AS app
ENV NODE_ENV=production ALTAIR_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# Correctifs de sécurité du système (audit cyber du 20/12/2026, CX-03) : la couche apt est gardée en cache par la CI ; sans
# cette valeur qui change chaque semaine (fournie par la CI), Tesseract et Poppler n'étaient mis à jour qu'avec l'image de base
# (Dependabot, une fois par mois). `apt-get upgrade` applique en plus les correctifs du système de l'image de base.
ARG APT_SEMAINE=local
# Lecture des bons de livraison sur le serveur (Tesseract, Poppler) et polices libres pour dessiner les images des réseaux sociaux (@napi-rs/canvas).
# ALTAÏR PDF (v0.664, ADR-362) : qpdf (Apache-2.0) et Ghostscript (AGPL, programme séparé non modifié) en plus, langues
# de lecture courantes en cuisine ; util-linux (prlimit) borne la mémoire et le temps de chaque traitement.
# Coréen et thaï dans les documents (C06-165) : NanumGothic, dont seules les deux graisses utilisées restent, et Garuda.
# Carlito et Caladea (libres) : mêmes largeurs que Calibri et Cambria, les polices habituelles de Word et d'Excel.
# v0.665 : LibreOffice sans interface (MPL-2.0, accord de Jonas du 20/12/2026) pour Word, Excel, PowerPoint ↔ PDF.
RUN echo "correctifs ${APT_SEMAINE}" && apt-get update \
 && apt-get -y upgrade \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-fra tesseract-ocr-eng tesseract-ocr-ita tesseract-ocr-spa tesseract-ocr-deu tesseract-ocr-por tesseract-ocr-ara poppler-utils qpdf ghostscript util-linux fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core fonts-droid-fallback fonts-nanum fonts-tlwg-garuda-ttf fontconfig libheif-examples \
    libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-draw-nogui \
 && find /usr/share/fonts/truetype/nanum -type f ! -name 'NanumGothic.ttf' ! -name 'NanumGothicBold.ttf' -delete \
 && rm -rf /var/lib/apt/lists/*
# Les autres polices de bureau absentes du serveur : la police libre la plus proche plutôt que DejaVu, trop large.
COPY deploy/polices-office.conf /etc/fonts/local.conf
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/models ./models
COPY --from=build --chown=node:node /app/code-map.json ./code-map.json
# Cartes du code (v0.806) : pile d'une erreur ramenée au vrai fichier, lues par le serveur, jamais servies (~13 Mo).
COPY --from=build --chown=node:node /app/cartes-erreurs ./cartes-erreurs
# Fiches de version de la page Nouveautés (v0.644, audit de propreté PR-03), lues au démarrage du serveur.
COPY --from=build --chown=node:node /app/versions ./versions
# Sens des mots pour la recherche de l'aide (ADR-450), lu par le serveur ; sans lui, elle cherche par les mots seuls.
COPY --from=build --chown=node:node /app/data/aide-mots.bin ./data/aide-mots.bin
# Journal des migrations : la sonde de santé vérifie que toutes sont appliquées en base (ADR-185).
COPY --from=build --chown=node:node /app/drizzle/meta/_journal.json ./drizzle/meta/_journal.json
# Plusieurs copies du serveur sur le même port (ALTAIR_APP_WORKERS, défaut 2 ; 1 = server.js seul).
COPY --from=build --chown=node:node /app/scripts/cluster-server.cjs ./cluster.cjs
# Fichiers gardés hors de la base (C12-010) : le volume du serveur reprend le propriétaire de ce dossier vide.
RUN install -d -m 700 -o node -g node /data/fichiers
# Ce que le serveur lance hors du code compilé doit être dans l'image : sans unpdf, plus aucun PDF n'était lu (C12-124).
RUN node --input-type=module -e 'await (await import("unpdf")).getResolvedPDFJS()'
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "cluster.cjs"]
