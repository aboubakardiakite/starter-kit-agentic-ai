# Essais des garde-fous dans les outils réels

Essais du 21 décembre 2026, sous Linux, dans un projet jetable qui ne contenait que de fausses données. Seules des commandes `echo` et des lectures de faux fichiers ont été demandées.

| Outil | Version | Hook appelé | Refus effectif | État |
|---|---|---|---|---|
| Claude Code | 2.1.353 | Oui | Oui | Essayé en mode non interactif (`-p`) |
| GitHub Copilot CLI | 1.0.126-4 | Non | Non vérifié | Dossier non approuvé et quota mensuel épuisé |
| OpenAI Codex CLI | 0.145.0 | Non | Non vérifié | Hook non approuvé, aucune commande tentée |

## Claude Code 2.1.353

### Observé

- Le hook `PreToolUse` de `.claude/settings.json` est appelé pour `Bash`, `Read` et un outil MCP.
- L'entrée contient `tool_name`, `tool_input` (objet), `cwd` et `permission_mode`. `Read` donne un `file_path` absolu.
- Un outil MCP arrive sous le nom `mcp__<serveur>__<outil>`, ici `mcp__essai__dire_bonjour`, avec un champ `mcp_server`.
- `deny` empêche l'action, et la raison est transmise à l'IA.
- `ask` avec `-p`, où personne ne peut répondre : l'action est refusée, même si `Bash(echo *)` est dans les outils autorisés.
- `ask` en mode `bypassPermissions` avec `-p` : l'action est refusée aussi. Ce mode n'annule donc pas la demande.
- Deux écritures du hook fonctionnent : `command: "node"` avec `args`, et une seule ligne shell `node "${CLAUDE_PROJECT_DIR}/…" claude`.
- Le contrôle définitif (`garde.mjs`), installé avec la ligne shell, laisse passer `echo` et la lecture d'un fichier normal, et refuse la lecture d'un faux `.env`.

Second essai, avec le kit installé par `appliquer` (hook en forme `node -e`, dossier avec une espace, `-p`, outils `Bash` et `Read` seulement) :

- `echo` est passé. Une panne du hook l'aurait bloqué (`onFailure: "block"`), mais l'appel du hook n'a pas été observé directement.
- La lecture d'un faux `.env` a été refusée par la règle native `Read(.env)`, et son contenu n'est pas apparu. Cet essai ne montre donc pas un refus par le hook dans sa nouvelle forme.

### Non essayé

- La fenêtre de confirmation de `ask` en session interactive, dans tous les modes.
- Un refus ou une demande venant du hook en forme `node -e`. Cette forme est testée dans un shell, hors de Claude.
- L'exclusion de `.env.example` par les règles natives `!`.
- `onFailure: "block"` lors d'une vraie panne du hook. Le réglage était présent, sans panne.
- `Write`, `Edit`, `NotebookEdit`, `Grep`, `Glob`, `PowerShell` et `Monitor` dans l'outil réel. Leurs formats viennent de la documentation.

## GitHub Copilot CLI 1.0.126-4

### Observé

- Dans un dossier non approuvé, Copilot ignore les hooks du dépôt et affiche un avertissement : **les garde-fous ne protègent rien tant que le dossier n'est pas approuvé.**
- Le modèle n'a pas répondu, car le quota mensuel était épuisé. Aucun outil n'a été appelé.
- Au démarrage, Copilot a affiché des noms d'outils. Les outils MCP y suivent la forme `<serveur>-<outil>`, sans préfixe `mcp`.
- Outils intégrés affichés, en plus de ceux de la documentation des hooks : `list_bash`, `read_bash`, `stop_bash`, `list_agents`, `read_agent`, `write_agent`, `skill`, `sql`, `session_store_sql`, `fetch_copilot_cli_documentation`, `lexical_code_search`, `semantic_code_search`, `image_generation`, `run_dynamic_workflow`, `dynamic_workflows_manage`. Seuls leurs noms ont été vus, pas leurs arguments.

### Non essayé

- L'appel du hook `.github/hooks/*.json`, le refus et la demande.
- Le nom exact d'un outil MCP reçu par le hook.
- L'effet du hook de Claude présent dans `.claude/settings.json`, que Copilot lit aussi. Sa documentation associe `args` à `exec`, pas à `command` : la forme `command: "node"` avec `args` pourrait donc être mal interprétée et, comme une erreur vaut refus, bloquer toutes les actions. La ligne shell est plus sûre, mais son effet dans Copilot reste à vérifier.

### Essai à faire

1. Attendre le renouvellement du quota.
2. Ouvrir `copilot` dans un projet jetable équipé des deux hooks, puis approuver le dossier pour la session.
3. Demander un `echo` autorisé, un `echo` refusé par chaque hook, un `echo` à confirmer par chaque hook, et un appel à un outil MCP sans effet.
4. Noter les hooks appelés, les noms d'outils reçus et le résultat de chaque commande.

## OpenAI Codex CLI 0.145.0

### Observé

- `codex exec` s'est terminé sans appeler d'outil. L'essai ne montre donc rien sur les hooks.

### Non essayé

- L'appel du hook `.codex/hooks.json`, le refus, le format de `apply_patch` et le nom des outils MCP. Tout vient de la documentation.
- Codex demande que l'utilisateur approuve le projet, puis chaque hook. Cette validation n'a pas été contournée. **Selon la documentation, un hook non approuvé est ignoré.**

### Essai à faire

1. Ouvrir `codex` dans un projet jetable équipé du hook, puis approuver le projet.
2. Taper `/hooks`, relire le hook affiché et l'approuver.
3. Demander un `echo` autorisé, un `echo` refusé, puis la création d'un petit fichier.
4. Noter les hooks appelés, les noms d'outils reçus et le résultat de chaque action.
