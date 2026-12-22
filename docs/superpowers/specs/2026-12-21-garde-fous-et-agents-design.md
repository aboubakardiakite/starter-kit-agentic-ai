# Design : socle, garde-fous et agents sur mesure

Date : 2026-12-21. Statut : approuvé par l'utilisateur le 2026-12-21, y compris les propositions [P]. Cible : version 0.2.0.

Légende : **[U]** demandé par l'utilisateur, **[P]** proposition à valider.

## Intention

**[U]** Faire du kit un outil vraiment bien fait, à partager à des développeurs qui utilisent déjà Claude Code, Copilot ou Codex. Une fois le projet configuré, ils créent à la demande des agents adaptés à ce projet, protégés par des garde-fous choisis après le scan.

**[U]** Actions redoutées : supprimer des fichiers, pousser du code, supprimer la base de données, lire les clés API, déployer en production, modifier des données par un MCP, le tout sans accord.

## Périmètre

Cette livraison : socle, garde-fous, agents sur mesure.

Livraisons suivantes, chacune avec son propre design : connexion des MCP, import et adaptation de skills, optimisation des tokens. Ici, on protège les MCP déjà connectés, on n'en connecte pas.

### Ce qui serait un échec
- Annoncer une protection qui ne bloque pas réellement.
- Poser tellement de questions que l'utilisateur désactive tout.
- Livrer un agent générique, ou qui cite des fichiers inexistants.
- Écraser des réglages ou des hooks existants.

## Contraintes

- Node 20 ou plus, aucune dépendance npm, Linux, macOS et Windows.
- Interface et documentation en français **[P]**.
- Garder `brouillon` → accord → `appliquer --code`, les conflits et les écritures limitées au projet.
- Le scan n'ouvre jamais un fichier de secrets.
- Les garde-fous évitent les erreurs. Ils n'arrêtent pas un contournement volontaire et ne remplacent ni sandbox, ni droits limités, ni gestion des secrets. Le README le dit.

## Approches étudiées

1. **Guider l'IA seulement.** Rapide, mais rien n'est contrôlé.
2. **L'IA rédige, le script contrôle.** Choix **[U]**. Plus long, mais les références sont vérifiées et l'agent est essayé.
3. **Catalogue de modèles.** Immédiat, mais générique et coûteux à maintenir.

Pour les garde-fous **[P]** : une politique unique et un script de contrôle commun, appelés par les hooks de chaque IA. Des règles natives seules ne couvrent pas les trois outils de la même façon.

## 1. Socle

- `init` signale les fichiers de secrets apparus depuis la configuration, et `verifier` lève une alerte. Un secret volontairement retiré est mémorisé et n'est plus signalé.
- La recherche de secrets descend dans tout le projet, hors dossiers ignorés. La détection des modules reste à 3 niveaux.
- Un dossier illisible est ignoré et listé dans le résultat du scan.
- Licence MIT **[P]**, `CHANGELOG.md`, tag `v0.2.0`. Le README recommande une installation fixée sur un tag.
- Le README montre un exemple réel de session et de résultat.
- Une configuration version 1 est migrée sans perte : chaque entrée d'`interdits` devient un chemin bloqué.

## 2. Garde-fous

### Niveaux
- **bloquer** : action refusée, avec la raison.
- **demander** : l'IA affiche sa demande de confirmation native. Un accord écrit dans la conversation ne suffit pas.
- **consigne** : phrase dans `AGENTS.md`, sans blocage.

Si une IA ne sait pas demander depuis un hook, « demander » devient « bloquer » et le brouillon l'indique. L'utilisateur lance alors la commande lui-même.

### Protections proposées par défaut [P]

| Crainte | Exemples | Niveau |
|---|---|---|
| Supprimer des fichiers | `rm`, `git clean`, `git reset --hard`, `find -delete`, suppression par l'outil d'édition | demander |
| Supprimer hors du projet ou sa racine | `rm -rf ~`, `rm -rf .` | bloquer |
| Pousser | `git push`, `gh pr merge` | demander |
| Réécrire l'historique distant | `git push --force` | bloquer |
| Supprimer la base | `DROP`, `TRUNCATE`, `dropdb`, `prisma migrate reset`, `docker compose down -v` | bloquer |
| Modifier la base | migrations, `DELETE` ou `UPDATE` en ligne de commande | demander |
| Lire les clés | `.env*` hors exemples, clés privées, identifiants cloud, `printenv` | bloquer |
| Déployer | `firebase deploy`, `vercel --prod`, `kubectl apply`, `terraform apply`, scripts `deploy` | demander |
| Modifier par un MCP | tout outil MCP non déclaré en lecture seule | demander |

Exception **[P]** : supprimer un dossier régénérable connu (`dist`, `build`, `node_modules`, `coverage`…) passe sans question s'il est dans le projet et ignoré par Git. Être ignoré par Git ne suffit pas : `.env` ou une base SQLite locale le sont aussi. Un `build` qui nettoie `dist` ne dérange donc personne.

Le scan active les familles utiles au projet. Suppression, push, secrets et MCP sont toujours proposés. L'utilisateur valide, change ou retire chaque ligne avant toute écriture.

### Outils MCP
Le nom d'un outil ne prouve pas qu'il est sans effet. Tout outil MCP demande donc confirmation, sauf ceux que l'utilisateur a déclarés en lecture seule. L'IA peut proposer cette liste, jamais la valider. Un outil qui exécute du SQL libre reste sur « demander ».

### Fonctionnement
- La politique proposée est dans `.agentkit/config.json`. `appliquer` écrit la politique active dans un fichier séparé, le seul lu par le contrôle : modifier la configuration n'a aucun effet avant l'accord.
- La politique active vaut pour toute l'équipe. Pas d'assouplissement local dans cette version **[P]**.
- La politique active et le script de contrôle sont versionnés dans `.agentkit/`, pour protéger aussi les collègues qui n'ont pas installé le kit.
- Chaque adaptateur traduit l'entrée et la réponse du hook : `.claude/settings.json`, `.github/hooks/*.json`, `.codex/hooks.json`. Les hooks et réglages existants sont conservés.
- Pour Claude Code, des règles `deny` natives doublent le blocage des secrets.
- Le contrôle découpe les commandes composées, traverse `sudo`, `env` et `bash -c`, et lit le contenu des scripts `package.json` appelés : `npm run deploy` est jugé sur ce qu'il lance.
- Commande impossible à analyser et contenant un terme sensible : demander.
- Erreur interne du contrôle : refuser, avec un message clair.
- Plusieurs règles applicables : la plus stricte gagne.
- Modifier la politique active, le script de contrôle ou les fichiers de hooks demande confirmation. `appliquer` aussi, une fois les garde-fous en place : l'accord devient alors réel, et non plus seulement demandé par `SKILL.md`.

### Quand le contrôle ne peut pas agir [P]
- **Node absent ou délai dépassé** : la protection par hook n'est pas garantie, et le README le dit. Dans Claude Code, des règles natives `deny` et `ask` couvrent aussi les commandes principales. Pas de lanceur supplémentaire dans cette version.
- **IA incapable de demander** : l'action est bloquée. L'utilisateur lance la commande, ou `appliquer`, dans son terminal. Un outil MCP d'écriture reste inutilisable dans cette IA. Le brouillon l'annonce, et l'utilisateur peut changer le niveau pour cette IA seulement, après avertissement.
- **Surfaces Copilot** : CLI et VS Code sont visés, VS Code étant annoncé comme préversion. L'agent cloud lit les mêmes hooks et refusera ce qui demande un accord : comportement documenté, non garanti.

### Preuve
`verifier` envoie au script des actions fictives, sans les exécuter, et contrôle chaque décision. Il vérifie aussi que les hooks sont bien déclarés. Il ne peut pas prouver que l'IA les a chargés : le kit indique donc quoi approuver (dossier de confiance, `/hooks` dans Codex) et propose un essai réel sans danger dans chaque IA.

## 3. Agents sur mesure

1. L'utilisateur décrit la tâche. L'IA demande seulement ce que le code ne dit pas.
2. L'IA lit le code lié à la tâche et relève les conventions, avec les fichiers qui les montrent.
3. Elle rédige l'agent : rôle, étapes, limites, format de sortie. Accès le plus faible par défaut.
4. La définition contient `sources` (fichiers) et `commandes`. Le script refuse le brouillon si une source n'existe pas, ou si une commande n'est pas validée dans la configuration.
5. Essai avant livraison sur un cas réel : l'IA suit les instructions de l'agent en lecture seule, ou dans un worktree Git temporaire si l'agent modifie des fichiers. L'utilisateur est prévenu que l'essai consomme des tokens et peut le refuser.
6. Le résultat de l'essai est montré avec le brouillon. L'agent enregistre `essai` : `reussi`, `echoue` ou `non_fait`, avec l'empreinte de la définition essayée. Modifier l'agent ensuite remet l'essai à `non_fait`. `echoue` bloque `appliquer` ; `non_fait` donne une alerte. C'est une déclaration de l'IA, présentée comme telle.
7. Après accord, `appliquer` écrit l'agent pour chaque IA.

Chaque agent hérite des garde-fous du projet. Son accès peut le restreindre, jamais lever une protection. `verifier` signale un agent dont une source ou une commande a disparu.

Les agents version 1, sans `sources`, continuent de fonctionner avec une alerte.

## Tests et critères de réussite

- Chaque ligne du tableau de protections a des cas refusés et des cas voisins autorisés (`git status`, lecture de `.env.example`).
- Chaque adaptateur est testé avec des entrées de hook conformes à la documentation officielle.
- Les trois bugs du socle ont un test qui échoue avant correction.
- Migration version 1, conservation des hooks existants et relance sans changement sont testées.
- La CI passe sur Linux, macOS et Windows, Node 20 et 22.
- Avant le tag, essai réel dans chaque IA disponible. Le README indique ce qui a été essayé et ce qui ne l'a pas été.

## À vérifier au début du plan

Documentation consultée le 2026-12-21, rien d'essayé :
- Prise en charge de « demander » par les hooks de Codex et de chaque surface Copilot. Sur l'agent cloud Copilot, « demander » équivaut à refuser.
- Hooks Copilot en préversion dans VS Code, avec un délai dépassé qui laisse passer l'action : le contrôle doit être rapide.
- Comportement quand Node est absent, et quand Claude Code contourne les permissions.
- Double exécution si Copilot lit aussi `.claude/settings.json`.

## Laissé au constructeur

Découpage des modules, noms internes, format exact des règles, liste complète des motifs, textes des messages.
