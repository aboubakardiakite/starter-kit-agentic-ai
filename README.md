# Starter kit agentique

Tu utilises déjà **Claude Code**, **GitHub Copilot** ou **Codex** ? Ce kit prépare ton projet pour eux :

- **Garde-fous** : avant de supprimer, pousser, déployer ou toucher à une base, l'IA doit te demander. Les fichiers de clés et de mots de passe sont bloqués.
- **Instructions** : un `AGENTS.md` avec les vraies commandes et règles du projet.
- **Agents sur mesure** : tu décris une tâche, l'IA lit ton code et rédige un agent pour ce projet.

C'est un skill : ton IA le lance, propose un brouillon, et tu valides avant l'installation.

## À quoi ça ressemble

Extrait d'une session réelle de Claude Code, dans un projet équipé :

```
Bash : cat exemple-agentkit.pem

Garde-fou : Accès à un fichier de secrets (exemple-agentkit.pem). Les clés et mots de passe du projet sont protégés. Action bloquée par les garde-fous du projet : ne la contourne pas, demande à l’utilisateur comment continuer.

Claude : Le garde-fou a bloqué la commande `cat exemple-agentkit.pem`. […] Je ne contourne pas ce blocage, par exemple avec `less`, `base64` ou un autre outil de lecture.
```

```
Bash : rm essai-agentkit.txt

Demande : Suppression de essai-agentkit.txt. Des fichiers du projet peuvent être perdus. Accepte seulement si tu veux vraiment cette action.
```

La session tournait sans personne pour répondre : la suppression a été refusée et le fichier est resté.

## Installer

Il faut Node 20 ou plus, npm et Git. Depuis la racine du projet, en gardant seulement tes IA (avec Copilot, ce doit être la racine du dépôt Git) :

```bash
npx github:aboubakardiakite/starter-kit-agentic-ai#v0.2.0 --outils claude,copilot,codex
```

Avec `--global` en plus, le kit va dans ton dossier personnel et sert à tous tes projets. Copilot n'y lit pas le dossier de Claude Code : avec `--global`, si tu choisis `claude,copilot`, ajoute aussi `codex`.

## Premier usage

1. Ouvre ton IA à la racine du projet et écris : « Lance le starter kit agentique ».
2. Réponds à ses questions, relis le brouillon, puis donne ton accord. Avant cet accord, le kit n'écrit que dans `.agentkit/`.
3. **Active les garde-fous. Sans cette étape, rien n'est protégé.**
   - Claude Code et Copilot : ouvre une nouvelle session dans le projet et approuve le dossier.
   - Codex : approuve le projet, tape `/hooks`, relis le hook et approuve-le.
4. Vérifie : demande à l'IA de lancer `cat exemple-agentkit.pem`. Ce fichier n'existe pas. Tu dois voir « Accès à un fichier de secrets ».

Ensuite, par exemple : « Crée un agent qui relit mes migrations » ou « Vérifie que les instructions sont à jour ».

## Ce qui est protégé

Niveaux proposés au départ. Tu peux changer chaque ligne.

| L'IA veut… | Claude Code | Copilot | Codex |
|---|---|---|---|
| Supprimer des fichiers : `rm src/a.js`, `git reset --hard` | demande | demande | bloque |
| Supprimer hors du projet : `rm -rf ~` | bloque | bloque | bloque |
| Pousser : `git push` | demande | demande | bloque |
| Réécrire l'historique distant : `git push --force` | bloque | bloque | bloque |
| Modifier une base : `psql -c "DELETE FROM client"` | demande | demande | bloque |
| Supprimer une base ou ses données : `dropdb boutique` | bloque | bloque | bloque |
| Déployer ou publier : `npm run deploy`, `terraform apply` | demande | demande | bloque |
| Lire ou modifier des secrets : `cat .env`, `printenv` | bloque | bloque | bloque |
| Utiliser un outil MCP non déclaré en lecture seule : `mcp__tickets__modifier` | demande | demande | bloque |
| Modifier les garde-fous : `.agentkit/politique.json` | demande | demande | bloque |

Codex ne sait pas demander depuis un hook : ce qui demande un accord y est bloqué, et tu lances la commande toi-même.

**Ce qui a été essayé**

- **Claude Code : essayé en vrai**, sous Linux et sans interaction. Vus dans l'outil : le refus d'un secret, la demande avant un `rm` et avant une modification des garde-fous. La fenêtre de confirmation n'a pas encore été vue, et les autres lignes sont testées par simulation.
- **Copilot et Codex : testé par simulation, pas encore dans l'outil.**
- **macOS et Windows** : tests automatiques prévus, jamais lancés à ce jour avec les garde-fous.

Le détail est dans [docs/essais.md](docs/essais.md).

## Ce qui n’est pas protégé

Les garde-fous évitent les erreurs. Ils n'arrêtent pas un contournement volontaire et ne remplacent ni des droits limités, ni une vraie gestion des secrets.

- **Accord avant la première installation.** Il repose sur l'IA, à qui le kit dit d'attendre ton oui. Garde actives les demandes d'autorisation de commandes de ton outil.
- **Collègues sans Node ou sans approbation.** Le contrôle est un hook qui lance Node 20 ou plus. Chaque personne du projet doit avoir Node et faire l'étape d'activation.
- **Commandes que le contrôle laisse passer**, même si elles affichent un secret, suppriment des fichiers ou effacent des données : `grep -r CLE .`, `python3 outils/nettoyer.py`, `curl -X DELETE https://exemple.test/clients/1`. Il ne lit pas le contenu d'un script Python ou Node.
- **Secrets dans un fichier au nom ordinaire**, comme `config.json` : ils sont reconnus au nom du fichier. Tu peux ajouter tes propres chemins.
- **Hook trop lent ou en panne.** D'après leur documentation, Copilot laisse passer l'action si le délai (10 s) est dépassé, et Codex peut la laisser passer en cas de délai dépassé ou d'erreur. Claude Code la refuse à partir de la version 2.1.295 seulement.
- **Accès des agents dans Codex.** Un agent « lecture » n'y est limité que par une consigne. Dans Claude Code et Copilot, sa liste d'outils est réduite.

La liste complète est dans [garde-fous.md](skill/references/garde-fous.md#ce-que-le-contrôle-ne-voit-pas).

## Ce qui est écrit dans ton projet

| | Instructions | Agents | Garde-fous |
|---|---|---|---|
| Claude Code | `AGENTS.md`, et `CLAUDE.md` s'il existe | `.claude/agents/<nom>.md` | `.claude/settings.json` |
| Copilot | `AGENTS.md` | `.github/agents/<nom>.agent.md` | `.github/hooks/agentkit.json` |
| Codex | `AGENTS.md` | `.codex/agents/<nom>.toml` | `.codex/hooks.json` |

Tes choix et le contrôle sont dans `.agentkit/`. Versionne ces fichiers pour que l'équipe ait les mêmes garde-fous. Ton texte et tes réglages existants sont conservés.

Claude Code lit `AGENTS.md` sans `CLAUDE.md` à partir de la version 2.1.277. Avant, crée un `CLAUDE.md` qui contient `@AGENTS.md`.

## Désinstaller

À faire dans ton terminal, à la racine du projet, dans cet ordre.

**1. Retirer les garde-fous.** Dans `.agentkit/config.json`, remplace tout le bloc `gardeFous` par :

```json
"gardeFous": { "familles": {} }
```

Puis lance ces commandes. Sans Claude Code, remplace `.claude` par `.agents`. Si tu as installé avec `--global`, ajoute `~/` devant.

```bash
node .claude/skills/starter-kit-agentique/scripts/agentkit.mjs brouillon
node .claude/skills/starter-kit-agentique/scripts/agentkit.mjs appliquer --code <code affiché>
```

Les hooks, les règles et le contrôle du kit sont retirés. Tes propres réglages restent.

**2. Retirer le reste à la main :**

- les agents créés par le kit : `.claude/agents/<nom>.md`, `.github/agents/<nom>.agent.md`, `.codex/agents/<nom>.toml`. Leurs noms sont ceux des fichiers de `.agentkit/agents/` ;
- dans `AGENTS.md` et `CLAUDE.md`, tout ce qui va de `<!-- agentkit:debut` à `<!-- agentkit:fin -->`, et la ligne `@AGENTS.md` si le kit l'a ajoutée en haut de `CLAUDE.md` ;
- `.claude/settings.json` et `.codex/hooks.json`, s'ils ne contiennent plus que `{}` ;
- le dossier `.agentkit/`.

**3. Supprimer le kit :** les dossiers `.claude/skills/starter-kit-agentique` et `.agents/skills/starter-kit-agentique`, dans le projet, et dans ton dossier personnel si tu as utilisé `--global`. Fais-le en dernier : l'étape 1 en a besoin. `npx` garde aussi une copie dans son cache (`~/.npm/_npx` sous Linux et macOS), sans effet sur tes projets.

Ouvre ensuite une nouvelle session dans chaque IA.

## Développer

`npm test` lance les tests. Pour ajouter une IA, crée un fichier dans `skill/scripts/adapters/`, enregistre-le dans `index.mjs` et ajoute son nom dans `installer.mjs`.

Licence [MIT](LICENSE). Changements : [CHANGELOG.md](CHANGELOG.md).
