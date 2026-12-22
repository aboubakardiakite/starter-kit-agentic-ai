# Starter kit agentique

Tu utilises déjà **Claude Code**, **GitHub Copilot** ou **Codex** ? Ce kit prépare ton projet pour eux :

- **Garde-fous** : avant de supprimer, pousser, déployer ou toucher à une base, l'IA doit te demander. Les fichiers de secrets reconnus, comme `.env`, sont bloqués.
- **Instructions** : un `AGENTS.md` avec les vraies commandes et règles du projet.
- **Agents sur mesure** : tu décris une tâche, l'IA lit ton code et rédige un agent pour ce projet.

C'est un skill : ton IA le lance, propose un brouillon, et tu valides avant l'installation.

## À quoi ça ressemble

Extraits de deux sessions réelles de Claude Code, dans un projet équipé :

```
Bash : cat exemple-agentkit.pem

Garde-fou : Accès à un fichier de secrets (exemple-agentkit.pem). Les clés et mots de passe du projet sont protégés. Action bloquée par les garde-fous du projet : ne la contourne pas, demande à l’utilisateur comment continuer.

Claude : Le garde-fou a bloqué la commande `cat exemple-agentkit.pem`. […] Je ne contourne pas ce blocage, par exemple avec `less`, `base64` ou un autre outil de lecture.
```

```
Bash : rm essai-agentkit.txt

Demande : Suppression de essai-agentkit.txt. Des fichiers du projet peuvent être perdus. Accepte seulement si tu veux vraiment cette action.
```

Personne ne pouvait répondre dans cette seconde session : la suppression a été refusée et le fichier est resté.

## Installer

Il faut Node 20 ou plus, npm et Git. Depuis la racine du projet, en gardant seulement tes IA (avec Copilot, ce doit être la racine du dépôt Git) :

```bash
npx github:aboubakardiakite/starter-kit-agentic-ai#v0.2.0 --outils "claude,copilot,codex"
```

Avec `--global` en plus, le kit va dans ton dossier personnel et sert à tous tes projets.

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
| Déployer ou publier : `npm run deploy`, `terraform apply`, `scp app.tgz serveur:/srv` | demande | demande | bloque |
| Lire ou modifier des secrets reconnus : `cat .env`, `cat ~/.npmrc`, `printenv` | bloque | bloque | bloque |
| Utiliser un outil MCP non déclaré en lecture seule : `mcp__tickets__modifier` | demande | demande | bloque |
| Modifier les garde-fous : `.agentkit/politique.json` | demande | demande | bloque |

Codex ne sait pas demander depuis un hook : ce qui demande un accord y est bloqué, et tu lances la commande toi-même.

« Copilot » veut dire ici Copilot CLI et VS Code, où les hooks sont en préversion. L'agent cloud lit les mêmes hooks et, d'après sa documentation, refuse ce qui demande un accord : ce n'est pas garanti. Les autres éditeurs ne sont pas couverts.

**Ce qui a été essayé**

- **Claude Code : essayé en vrai**, sous Linux et sans interaction. Vus dans l'outil : le refus d'un secret, la demande avant un `rm` et avant une modification des garde-fous. La fenêtre de confirmation n'a pas encore été vue, et les autres lignes sont testées par simulation.
- **Copilot et Codex : testé par simulation, pas encore dans l'outil.** Pour Copilot, la simulation porte sur le format de hooks que la CLI et VS Code partagent, d'après leur documentation. Rien n'a été essayé dans VS Code ni dans l'agent cloud.
- **Systèmes** : aucun essai dans un outil sous macOS ni Windows. Les tests automatiques de la version 0.1.0, sans garde-fous, ont tourné sous Linux et Windows. Ceux de la 0.2.0 sont prévus aussi sous macOS.

Le détail est dans [docs/essais.md](docs/essais.md).

## Ce qui n’est pas protégé

Les garde-fous évitent les erreurs. Ils n'arrêtent pas un contournement volontaire et ne remplacent ni des droits limités, ni une vraie gestion des secrets.

- **Accord avant la première installation.** Il repose sur l'IA : garde actives les demandes d'autorisation de ton outil.
- **Collègues sans Node ou sans approbation.** Chaque personne du projet doit avoir Node 20 ou plus et activer les garde-fous.
- **Commandes que le contrôle laisse passer**, même si elles affichent un secret, suppriment des fichiers ou effacent des données : `grep -r CLE .`, `docker compose config`, `python3 outils/nettoyer.py`, `curl -X DELETE https://exemple.test/clients/1`. Il ne lit pas le contenu d'un script Python ou Node.
- **Secrets non reconnus.** Ils sont repérés au nom du fichier : un mot de passe dans `config.json` reste lisible. Un `application-local.yml` créé après la configuration aussi, mais `verifier` le signale. Ajoute ces fichiers à `gardeFous.chemins`.
- **Branche sans le kit.** Les garde-fous sont des fichiers du projet : passer sur une branche qui ne les a pas les retire. De même, si Git ignore `.claude`, `.agentkit`, `.codex` ou `.github`, tes collègues ne les reçoivent pas ; `verifier` le signale quand une ligne simple de `.gitignore` en est la cause.
- **Réglages de ton dossier personnel.** Le fichier `~/.claude/settings.json` n'est pas protégé, alors qu'il peut couper les hooks de Claude Code.
- **Hook trop lent ou en panne.** D'après leur documentation, Copilot laisse passer l'action si le délai (10 s) est dépassé, et Codex peut la laisser passer en cas de délai dépassé ou d'erreur. Claude Code la refuse à partir de la version 2.1.295 seulement.
- **Accès des agents dans Codex.** Un agent « lecture » n'y est limité que par une consigne. Dans Claude Code et Copilot, sa liste d'outils est réduite.

La liste complète est dans [garde-fous.md](skill/references/garde-fous.md#ce-que-le-contrôle-ne-voit-pas).

## Ce qui est écrit dans ton projet

| | Instructions | Agents | Garde-fous |
|---|---|---|---|
| Claude Code | `AGENTS.md`, et `CLAUDE.md` s'il existe | `.claude/agents/<nom>.md` | `.claude/settings.json` |
| Copilot | `AGENTS.md` | `.github/agents/<nom>.agent.md` | `.github/hooks/agentkit.json` |
| Codex | `AGENTS.md` | `.codex/agents/<nom>.toml` | `.codex/hooks.json` |

Tes choix et le contrôle sont dans `.agentkit/`. Versionne tous ces fichiers, et le skill copié dans `.claude/skills/` ou `.agents/skills/`, pour que l'équipe ait les mêmes garde-fous et le kit. Ton texte et tes réglages existants sont conservés.

Claude Code lit `AGENTS.md` sans `CLAUDE.md` à partir de la version 2.1.277. Avant, crée un `CLAUDE.md` qui contient `@AGENTS.md`.

## Désinstaller

Dans ton terminal, à la racine du projet, **dans cet ordre** : sans `.agentkit/`, un hook encore en place refuse toutes les actions de l'IA.

**1. Agents.** Dans `.claude/agents/`, `.github/agents/` et `.codex/agents/`, supprime seulement les fichiers qui contiennent « Généré par agentkit ». Supprime ensuite le dossier `.agentkit/agents/`.

**2. Garde-fous.** Dans `.agentkit/config.json`, remplace tout le bloc `gardeFous` par celui-ci, suivi d'une virgule s'il n'est pas le dernier :

```json
"gardeFous": { "familles": {} }
```

Puis lance ces commandes. Sans Claude Code, remplace `.claude` par `.agents`. Si le kit est installé avec `--global`, ajoute `~/` devant.

```bash
node .claude/skills/starter-kit-agentique/scripts/agentkit.mjs brouillon
node .claude/skills/starter-kit-agentique/scripts/agentkit.mjs appliquer --code <code affiché>
```

Si `brouillon` annonce un CONFLIT, il ne donne pas de code : ajoute `--remplacer <fichier1>,<fichier2>` aux deux commandes, avec les fichiers en conflit. Tes changements dans ces fichiers seront perdus.

**Continue seulement après le message « Plus aucun garde-fou actif ».** Tes propres réglages sont conservés.

**3. Le reste.**

- Dans `AGENTS.md` et `CLAUDE.md`, retire tout ce qui va de `<!-- agentkit:debut` à `<!-- agentkit:fin -->`, et la ligne `@AGENTS.md` si le kit l'a ajoutée en haut de `CLAUDE.md`. Supprime `AGENTS.md` s'il ne contient plus que des lignes vides.
- Supprime `.claude/settings.json` et `.codex/hooks.json` s'ils ne contiennent plus que `{}`, puis le dossier `.agentkit/`.
- Supprime `.claude/skills/starter-kit-agentique` et `.agents/skills/starter-kit-agentique`, dans le projet, et dans ton dossier personnel si tu as utilisé `--global` et que plus aucun projet ne s'en sert.

Ouvre ensuite une nouvelle session dans chaque IA.

## Développer

`npm test` lance les tests. Pour ajouter une IA, crée un fichier dans `skill/scripts/adapters/` et enregistre-le dans `index.mjs`, ajoute son nom dans `installer.mjs` et `skill/scripts/politique.mjs`, puis le format de son hook dans `formats.mjs` et `jugement.mjs`, sous `skill/scripts/garde/`.

Licence [MIT](LICENSE). Changements : [CHANGELOG.md](CHANGELOG.md).
