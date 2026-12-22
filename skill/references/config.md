À lire avant de modifier un fichier de `.agentkit/`. Les niveaux et leur sens : `references/garde-fous.md`. La méthode pour un agent : `references/agents.md`.

# `.agentkit/config.json`

```json
{
  "version": 2,
  "langue": "fr",
  "description": "Une phrase sur le projet.",
  "outils": ["claude", "copilot", "codex"],
  "commandes": {
    "test": { "commande": "npm run test", "source": "package.json", "dossier": ".", "statut": "valide" }
  },
  "regles": [
    { "texte": "Ne jamais modifier une migration déjà appliquée.", "origine": "utilisateur", "statut": "valide" }
  ],
  "secretsIgnores": [],
  "gardeFous": {
    "familles": { "suppression": "demander", "push": "demander", "secrets": "bloquer", "protection": "demander" },
    "chemins": [{ "motif": "config/production", "niveau": "bloquer" }],
    "commandes": [],
    "mcpLecture": [],
    "parOutil": {}
  }
}
```

- `statut` : `a_valider`, `valide` ou `refuse`. Seul `valide` est généré. `a_valider` est rappelé à chaque `brouillon`, `refuse` ne l'est plus.
- `source` : fichier d'origine, ou `utilisateur` pour toute commande que le scan n'a pas trouvée : sinon `verifier` la signale comme introuvable.
- `dossier` : dossier où lancer la commande, relatif à la racine.
- `origine` : `utilisateur`, un fichier, ou `supposition de l'IA`.
- `niveau`, partout : `bloquer`, `demander` ou `autoriser`. Une clé de `gardeFous`, une famille, une IA ou un niveau mal écrit arrête `init` et `brouillon`. Plusieurs règles pour une même action : la plus stricte gagne.
- `gardeFous.familles` : les dix clés du tableau de `references/garde-fous.md`. `init` les propose toutes, une seule fois, quel que soit le projet. Une famille absente est inactive : garde les dix, même à `autoriser`.
- `gardeFous.chemins` : règles sur des fichiers ou dossiers. `motif` part de la racine du projet, avec des `/` ; `*` vaut dans un dossier, `**` en traverse plusieurs, et un dossier couvre son contenu. **La règle vaut pour la lecture comme pour la modification.** Pour laisser lire mais demander de ne pas modifier, écris une phrase dans `regles`, sans contrôle.
- À la création de la configuration, `init` ajoute à `gardeFous.chemins`, au niveau `bloquer`, les fichiers Java qui contiennent souvent des mots de passe et qu'il a trouvés par leur nom : `application-local.*`, `application-local-*`, `application-dev.*`, `application-dev-*`, `settings.xml`, `liquibase.properties`, `flyway.conf`, `flyway.toml`. Ensuite, il les signale sans rien ajouter.
- `gardeFous.commandes` : règles sur le texte d'une commande, ex. `{ "motif": "npm publish *", "niveau": "bloquer" }`. `*` vaut n'importe quel texte. Commence par le programme, qui vaut avec ou sans son chemin : `gradlew x` couvre aussi `./gradlew x`, mais `./gradlew x` ne couvre que cette écriture. Une règle par programme : un motif avec `sudo`, `env`, `A=1`, des guillemets, `;`, `|` ou `&&` est refusé, avec la forme à écrire.
- `gardeFous.mcpLecture` : noms exacts, sans `*`, des outils MCP que l'utilisateur a déclarés sans effet.
- `gardeFous.parOutil` : niveau différent d'une famille pour une seule IA (`claude`, `copilot` ou `codex`), ex. `{ "copilot": { "push": "bloquer" } }`.
- `secretsIgnores` : chemins de secrets à laisser lisibles, qui ne sont plus signalés. Seul moyen de lever `secrets` pour un fichier. Ne lève pas une règle de `gardeFous.chemins` : retire-la aussi.
- Rien de tout cela n'agit avant `appliquer`, qui écrit `.agentkit/politique.json` et le contrôle dans `.agentkit/garde/`. Ne modifie pas ces fichiers à la main.
- Une configuration version 1 (champ `interdits`) est migrée automatiquement.

# `.agentkit/agents/<nom>.json`

```json
{
  "nom": "relecteur-migrations",
  "description": "Relit les migrations SQL avant une fusion.",
  "acces": "lecture",
  "instructions": "Rôle, étapes, réussite, limites et format de sortie.",
  "sources": ["db/migrations", "docs/schema.md"],
  "commandes": [],
  "essai": { "etat": "non_fait" }
}
```

- `sources` : fichiers ou dossiers ordinaires du projet, relatifs, sans motif ni secret. Vide ou absent : une alerte. Sans cette clé (agent de la version 0.1.0), un chemin cité et disparu est aussi une alerte, pas un refus.
- `commandes` : noms de commandes de la configuration, au statut `valide`. Un accès `complet` est nécessaire pour les lancer : avec un autre accès, laisse la liste vide.
- `essai` : écrit par `essai <nom> --etat reussi|echoue --resume "…"`, avec l'empreinte de ce que l'agent reçoit (définition et texte des commandes citées). Ne l'écris pas à la main. Déclaration de l'IA, pas preuve ; `echoue` bloque `appliquer`.
- `instructions` : un chemin avec un `/`, entre accents graves, doit exister dans le projet ; un chemin à créer s'écrit sans accents graves.
- Aucune autre clé n'est admise.
