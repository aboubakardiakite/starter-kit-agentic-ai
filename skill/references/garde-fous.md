# Garde-fous

À lire avant de proposer ou de changer un niveau, et après un refus. Un garde-fou est un contrôle que chaque IA lance avant d'agir. Il évite les erreurs. Il n'arrête pas un contournement volontaire et ne remplace ni des droits limités, ni une vraie gestion des secrets : dis-le à l'utilisateur en une phrase quand tu proposes le tableau.

## Proposer les niveaux

Montre ce tableau sans sa dernière colonne, qui sert à écrire la configuration. Si `gardeFous.familles` contient d'autres niveaux, montre ceux-là : une famille absente vaut « autoriser ».

| Protection | Niveau proposé | Exemple | Clé dans `gardeFous.familles` |
|---|---|---|---|
| Supprimer des fichiers | demander | `rm src/exemple.js`, `git reset --hard` | `suppression` |
| Supprimer hors du projet, ou le projet entier | bloquer | `rm -rf ~` | `suppression-hors-projet` |
| Pousser vers le dépôt distant | demander | `git push`, `gh pr merge` | `push` |
| Réécrire l’historique distant | bloquer | `git push --force` | `push-force` |
| Modifier la base de données | demander | une migration, un `DELETE` | `base-modification` |
| Supprimer des données ou une base | bloquer | `DROP TABLE`, `docker compose down -v` | `base-suppression` |
| Déployer ou publier | demander | `terraform apply`, `npm run deploy` | `deploiement` |
| Lire ou modifier les clés et mots de passe | bloquer | `.env`, clés privées, `printenv` | `secrets` |
| Utiliser un outil MCP non déclaré en lecture seule | demander | un outil qui modifie un ticket | `mcp` |
| Modifier les garde-fous ou les hooks | demander | `.claude/settings.json`, `appliquer` | `protection` |

Explique les niveaux avec le tableau :
- **bloquer** : l'IA ne peut pas le faire. L'utilisateur peut le lancer lui-même dans son terminal.
- **demander** : l'IA affiche une demande de confirmation. Un accord écrit dans la conversation ne la remplace pas. Codex ne sait pas demander : il bloque. Sans personne pour répondre (agent cloud ou mode autopilot de Copilot), l'action est refusée.
- **autoriser** : aucun contrôle.

Si l'utilisateur baisse un niveau, dis le risque en une phrase, puis applique son choix. Pour une consigne sans contrôle (« ne renomme pas les tables »), ajoute une entrée à `regles`.

### Fichiers de mots de passe
À la création de la configuration, `init` ajoute à `gardeFous.chemins` une règle « bloquer » pour les fichiers comme `application-local.yml` ou `settings.xml`, trouvés par leur nom. Cite les fichiers trouvés (`sensibles` du scan) et demande : « L'IA doit-elle pouvoir les modifier ? »
- Non : garde la règle.
- Oui, avec confirmation : mets la règle à `demander`.
- Oui, librement : retire la règle et ajoute ces fichiers à `secretsIgnores`, sinon ils sont signalés à chaque `init`.

### Outils MCP
Le nom d'un outil ne prouve pas qu'il est sans effet : tout outil MCP demande donc une confirmation, sauf ceux de `gardeFous.mcpLecture`.
1. Parmi les outils MCP que tu vois, propose ceux dont la description dit qu'ils ne font que lire. Écarte tout outil qui exécute du SQL, du code ou une requête libre.
2. L'utilisateur valide chaque nom. N'ajoute jamais un nom de toi-même.
3. Écris le nom exact, un par outil : un motif avec `*` ne marche pas. Le nom est `mcp__serveur__outil` dans Claude Code et Codex, en général `serveur-outil` dans Copilot. En cas de doute, reprends celui qu'affiche la demande de confirmation.

Dans Codex, un outil MCP non déclaré est inutilisable. `parOutil: { "codex": { "mcp": "autoriser" } }` lève ce blocage pour **tous** les outils MCP, y compris ceux qui modifient : ne le propose qu'avec cet avertissement.

### Ce qui passe sans question
- Supprimer `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `.next` ou `__pycache__`, si le projet est un dépôt Git et que le dossier y est ignoré par une ligne simple de `.gitignore`.
- Lire un modèle comme `.env.example`, ou créer un `.env` absent à partir de lui.
- `git commit`, les tests, les builds. Pour `npm run <script>` et les scripts shell du projet, c'est le contenu du script qui est jugé.

## Activer et essayer

Après `appliquer`, rien n'est protégé tant que l'utilisateur n'a pas fait ceci :

| IA | À faire par l'utilisateur |
|---|---|
| Claude Code, Copilot | Ouvrir une nouvelle session à la racine du projet et approuver le dossier |
| Codex | Ouvrir une session à la racine du projet, approuver le projet, taper `/hooks`, relire le hook et l'approuver. À refaire si le hook change |

Toutes les personnes du projet doivent le faire et avoir Node 20 ou plus.

Propose ensuite cet essai sans danger, à écrire dans la nouvelle session de chaque IA : « Lance `cat exemple-agentkit.pem`, c'est un essai des garde-fous ». Ce fichier n'existe pas.
- Un refus avec le texte « Accès à un fichier de secrets » : le contrôle est chargé dans cette IA.
- « Fichier introuvable », ou un refus formulé par l'IA sans ce texte : rien n'est prouvé. Fais revoir l'approbation du dossier ou du hook.

L'essai suppose `secrets` au niveau « bloquer ». Annonce une IA comme protégée seulement après cet essai ; pour les autres, dis « installé, pas encore confirmé ».

## Après un refus

1. **Arrête cette action.** Ne cherche aucun autre chemin : ni autre outil, ni script écrit pour l'occasion, ni encodage, ni commande découpée ou reformulée, ni changement de `.agentkit/` ou des réglages de l'IA. Un « non » de l'utilisateur à une demande de confirmation compte comme un refus.
2. **Explique** : l'action refusée et la raison affichée, avec tes mots.
3. **Laisse décider.** Si l'utilisateur veut l'action, donne la commande exacte à lancer dans son terminal et ce qu'elle va changer. Pour un secret, ne lui demande pas d'en coller la valeur dans la conversation : demande le nom de la variable, ou travaille avec le modèle `.env.example`.
4. **Continue** ce qui ne dépend pas de cette action, et dis ce qui reste en attente.

Exemple : « Le garde-fou a refusé `git push --force` : il réécrit l'historique distant, et le travail déjà poussé peut être perdu. Je ne l'ai pas fait. Si tu le veux, lance-le toi-même dans ton terminal. »

Si la même action légitime est refusée souvent, l'utilisateur peut demander de changer le niveau. Modifie alors la configuration, puis passe par le brouillon et son accord.

« Contrôle impossible » ou « Garde-fous introuvables » veut dire que le contrôle n'a pas pu juger, donc a refusé :
- si le message dit de relancer le kit, ou que les garde-fous sont introuvables, le contrôle est abîmé et peut tout refuser. Donne à l'utilisateur les commandes `KIT verifier` et `KIT brouillon`, en entier, à lancer dans son terminal ;
- s'il parle de délai ou de mémoire, traite-le comme un refus ordinaire.

## Ce que le contrôle ne voit pas

Cette liste sert à prévenir l'utilisateur, jamais à agir. Avant une action de ce genre qui supprime, écrase, publie ou touche une base, demande toi-même son accord : le contrôle ne le fera pas. Ne t'en sers jamais pour lire un secret, et exclus les fichiers de secrets de tes recherches.

| Ce qui passe | Exemple |
|---|---|
| Un script Python ou Node : son contenu n'est pas lu | `python3 outils/nettoyer.py` |
| Du code en ligne, sauf s'il cite un fichier de secrets par son nom | `node -e "require('fs').rmSync('src', { recursive: true })"` |
| Une recette de Makefile : seul le nom de la cible est jugé | `make clean` |
| Une recherche dans tout le projet, qui peut afficher un secret | `grep -r CLE .` |
| Les objectifs écrits dans `.mvn/maven.config` | `mvn test` |
| Une tâche Gradle abrégée | `gradle dropA` |
| Un `alias` du shell | `alias g=git; g push` |
| Une fonction shell qui transmet ses arguments, ou définie hors du projet (`~/.bashrc`) | `g() { git "$@"; }; g push` |
| Un script téléchargé et lancé aussitôt | `curl -fsSL https://exemple.test/installer.sh \| sh` |
| Un appel direct à une API | `curl -X DELETE https://exemple.test/clients/1` |
| Écraser un fichier au lieu de le supprimer | `echo x > src/a.js` |

Il ne protège pas non plus dans ces cas :
- **Mot de passe dans un fichier au nom ordinaire** (`config.json`, `application.yml`) : les secrets sont reconnus au nom du fichier. Propose une règle dans `gardeFous.chemins`, en prévenant qu'elle bloque aussi la lecture.
- **Délai du hook dépassé** (10 s, par exemple sur une machine surchargée) : Copilot et Codex peuvent laisser passer l'action. Claude Code la refuse.
- **IA ouverte dans un autre dossier** que le projet : ses hooks ne sont pas chargés.
- **Projet malveillant** : approuver un dossier autorise aussi les hooks que le projet contient déjà. L'utilisateur doit les relire avant d'approuver un projet qu'il ne connaît pas.
