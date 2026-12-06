# Travailler sur Altaïr

Lis [CLAUDE.md](CLAUDE.md) avant de travailler sur le projet. Ce fichier contient les consignes communes aux agents de développement.

Pour reprendre une tâche, consulte la [feuille de route 90/100](ALTAIR_ROADMAP_90.md), le [suivi du projet](ALTAIR_PROGRESS.md) et le [journal des modifications](CHANGELOG.md). Vérifie dans Git la branche et le dernier commit de la tâche.

Lorsque Claude et Codex travaillent en parallèle, utilise une branche par tâche. Pour transmettre le travail, résume dans la pull request les changements, les vérifications effectuées et les décisions qui restent à prendre.

Une fusion sur `main` déclenche le déploiement en production. Depuis le 4 décembre 2026, le porteur donne son accord permanent à Codex pour les mises en production d'Altaïr. Après les vérifications, fusionne sans redemander son accord et suis le déploiement jusqu'au résultat du contrôle de santé. Prépare une note « Nouveautés » à chaque nouvelle version et communique une estimation du temps restant au début des modifications et aux étapes clés.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
