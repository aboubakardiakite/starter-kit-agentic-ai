# Garde-fous et agents sur mesure : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Livrer la version 0.2.0 : socle corrigé, garde-fous réellement bloquants dans Claude Code, Copilot et Codex, agents vérifiés contre le projet.

**Architecture:** La politique proposée vit dans `.agentkit/config.json`. `appliquer` écrit la politique active et copie le contrôle dans `.agentkit/garde/`. Les hooks de chaque IA appellent ce contrôle, qui normalise l'action, décide, puis répond dans le format attendu.

**Tech Stack:** Node 20+, modules ES, `node:test`, aucune dépendance.

**Spec:** `docs/superpowers/specs/2026-12-21-garde-fous-et-agents-design.md`

## Global Constraints

- Node 20 ou plus, aucune dépendance npm, Linux, macOS et Windows.
- Interface, messages et documentation en français, avec accents.
- Garder `brouillon` → accord → `appliquer --code`, les conflits et les écritures limitées au projet.
- Ne jamais ouvrir un fichier de secrets, y compris dans le contrôle et les tests d'essai réel.
- Conserver les hooks et réglages existants de l'utilisateur.
- Une action autorisée ne produit **aucune sortie** : répondre `allow` contournerait les permissions natives.
- Commits locaux sur `garde-fous-et-agents`. Push, fusion et tag seulement après accord de l'utilisateur.

## Faits vérifiés dans la documentation officielle (2026-12-21)

| | Claude Code | Copilot | Codex |
|---|---|---|---|
| Fichier | `.claude/settings.json` | `.github/hooks/agentkit.json` | `.codex/hooks.json` |
| Entrée | `tool_name`, `tool_input` | `toolName`, `toolArgs` | `tool_name`, `tool_input` |
| Shell | `Bash`, `PowerShell` | `bash`, `powershell` | `Bash` |
| Fichiers | `Read`, `Write`, `Edit`, `Grep`, `Glob` | `view`, `create`, `edit`, `grep`, `glob` | `apply_patch`, texte du patch dans `tool_input.command` |
| Demander | `ask` | `ask`, refusé si personne ne peut répondre | **non géré : l'action passe**. Toujours répondre `deny` |
| Hook en erreur | bloque avec `onFailure: "block"` (2.1.295+) | bloque, sauf délai dépassé | l'action peut passer |

Écart avec la spec : grâce à `onFailure`, l'absence de Node **bloque** dans Claude Code et Copilot au lieu de laisser passer. Seul Codex reste non garanti. Le README explique que Node devient requis pour toute l'équipe.

Copilot CLI lit aussi `.claude/settings.json` : le même contrôle peut s'exécuter deux fois, et un hook Claude mal interprété bloquerait tout. La tâche 4 l'essaie en premier.

## Review Focus

1. Texte sensible cité sans être exécuté (`git commit -m "retire rm -rf"`) : autorisé. Tâche 3.
2. Session ouverte dans un sous-dossier ou un worktree : la politique est retrouvée. Tâche 4.
3. Chemins Windows, avec espaces, ou lien symbolique vers `.env` : même décision. Tâche 3.
4. `settings.json` ou `hooks.json` invalide : erreur claire, aucun fichier écrit. Tâche 5.
5. `package.json` absent, illisible ou scripts qui s'appellent en boucle : le contrôle répond toujours. Tâche 3.

## Fichiers

| Fichier | Rôle |
|---|---|
| `skill/scripts/scan.mjs` | Scan : secrets en profondeur, dossiers illisibles, indices de base et de déploiement |
| `skill/scripts/politique.mjs` | Migration, protections proposées, politique active |
| `skill/scripts/garde/commandes.mjs` | Découpage des commandes shell |
| `skill/scripts/garde/regles.mjs` | Décision pour une action |
| `skill/scripts/garde/formats.mjs` | Entrée et réponse de chaque IA |
| `skill/scripts/garde/garde.mjs` | Point d'entrée appelé par les hooks |
| `skill/scripts/adapters/*.mjs` | Déclaration des hooks, en plus des agents |
| `skill/scripts/agentkit.mjs` | CLI, plan, application, vérification |
| `test/{scan,commandes,regles,garde,garde-fous,agents}.test.mjs` | Un fichier par sujet. `kit.test.mjs` reste pour l'existant |

Le dossier `garde/` est copié tel quel dans les projets : il n'importe rien hors de lui-même et des modules Node.

---

### Task 1 : Socle, scan et configuration version 2

**Files:** Modify `skill/scripts/scan.mjs`, `skill/scripts/agentkit.mjs`. Create `skill/scripts/politique.mjs`, `test/scan.test.mjs`.

**Interfaces — Produces:**
- `scanner(racine)` ajoute `illisibles: string[]` et `indices: { base: string[], deploiement: string[] }` (fichiers trouvés).
- `migrer(config) → config` version 2 : `interdits` disparaît, `gardeFous` et `secretsIgnores: string[]` apparaissent.
- `gardeFous = { familles: {[id]: niveau}, chemins: [{motif, niveau}], commandes: [{motif, niveau}], mcpLecture: string[], parOutil: {[ia]: {[id]: niveau}} }`
- `niveau` : `bloquer`, `demander` ou `autoriser`. Les consignes restent dans `regles`.

- [ ] **Step 1 : Tests qui échouent**
```js
// a/b/c/d/.env ; le dossier « prive » en chmod 000 (test ignoré sous Windows et en root)
assert.deepEqual(scanner(r).secrets, ['a/b/c/d/.env']);
assert.deepEqual(scanner(r).illisibles, ['prive']);
// .env créé après un premier init
assert.match(init(r).infos.join(), /Secret non protégé : \.env/);
assert.match(verifier(r).alertes.join(), /Secret non protégé : \.env/);
// c.secretsIgnores = ['.env'] : plus aucune alerte
// migration
assert.deepEqual(migrer({ version: 1, outils: ['claude'], interdits: ['.env'] }).gardeFous.chemins, [{ motif: '.env', niveau: 'bloquer' }]);
assert.deepEqual(migrer(migrer(v1)), migrer(v1));
```
- [ ] **Step 2 :** `node --test test/scan.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** Secrets : parcours complet hors `IGNORES` et dossiers commençant par un point, sans suivre les liens. Indices de base : `prisma/schema.prisma`, `migrations/`, `*.sql`, `docker-compose*.yml`, `compose*.yml`. Indices de déploiement : `firebase.json`, `vercel.json`, `netlify.toml`, `fly.toml`, `*.tf`, `k8s/`, script `deploy` de `package.json`. Un secret est protégé si un chemin `bloquer` lui correspond ou si la famille `secrets` est à `bloquer`. `chargerConfig` et `init` appellent `migrer`. La section « Ne jamais lire ni modifier » vient des chemins `bloquer`.
- [ ] **Step 4 :** `npm test`. Attendu : PASS, tests existants adaptés au champ `gardeFous`.
- [ ] **Step 5 :** Commit `fix: détecter tous les secrets et résister aux dossiers illisibles`.

### Task 2 : Découpage des commandes

**Files:** Create `skill/scripts/garde/commandes.mjs`, `test/commandes.test.mjs`.

**Interfaces — Produces:** `decouper(texte) → { appels: Appel[], douteux: boolean }`, avec `Appel = { mots: string[], entree: string, redirections: string[] }`. `entree` contient le heredoc ou le texte de `echo`/`printf` reçu par un tube.

- [ ] **Step 1 : Tests qui échouent**
```js
const mots = (t) => decouper(t).appels.map((a) => a.mots);
assert.deepEqual(mots('cd app && rm -rf "mon dossier"; ls'), [['cd', 'app'], ['rm', '-rf', 'mon dossier'], ['ls']]);
assert.deepEqual(mots('sudo -u x env A=1 rm f'), [['rm', 'f']]);
assert.deepEqual(mots(`bash -c "git push"`), [['git', 'push']]);
assert.deepEqual(mots('/usr/bin/git -C . push'), [['git', '-C', '.', 'push']]);
assert.deepEqual(mots('echo $(git push)').at(-1), ['git', 'push']);
assert.equal(decouper('echo "DROP TABLE x" | psql').appels.at(-1).entree.trim(), 'DROP TABLE x');
assert.deepEqual(decouper('cat < .env').appels[0].redirections, ['.env']);
assert.equal(decouper('eval "$X"').douteux, true);
assert.equal(decouper('rm "non fermé').douteux, true);
```
- [ ] **Step 2 :** `node --test test/commandes.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter** un lecteur caractère par caractère : guillemets, échappements, `&&`, `||`, `;`, `|`, `&`, retour à la ligne, `$(…)`, accents graves, heredoc. Retirer les préfixes `sudo`, `env`, `command`, `nohup`, `time`, `xargs` et les affectations. Garder le nom de base du programme, sans `.exe`.
- [ ] **Step 4 :** Même commande. Attendu : PASS.
- [ ] **Step 5 :** Commit `feat: analyser les commandes shell`.

### Task 3 : Décision

**Files:** Create `skill/scripts/garde/regles.mjs`, `test/regles.test.mjs`.

**Interfaces**
- Consumes : `decouper`, format `gardeFous`.
- Produces : `decider(action, politique, racine, ia) → { niveau, famille, raison }` et `FAMILLES: { id, titre, defaut, exemple: Action }[]`.
- `Action = { type: 'commande', texte, cwd } | { type: 'lire'|'ecrire'|'supprimer', chemin, cwd } | { type: 'mcp', outil }`

| id | défaut |
|---|---|
| `suppression`, `push`, `base-modification`, `deploiement`, `mcp`, `protection` | `demander` |
| `suppression-hors-projet`, `push-force`, `base-suppression`, `secrets` | `bloquer` |

- [ ] **Step 1 : Tests qui échouent**, en tableau `[action, niveau attendu]` avec la politique par défaut
```js
const CAS = [
  ['rm src/a.js', 'demander'], ['git clean -fd', 'demander'], ['git reset --hard', 'demander'], ['find . -name "*.js" -delete', 'demander'],
  ['rm -rf dist', 'autoriser'], ['rm -rf ~', 'bloquer'], ['rm -rf .', 'bloquer'], ['rm -rf ../autre', 'bloquer'],
  ['git push', 'demander'], ['gh pr merge 3', 'demander'], ['git push -f', 'bloquer'], ['git push --force-with-lease', 'bloquer'], ['git push origin +main', 'bloquer'],
  ['git status', 'autoriser'], ['git commit -m "retire rm -rf et DROP TABLE"', 'autoriser'],
  ['psql -c "DROP TABLE x"', 'bloquer'], ['echo "truncate x" | mysql', 'bloquer'], ['dropdb x', 'bloquer'], ['npx prisma migrate reset', 'bloquer'], ['docker compose down -v', 'bloquer'],
  ['psql -c "DELETE FROM x"', 'demander'], ['npx prisma migrate deploy', 'demander'], ['psql -c "SELECT 1"', 'autoriser'], ['docker compose down', 'autoriser'],
  ['cat .env', 'bloquer'], ['cat < .env.local', 'bloquer'], ['printenv', 'bloquer'], ['cat ~/.aws/credentials', 'bloquer'], ['cat .env.example', 'autoriser'], ['node --env-file=.env app.js', 'autoriser'],
  ['firebase deploy', 'demander'], ['vercel --prod', 'demander'], ['kubectl apply -f x', 'demander'], ['terraform apply', 'demander'], ['terraform plan', 'autoriser'],
  ['npm run deploy', 'demander'],   // script : firebase deploy
  ['npm run build', 'autoriser'],   // script : rm -rf dist && tsc
  ['npm run boucle', 'autoriser'],  // script : npm run boucle
  ['node .claude/skills/starter-kit-agentique/scripts/agentkit.mjs appliquer --code x', 'demander'],
  ['eval "$X git push"', 'demander'],
];
```
Ajouter des tests nommés :
  - `dist` non ignoré par Git → `demander`.
  - Lecture de `C:\\p\\.env`, de `mon dossier/.env` et d'un lien symbolique `x → .env` → `bloquer`.
  - Écriture de `.agentkit/politique.json`, `.agentkit/garde/garde.mjs`, `.claude/settings.json`, `.codex/hooks.json` → `demander`. Écriture de `.agentkit/config.json` → `autoriser`.
  - Outil MCP inconnu → `demander` ; présent dans `mcpLecture` → `autoriser`.
  - `parOutil.codex.mcp = 'autoriser'` agit pour `codex` seulement.
  - Commande composée : la décision la plus stricte gagne.
  - `package.json` illisible → `npm run x` donne `demander`.
- [ ] **Step 2 :** `node --test test/regles.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** Règles à suivre :
  - SQL jugé seulement pour `psql`, `mysql`, `mariadb`, `sqlite3`, `sqlcmd`, `mongosh`, dans les arguments ou `entree`.
  - `cd` change le dossier courant des appels suivants.
  - Suppression sans question : `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `.next`, `__pycache__`, dans le projet et confirmé par `git check-ignore`.
  - Suppression dans le dossier temporaire du système : `demander`, pas `bloquer`.
  - Secrets : `.env*` sauf `example|sample|template|dist`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`, `~/.aws/credentials`, `~/.config/gcloud`, `serviceAccount*.json`. Les arguments de `echo` ne comptent pas, `--env-file` non plus.
  - Scripts `npm`, `pnpm`, `yarn`, `bun` : juger le contenu avec ses `pre` et `post`, mémoire des scripts vus, 5 niveaux au plus.
  - `douteux` et présence de `rm|push|drop|truncate|deploy|\.env` → `demander`.
- [ ] **Step 4 :** Même commande. Attendu : PASS.
- [ ] **Step 5 :** Commit `feat: décider du niveau de chaque action`.

### Task 4 : Contrôle appelé par les hooks

**Files:** Create `skill/scripts/garde/formats.mjs`, `skill/scripts/garde/garde.mjs`, `test/garde.test.mjs`.

**Interfaces**
- Consumes : `decider`.
- Produces : `lireAction(ia, entree) → Action[]`, `repondre(ia, decision) → { sortie: string, code: number }`. Commande : `node .agentkit/garde/garde.mjs <claude|copilot|codex>`, JSON sur l'entrée standard, politique lue dans `../politique.json` par rapport au script.

- [ ] **Step 1 : Essai réel des formats**, dans un projet jetable du dossier temporaire, avec un faux secret. Un contrôle provisoire journalise l'entrée et refuse `echo interdit`. Vérifier avec `claude`, `copilot` et `codex` : hook appelé, refus effectif, noms des outils MCP. Pour Claude : effet de `ask` en mode `bypassPermissions`. Pour Copilot : effet du hook présent dans `.claude/settings.json`. Consigner les résultats dans `docs/essais.md`. S'il faut une connexion ou une approbation, demander à l'utilisateur ; ne jamais contourner la validation des hooks.
- [ ] **Step 2 : Tests qui échouent**, en lançant le vrai processus
```js
const claude = lancer('claude', { tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r });
assert.equal(JSON.parse(claude.stdout).hookSpecificOutput.permissionDecision, 'ask');
const copilot = lancer('copilot', { toolName: 'bash', toolArgs: { command: 'cat .env' }, cwd: r });
assert.equal(JSON.parse(copilot.stdout).permissionDecision, 'deny');
const codex = lancer('codex', { tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r });
assert.equal(JSON.parse(codex.stdout).hookSpecificOutput.permissionDecision, 'deny');
assert.match(codex.stdout, /dans ton terminal/);
const patch = lancer('codex', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Delete File: src/a.js\n*** End Patch' }, cwd: r });
assert.equal(JSON.parse(patch.stdout).hookSpecificOutput.permissionDecision, 'deny');
assert.equal(lancer('claude', { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: r }).stdout, '');
```
Ajouter : `toolArgs` reçu en texte JSON ; `cwd` dans un sous-dossier ; entrée invalide ou `politique.json` absent → code 2 et raison sur stderr.
- [ ] **Step 3 :** `node --test test/garde.test.mjs`. Attendu : FAIL.
- [ ] **Step 4 : Implémenter.** Toute exception → code 2. La raison dit quoi, pourquoi et quoi faire ; elle n'affiche jamais le contenu d'un fichier. Pour Copilot, un outil absent de la liste documentée et des observations du Step 1 est traité comme `mcp`.
- [ ] **Step 5 :** Même commande. Attendu : PASS.
- [ ] **Step 6 :** Commit `feat: contrôler les actions depuis les hooks`.

### Task 5 : Proposer et appliquer les garde-fous

**Files:** Modify `skill/scripts/politique.mjs`, `skill/scripts/agentkit.mjs`, `skill/scripts/adapters/*.mjs`. Create `test/garde-fous.test.mjs`.

**Interfaces**
- Consumes : `FAMILLES`, `scan.indices`, `migrer`.
- Produces : `proposer(scan) → gardeFous`, `politiqueActive(config) → object`. Chaque adaptateur ajoute `hooks: { chemin, fusionner(jsonExistant | null) → json }`. `planifier` ajoute les hooks, `.agentkit/politique.json` et `.agentkit/garde/*`.

- [ ] **Step 1 : Tests qui échouent**
  - `init` sur un projet sans indice : familles toujours proposées (`suppression*`, `push*`, `secrets`, `mcp`, `protection`), sans `base-*` ni `deploiement`. Avec `firebase.json` : `deploiement` présent.
  - Après `appliquer`, le hook Claude contient `onFailure: 'block'` et `timeout: 10`, et `cat .env` est refusé par la copie installée.
  - Hooks existants conservés dans les trois fichiers ; second `brouillon` → « Tout est à jour. ».
  - Modifier `config.gardeFous` sans `appliquer` ne change pas la décision du contrôle installé.
  - `.claude/settings.json` ou `.codex/hooks.json` invalide → erreur qui nomme le fichier, aucun fichier écrit.
  - Retirer une IA ou un garde-fou retire seulement les entrées du kit.
  - Avec Codex, `brouillon` affiche : « Codex ne sait pas demander : ces actions y seront bloquées ».
- [ ] **Step 2 :** `node --test test/garde-fous.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.**
  - Claude : matcher `^(Bash|PowerShell|Read|Write|Edit|NotebookEdit|Grep|Glob|mcp__.*)$`, forme `command: "node"` avec `args: ["${CLAUDE_PROJECT_DIR}/.agentkit/garde/garde.mjs", "claude"]`. Si l'essai de la tâche 4 montre que Copilot l'interprète mal, retenir la forme shell validée par cet essai.
  - Copilot : champs `bash` et `powershell`, `timeoutSec: 10`.
  - Codex : `command` avec `$(git rev-parse --show-toplevel)`, `commandWindows` équivalent, `timeout: 10`.
  - Règles natives Claude, selon les niveaux actifs : `deny` pour `Read` et `Edit` des secrets et `Bash(git push --force *)` ; `ask` pour `Bash(git push *)`. Le manifeste mémorise les règles ajoutées et sait lire l'ancien champ `interdits`.
- [ ] **Step 4 :** `npm test`. Attendu : PASS.
- [ ] **Step 5 :** Commit `feat: proposer et installer les garde-fous`.

### Task 6 : Preuve dans `verifier`

**Files:** Modify `skill/scripts/agentkit.mjs`, `test/garde-fous.test.mjs`.

**Interfaces — Consumes:** `FAMILLES[].exemple`, contrôle installé.

- [ ] **Step 1 : Tests qui échouent**
```js
assert.match(verifier(r).preuves.join('\n'), /secrets : bloqué/);
// hook Claude retiré à la main → erreur /hook absent : Claude Code/
// garde.mjs modifié à la main → erreur /a été modifié à la main/
// politique installée affaiblie à la main → erreur
```
- [ ] **Step 2 :** `node --test test/garde-fous.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** Envoyer chaque `exemple` à la copie installée, pour chaque IA choisie, sans l'exécuter. Terminer par : « Contrôle vérifié. Reste à confirmer que ton IA l'a chargé : », puis dossier de confiance (Claude, Copilot) ou `/hooks` (Codex).
- [ ] **Step 4 :** `npm test`. Attendu : PASS.
- [ ] **Step 5 :** Commit `feat: prouver les garde-fous dans verifier`.

### Task 7 : Agents sur mesure

**Files:** Modify `skill/scripts/agentkit.mjs`. Create `test/agents.test.mjs`.

**Interfaces — Produces:** agent `{ nom, description, acces, instructions, sources: string[], commandes: string[], essai: { etat: 'reussi'|'echoue'|'non_fait', resume, empreinte } }` ; `commandes` contient des noms de `config.commandes`. Commande `essai <nom> --etat reussi|echoue --resume "…"`.

- [ ] **Step 1 : Tests qui échouent**
  - Source inexistante, hors projet ou secrète → `brouillon` échoue en la nommant.
  - Commande absente ou non `valide` → échec qui la nomme.
  - Chemin entre accents graves dans `instructions` qui n'existe pas → échec.
  - `essai` `echoue` → `appliquer` refuse, rien n'est écrit. `non_fait` → alerte seulement.
  - Modifier `instructions` après un essai réussi → traité comme `non_fait`.
  - Source supprimée après `appliquer` → `verifier` signale l'agent.
  - Agent version 1 sans `sources` → fonctionne, avec une alerte.
- [ ] **Step 2 :** `node --test test/agents.test.mjs`. Attendu : FAIL.
- [ ] **Step 3 : Implémenter.** `empreinte` = SHA-256 de la définition sans `essai`. Les sources et commandes validées sont ajoutées aux instructions générées sous « Repères du projet ». Un chemin que l'agent doit créer s'écrit sans accents graves ; le message d'erreur le dit.
- [ ] **Step 4 :** `npm test`. Attendu : PASS.
- [ ] **Step 5 :** Commit `feat: vérifier et essayer les agents`.

### Task 8 : Guidage de l'IA

**Files:** Modify `skill/SKILL.md`, `skill/references/config.md`. Create `skill/references/agents.md`, `skill/references/garde-fous.md`.

- [ ] **Step 1 : Réécrire `SKILL.md`**, 60 lignes au plus, détails dans `references/`. Parcours : IA utilisées → scan → garde-fous proposés en tableau → questions → brouillon → accord → `appliquer` → `verifier` → « Quelle tâche veux-tu confier à un agent ? ».
- [ ] **Step 2 : `agents.md`** : les 7 étapes de la spec, essai en lecture seule ou en worktree temporaire, prévenir du coût en tokens, exemple complet d'un bon agent.
- [ ] **Step 3 : `garde-fous.md`** : familles, niveaux, exceptions, `mcpLecture` (l'IA propose, l'utilisateur valide), que faire après un refus : ne jamais chercher un autre chemin, expliquer et laisser l'utilisateur décider.
- [ ] **Step 4 : Essai** sur une copie jetable d'un projet réel choisi par l'utilisateur : configuration complète, puis création d'un agent. Corriger ce qui bloque.
- [ ] **Step 5 :** Commit `docs: guider la configuration et la création d'agents`.

### Task 9 : Publication

**Files:** Modify `README.md`, `package.json`, `.github/workflows/tests.yml`. Create `LICENSE`, `CHANGELOG.md`.

- [ ] **Step 1 :** Licence MIT, `Copyright (c) 2026 aboubakardiakite`, `"license": "MIT"`, version `0.2.0`, CI avec `macos-latest`.
- [ ] **Step 2 : README** : promesse, extrait réel de la session de la tâche 8, installation par `npx github:aboubakardiakite/starter-kit-agentic-ai#v0.2.0`, tableau de protection par IA, limites (Node requis pour l'équipe, Codex non garanti en cas d'erreur du hook, délai dépassé chez Copilot, `grep -r` et programmes qui ouvrent eux-mêmes un secret), désinstallation.
- [ ] **Step 3 : Essai final** dans les trois CLI, résultats dans `docs/essais.md`. Le README ne déclare « essayé » que ce qui y figure.
- [ ] **Step 4 :** `npm test`, puis installation depuis le dossier local dans un projet vide. Attendu : PASS, `verifier` sans erreur.
- [ ] **Step 5 :** Commit `docs: préparer la version 0.2.0`. **S'arrêter et demander l'accord** avant push et pull request. Après CI verte et fusion, demander à nouveau avant le tag `v0.2.0`.
