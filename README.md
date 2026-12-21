# Starter kit agentique

Un skill lancé par ton IA. Il scanne le projet, prépare les instructions et crée des agents à la demande pour **Claude Code**, **GitHub Copilot** et **Codex**. L'IA propose, tu valides.

## Installer

Il faut Node 20 ou plus et Git. Depuis la racine du projet à équiper :

```bash
npx github:aboubakardiakite/starter-kit-agentic-ai --outils claude,copilot,codex
```

Avec `--global`, le kit est disponible dans tous tes projets.

## Utiliser

Dans ton IA :

- « Lance le starter kit agentique »
- « Crée un agent qui relit mes migrations »
- « Vérifie que les instructions sont à jour »

L'IA demande quelles IA tu utilises, scanne le projet, te pose quelques questions, puis montre un brouillon. Rien n'est ajouté à tes instructions ni à tes agents avant ton accord.

## Ce qui est généré

| | Instructions | Agents |
|---|---|---|
| Claude Code | `AGENTS.md` (et `CLAUDE.md` s'il existe) | `.claude/agents/*.md` |
| Copilot | `AGENTS.md` | `.github/agents/*.agent.md` |
| Codex | `AGENTS.md` | `.codex/agents/*.toml` |

Tes choix sont dans `.agentkit/`, à versionner. Ton texte hors des repères `agentkit` est conservé.

## Limites

- La validation repose sur l'IA, qui doit te demander avant `appliquer`. Garde les demandes d'autorisation de commandes actives.
- Les chemins à bloquer (`gardeFous.chemins`) sont bloqués dans les réglages de Claude Code. Pour Copilot et Codex, ce sont des consignes. Aucun des deux ne remplace une bonne gestion des secrets.
- Codex ne limite pas les outils par agent : l'accès « lecture » y est une consigne.
- Claude Code lit `AGENTS.md` seul à partir de la version 2.1.277. Avant, crée un `CLAUDE.md` contenant `@AGENTS.md`.

## Développer

`npm test` lance les tests. Pour ajouter une IA, crée un fichier dans `skill/scripts/adapters/`, enregistre-le dans `index.mjs` et ajoute son nom dans `installer.mjs`.
