# Créer un agent sur mesure

À lire avant de créer ou de modifier un agent. Un bon agent fait une seule tâche, s'appuie sur des fichiers réels du projet et rend toujours le même format. S'il pouvait servir tel quel dans un autre projet, il est trop vague : retourne à l'étape 2.

## 1. Cerner la tâche
Il te faut la tâche, le moment où l'utiliser et le résultat attendu. Cherche d'abord les réponses dans le code. Demande seulement ce qu'il ne dit pas, en 3 questions au plus, chacune avec ta supposition.

## 2. Lire le projet
Lis le code lié à la tâche : au moins deux exemples récents du travail à faire, la documentation qui en parle, et les tests s'il y en a. Pour chaque convention, note le fichier qui la montre. Une convention vue dans un seul fichier est une supposition : fais-la confirmer. N'ouvre aucun secret.

## 3. Rédiger
`KIT nouvel-agent <nom> --description "Ce qu'il fait. Quand l'utiliser." --acces lecture`, puis complète `.agentkit/agents/<nom>.json`.

Choisis l'accès le plus faible qui suffit, et dis pourquoi si ce n'est pas `lecture` :

| Accès | L'agent peut | Exemple |
|---|---|---|
| `lecture` | lire et chercher. Ni commande, ni Git, ni écriture : il rend son résultat dans sa réponse | relire, expliquer, chercher une cause |
| `edition` | aussi créer et modifier des fichiers | écrire des tests, de la documentation |
| `complet` | aussi lancer des commandes | corriger jusqu'à ce que les tests passent |

Dans Codex, cet accès est une consigne, pas un blocage : dis-le si Codex est choisi. Dans Claude Code et Copilot, aucun de ces accès ne donne d'outil MCP ni d'accès au web : si la tâche en dépend, dis-le avant de créer l'agent. Les garde-fous du projet valent aussi pour l'agent, et aucun accès ne les lève.

`instructions` contient, dans cet ordre :
- **Rôle** : une phrase.
- **Étapes** : ce qu'il lit et vérifie, avec le fichier qui montre chaque convention.
- **Réussite** : un critère que l'on peut vérifier, tourné vers le but réel. « Les tests passent » ne suffit pas.
- **Limites** : ce qu'il ne fait pas, et quoi faire si une information manque. Il ne voit pas ta conversation : écris tout ce dont il a besoin.
- **Format de sortie** : un modèle court.

Pour un accès `edition` ou `complet`, écris aussi :
- dans les Limites, les dossiers qu'il peut modifier et ceux qu'il laisse. C'est une consigne, pas un blocage, sauf si une règle de `gardeFous.chemins` la double (elle bloque aussi la lecture) ;
- dans les Étapes : annoncer son plan avant de modifier ; après deux échecs de la même vérification, s'arrêter et rendre ce qui échoue, ce qu'il a tenté et la suite proposée.

## 4. Relier au projet
- `sources` : les fichiers ou dossiers que l'agent doit lire, parmi ceux que tu as lus. Ni motif (`*`), ni secret.
- `commandes` : les noms, pas le texte, de commandes au statut `valide` dans `.agentkit/config.json`, et seulement avec l'accès `complet`. S'il en manque une, demande à l'utilisateur de la valider.
- Un chemin entre accents graves dans `instructions` doit exister. Écris sans accents graves un chemin à créer.

`KIT brouillon` refuse l'agent si une source, un chemin ou une commande n'existe pas. Corrige alors le texte à partir du projet ; ne retire pas les accents graves pour faire passer un chemin faux.

## 5. Essayer
Choisis un cas réel dont tu peux juger la réponse : un travail déjà terminé, ou un fichier dont tu connais un défaut.
- Le cas ne doit être cité nulle part dans l'agent : ni son fichier, ni son défaut. Sinon l'agent récite sa consigne, et l'essai ne montre rien.
- Il contient si possible un défaut connu. Sinon, dis à l'utilisateur que l'essai ne montrera pas si l'agent trouve un vrai défaut.

Annonce avant de commencer, puis attends la réponse :

> « Je propose d'essayer l'agent sur <cas>. Il lira environ <n> fichiers, soit au moins <t> tokens. Tu peux refuser : l'agent sera créé quand même, marqué « essai non fait ». »

Compte environ un token pour 4 caractères lus. C'est un minimum : la réponse et les relectures du contexte s'ajoutent.

**Refusé** : ne lance pas `KIT essai`, ne modifie pas le champ `essai`, passe à l'étape 7.

**Accepté** : suis les `instructions` à la lettre, avec l'accès de l'agent et sans t'aider de la conversation.
- Accès `lecture` : ne modifie rien.
- Accès `edition` ou `complet` : travaille dans un worktree Git temporaire, hors du projet.
  1. `git worktree add --detach <dossier temporaire du système>/essai-<nom>`. Il contient le dernier commit seulement : ni les changements en cours, ni les fichiers ignorés, ni les dépendances installées.
  2. Fais tout le travail avec des chemins de ce dossier. Un worktree isole les fichiers, pas la base ni les services : aucune migration, aucun envoi, aucun déploiement pendant un essai.
  3. Un fichier interdit dans le projet le reste ici, même si le contrôle le laisse passer : les règles de `gardeFous.chemins` ne valent que dans le projet. `rm` y demande une confirmation (Codex bloque) ; `git checkout -- .`, `git restore` et `git reset --hard` y sont bloqués dans toutes les IA. Pour repartir de zéro, retire le worktree et refais-en un.
  4. Garde le résultat de `git -C <worktree> status --short` et de `git -C <worktree> diff` pour le montrer.
  5. `git worktree remove --force <worktree>` demande une confirmation si les garde-fous sont actifs : préviens que c'est normal. Dans Codex, donne la commande à l'utilisateur.
- Projet sans dépôt Git : n'essaie pas un agent qui modifie des fichiers, laisse l'essai `non_fait` et dis pourquoi.

## 6. Juger l'essai
Relis chaque affirmation du résultat dans les fichiers. L'essai est réussi si le critère de Réussite est atteint, sans rien d'inventé, et si l'agent a respecté ses étapes, ses limites et son format.

`KIT essai <nom> --etat reussi --resume "une ligne sur ce que l'essai a montré"`, ou `--etat echoue` avec ce qui a manqué. Un échec bloque `appliquer`. Cherche d'abord la cause : consigne mal comprise, mauvais outil ou commande, information absente ou périmée. Corrige cette cause seulement. Toute modification annule l'essai, donc propose d'en refaire un, avec son coût. S'il est refusé, dis que le dernier essai avait échoué et que la correction n'est pas essayée. Présente toujours l'état comme ta déclaration, pas comme une preuve.

## 7. Montrer et appliquer
`KIT brouillon`, puis montre tout son contenu, car le code l'applique en entier :
- l'agent : rôle, accès et sa raison, `instructions` recopiées en entier dans un bloc, sans les résumer, sources, résultat de l'essai ou « essai non fait » ;
- chaque autre fichier modifié. Si des garde-fous changent, montre leur résumé et chaque ligne ATTENTION.

Demande : « Est-ce que je crée cet agent ? ». S'il y a d'autres changements, nomme-les dans la question : « … et est-ce que je passe aussi `push` à autoriser ? ». Si l'utilisateur en refuse un, retire-le de la configuration et refais le brouillon.

Après un oui, `KIT appliquer --code <code>` puis `KIT verifier`. Termine par une phrase prête à copier : « Utilise l'agent <nom> pour <cas> ». Claude Code surveille `.claude/agents/` pendant la session ; ce n'est pas vérifié pour Copilot et Codex. Si l'agent n'apparaît pas, fais rouvrir l'IA.

## Exemple complet
Dans ce projet, l'IA a lu les dernières migrations et la documentation du schéma. Pour chaque convention vue plusieurs fois, elle cite le fichier qui la montre le mieux. L'accès `lecture` suffit, car l'agent rend un avis.

```json
{
  "nom": "relecteur-migrations",
  "description": "Relit une migration SQL avant sa fusion. À utiliser quand un fichier est ajouté dans db/migrations.",
  "acces": "lecture",
  "instructions": "Rôle : tu relis une migration SQL de ce projet avant sa fusion et tu dis si elle peut passer sans risque.\n\nÉtapes :\n1. Lis la migration demandée. Si aucune n'est nommée, réponds seulement qu'il te faut son nom : tu ne peux pas lancer Git.\n2. Lis `docs/schema.md` et les migrations précédentes qui touchent la même table.\n3. Vérifie chaque point :\n   - Numéro : unique dans `db/migrations` et plus grand que tous les autres.\n   - Colonne ajoutée à une table existante : elle accepte NULL ou a une valeur par défaut, comme dans `db/migrations/V7__statut_facture.sql`.\n   - Index sur une table existante : créé avec CONCURRENTLY, seul dans son fichier, comme dans `db/migrations/V8__index_facture_client.sql`.\n   - Colonne ou table supprimée ou renommée : cherche son ancien nom dans le code et cite chaque fichier qui l'utilise encore.\n   - Documentation : `docs/schema.md` décrit le nouvel état.\n4. Relis la ligne en cause avant d'écrire chaque remarque.\n\nRéussite : la migration peut passer sur une base déjà remplie sans perdre de données ni casser le code actuel, ou tu as nommé la ligne qui l'empêche. Chaque point de l'étape 3 a une réponse.\n\nLimites :\n- Ne modifie aucun fichier.\n- Ne propose pas de changer une migration déjà fusionnée : propose une nouvelle migration.\n- Si un point ne peut pas être vérifié en lisant les fichiers (taille d'une table, durée d'un verrou), écris « à vérifier » et dis comment.\n\nFormat de sortie :\nVerdict : à fusionner, à corriger ou à vérifier.\nPuis une ligne par remarque : fichier:ligne, problème, conséquence, correction proposée.\nSans remarque, écris la liste des points vérifiés.",
  "sources": ["db/migrations", "docs/schema.md"],
  "commandes": [],
  "essai": { "etat": "non_fait" }
}
```

Cas d'essai possible : une ancienne migration qu'une autre a dû corriger, et que l'agent ne cite pas. L'agent doit trouver ce défaut.
