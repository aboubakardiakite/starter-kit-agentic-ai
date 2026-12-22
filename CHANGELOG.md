# Changements

## 0.2.0

### Ajouté

- Garde-fous pour Claude Code, Copilot et Codex : un contrôle commun, lancé avant chaque action, qui bloque ou demande selon les niveaux que tu choisis.
- Prise en compte de Maven, Gradle, Liquibase et Flyway.
- `verifier` soumet des actions fictives au contrôle, sans les exécuter, et signale une protection qui ne répond pas.
- Agents sur mesure liés au projet : fichiers et commandes cités vérifiés, essai proposé avant la création.
- Identifiants personnels bloqués, comme `~/.npmrc`, `~/.netrc` ou `~/.kube/config`, ainsi que les commandes qui affichent une clé, comme `gh auth token`.
- `verifier` signale un fichier de mots de passe apparu après l'installation, et un dossier du kit ignoré par Git.
- Guide de l'IA pour les garde-fous et la création d'agents.
- Licence MIT, tests prévus sous macOS.

### Changé

- Le champ `interdits` de la configuration devient `gardeFous.chemins`. Une ancienne configuration est convertie sans perte.
- Un agent de la version 0.1.0 qui cite un fichier disparu donne une alerte. Un nouvel agent est refusé dans ce cas.
- L'installateur rafraîchit aussi une copie du kit déjà présente dans l'autre dossier de skills, et refuse une option inconnue.
- La recherche de fichiers de secrets couvre tout le projet, hors dossiers ignorés.

### Corrigé

- Un fichier de secrets apparu après la configuration est signalé.
- Une configuration abîmée ou écrite par une version plus récente donne une erreur lisible.
- Un repère du kit écrit dans une règle ne fait plus grossir `AGENTS.md`.
- Un dossier illisible n'arrête plus le scan : il est listé.
- Avec `--global`, le kit est aussi installé là où Copilot le cherche.
- `--outils` accepte des noms séparés par des espaces : PowerShell peut transformer ainsi une liste sans guillemets, et seule la première IA était installée.
- Une clé lue avec des options placées n'importe où (`kubectl get -n prod secret db -o yaml`), `~/.kube` copié en entier et `find ~/.aws -exec cat {} +` sont bloqués ; les commandes envoyées par `sshpass` ou `gcloud compute ssh`/`scp` sont jugées comme avec `ssh` et `scp`.
- Sous Windows : `verifier` n'annonce plus à tort un contrôle qui ne répond pas quand Node démarre lentement ; un script qui commence par `cd "$(dirname "$0")/.."` est jugé comme sous Linux ; une suppression envoyée vers un serveur Linux (`ssh serveur rm -rf /root`) est jugée avec les chemins de ce serveur.

### À savoir

- Essayé en vrai dans Claude Code sous Linux seulement. Copilot et Codex : testé par simulation. Voir [docs/essais.md](docs/essais.md).

## 0.1.0

- Première version : scan du projet, `AGENTS.md` et agents pour Claude Code, Copilot et Codex, après validation.
