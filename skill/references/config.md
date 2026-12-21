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
    "familles": {},
    "chemins": [{ "motif": ".env", "niveau": "bloquer" }],
    "commandes": [],
    "mcpLecture": [],
    "parOutil": {}
  }
}
```

- `statut` : `a_valider`, `valide` ou `refuse`. Seul `valide` est généré.
- `source` : fichier d'origine, ou `utilisateur` pour une commande ajoutée à la main.
- `origine` : `utilisateur`, un fichier, ou `supposition de l'IA`.
- `gardeFous.chemins` : `motif` relatif à la racine (`*` et `**` acceptés), `niveau` parmi `bloquer`, `demander`, `autoriser`. Les chemins `bloquer` deviennent des refus dans `.claude/settings.json` et des consignes pour Copilot et Codex. `init` en crée un par secret trouvé, à la première création seulement.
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
