# Changements

## 0.2.0

### Ajouté

- Garde-fous pour Claude Code, Copilot et Codex : un contrôle commun, lancé avant chaque action, qui bloque ou demande selon les niveaux que tu choisis.
- Prise en compte de Maven, Gradle, Liquibase et Flyway.
- `verifier` soumet des actions fictives au contrôle, sans les exécuter, et signale une protection qui ne répond pas.
- Agents sur mesure liés au projet : fichiers et commandes cités vérifiés, essai proposé avant la création.
- Guide de l'IA pour les garde-fous et la création d'agents.
- Licence MIT, tests prévus sous macOS.

### Changé

- Le champ `interdits` de la configuration devient `gardeFous.chemins`. Une ancienne configuration est convertie sans perte.
- La recherche de fichiers de secrets couvre tout le projet, hors dossiers ignorés.

### Corrigé

- Un fichier de secrets apparu après la configuration est signalé.
- Un dossier illisible n'arrête plus le scan : il est listé.

### À savoir

- Essayé en vrai dans Claude Code sous Linux seulement. Copilot et Codex : testé par simulation. Voir [docs/essais.md](docs/essais.md).

## 0.1.0

- Première version : scan du projet, `AGENTS.md` et agents pour Claude Code, Copilot et Codex, après validation.
