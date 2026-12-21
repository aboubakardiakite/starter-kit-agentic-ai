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
    "familles": { "suppression": "demander", "push": "demander", "secrets": "bloquer" },
    "chemins": [{ "motif": "db/migrations", "niveau": "demander" }],
    "commandes": [],
    "mcpLecture": [],
    "parOutil": {}
  }
}
```

- `statut` : `a_valider`, `valide` ou `refuse`. Seul `valide` est généré.
- `source` : fichier d'origine, ou `utilisateur` pour une commande ajoutée à la main.
- `origine` : `utilisateur`, un fichier, ou `supposition de l'IA`.
- `niveau`, partout : `bloquer`, `demander` ou `autoriser`. Un nom ou un niveau mal écrit arrête `brouillon`.
- `gardeFous.familles` : `suppression`, `suppression-hors-projet`, `push`, `push-force`, `base-modification`, `base-suppression`, `deploiement`, `secrets`, `mcp`, `protection`. Une famille absente est inactive. `init` les propose une seule fois, selon le scan.
- `gardeFous.chemins` : règles personnelles, `motif` relatif à la racine (`*` et `**` acceptés).
- `gardeFous.commandes` : règles personnelles sur le texte d'une commande, ex. `{ "motif": "npm publish *", "niveau": "bloquer" }`.
- `gardeFous.mcpLecture` : noms des outils MCP sans effet, que l'utilisateur a déclarés lui-même.
- `gardeFous.parOutil` : niveau différent pour une IA, ex. `{ "codex": { "mcp": "autoriser" } }`.
- Rien de tout cela n'agit avant `appliquer`, qui écrit `.agentkit/politique.json` et le contrôle dans `.agentkit/garde/`. Ne pas modifier ces fichiers à la main.
- `secretsIgnores` : secrets détectés mais volontairement non protégés, plus d'alerte.
- Une configuration version 1 (champ `interdits`) est migrée automatiquement.

# `.agentkit/agents/<nom>.json`

```json
{
  "nom": "relecteur-migrations",
  "description": "Relit les migrations SQL avant une fusion.",
  "acces": "lecture",
  "instructions": "Rôle, étapes, limites et format de sortie."
}
```
