# `.agentkit/config.json`

```json
{
  "version": 1,
  "langue": "fr",
  "description": "Une phrase sur le projet.",
  "outils": ["claude", "copilot", "codex"],
  "commandes": {
    "test": { "commande": "npm run test", "source": "package.json", "dossier": ".", "statut": "valide" }
  },
  "regles": [
    { "texte": "Ne jamais modifier une migration déjà appliquée.", "origine": "utilisateur", "statut": "valide" }
  ],
  "interdits": [".env"]
}
```

- `statut` : `a_valider`, `valide` ou `refuse`. Seul `valide` est généré.
- `source` : fichier d'origine, ou `utilisateur` pour une commande ajoutée à la main.
- `origine` : `utilisateur`, un fichier, ou `supposition de l'IA`.
- `interdits` : chemins relatifs à la racine. Pour Claude Code, ils deviennent aussi des refus dans `.claude/settings.json`. Pour Copilot et Codex, ce sont des consignes.

# `.agentkit/agents/<nom>.json`

```json
{
  "nom": "relecteur-migrations",
  "description": "Relit les migrations SQL avant une fusion.",
  "acces": "lecture",
  "instructions": "Rôle, étapes, limites et format de sortie."
}
```
