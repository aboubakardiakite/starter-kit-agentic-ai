// Réglages passés à chaque appel de Git : un dépôt cloné peut porter de faux fichiers de dépôt (HEAD, config, objects, refs) qui désignent
// un programme à lancer (core.fsmonitor, diff.external, textconv). Ces réglages, donnés en ligne de commande, passent avant les siens.
export const REGLAGES_GIT = ['-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false'];
export const SANS_PROGRAMME_EXTERNE = ['--no-ext-diff', '--no-textconv'];
