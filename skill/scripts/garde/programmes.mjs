// Ce que fait un programme d'après ses arguments : pousser, toucher à une base, déployer. Aucun accès disque.

// Index du premier argument qui n'est pas une option. prendValeur(option) : l'option consomme le mot suivant.
export function finOptions(args, prendValeur) {
  let i = 0;
  for (; i < args.length; i += 1) {
    if (args[i] === '--') return i + 1;
    if (!/^-./.test(args[i])) return i;
    if (prendValeur(args[i])) i += 1;
  }
  return Math.min(i, args.length);
}
export const parmi = (liste) => { const s = new Set(liste.split(' ')); return (x) => s.has(x); };
const court = (lettre) => { const re = new RegExp(`^-[a-zA-Z0-9]*${lettre}`); return (a) => re.test(a); };

const GIT_VALEUR = parmi('-C -c --git-dir --work-tree --namespace --config-env --exec-path');
const DOCKER_VALEUR = parmi('-H --host -c --context -l --log-level --config');
const COMPOSE_VALEUR = parmi('-f --file -p --project-name --profile --env-file --project-directory --ansi --parallel --progress');

// git : dossiers donnés par -C, sous-commande et ses arguments.
export function lireGit(args) {
  const i = finOptions(args, GIT_VALEUR); const globales = args.slice(0, i);
  return { dossiers: globales.filter((_, k) => globales[k - 1] === '-C'), sous: args[i] ?? '', reste: args.slice(i + 1) };
}

// docker, podman et leurs variantes compose. null si ce n'est pas docker.
export function lireDocker(nom, args) {
  let suite = args; let compose = /^(docker|podman)-compose$/.test(nom);
  if (!compose) {
    if (nom !== 'docker' && nom !== 'podman') return null;
    suite = args.slice(finOptions(args, DOCKER_VALEUR));
    if (suite[0] === 'container') suite = suite.slice(1);
    if (suite[0] === 'compose') { compose = true; suite = suite.slice(1); }
  }
  if (compose) suite = suite.slice(finOptions(suite, COMPOSE_VALEUR));
  return { compose, sous: suite[0] ?? '', reste: suite.slice(1) };
}

// --- SQL ---

const CLIENTS = parmi('psql mysql mariadb sqlite3 sqlcmd mongosh');
const SQL_DETRUIT = /\b(drop|truncate)\s+[\w"[`]|\bdropDatabase\b|\.drop(Collection|Index|Indexes)?\s*\(/i;
const SQL_MODIFIE = new RegExp([
  /(^|[;(])\s*(delete|update|insert|alter|create|merge|replace|grant|revoke|call|do|exec|execute|copy|rename|vacuum|reindex|load|refresh)\s/,
  /\b(delete\s+from|insert\s+into|update\s+\S+\s+set|merge\s+into|replace\s+into)\s/,
  /\.(deleteOne|deleteMany|updateOne|updateMany|replaceOne|insert|insertOne|insertMany|remove|bulkWrite|findOneAnd\w+|findAndModify|createIndex|renameCollection)\s*\(/,
  /^\s*(\\i|\\ir|\\copy|\\!|\\\.|\.read|\.import|\.restore|source|system)\s/, // fichiers et commandes lancés par le client
  /((?<![\s\S])|;)\s*(\$[A-Za-z_{(]|`)/, // requête venue d'une variable
].map((r) => r.source).join('|'), 'im');
const OPTION_SQL = parmi('-c -e --command --execute --eval -Q -q -cmd');
const OPTION_FICHIER = /^(-f|--file|-i|--input-file|-init)(=|$)|^-f./;
// Commentaires et blancs superflus retirés. « -- » n'est un commentaire sûr qu'en début de ligne ; /*! … */ est exécuté par MySQL.
const sansCommentaire = (t) => t.replace(/\/\*!?\d*|\*\//g, ' ').replace(/[^\S\n]+/g, ' ').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('-- ')).join('\n');

function classerSql(nom, args, appel, entreeFichier) {
  // Une variable en position de base ou d'hôte (psql "$URL") n'est pas une requête.
  const requetes = args.filter((a, i) => !/^\$/.test(a) || OPTION_SQL(args[i - 1]) || (nom === 'sqlite3' && i > 0 && !args[i - 1].startsWith('-')))
    .map((a) => a.replace(/^(--[\w-]+=|-[a-zA-Z](?=.))/, ''));
  const textes = [...requetes, appel.entree].map(sansCommentaire);
  if (textes.some((t) => SQL_DETRUIT.test(t))) return ['base-suppression', `requête ${nom} qui supprime des données ou des tables`];
  if (textes.some((t) => SQL_MODIFIE.test(t))) return ['base-modification', `requête ${nom} qui peut modifier la base`];
  const fichier = args.some((a) => /\.sql$/i.test(a)) || (entreeFichier && appel.redirections.some((r) => /\.sql$/i.test(r)))
    || (nom === 'mongosh' ? args.some((a) => /\.m?js$/i.test(a)) : args.some((a) => OPTION_FICHIER.test(a)));
  if (fichier || appel.entreeInconnue) return ['base-modification', `requêtes ${nom} au contenu inconnu`];
  return null;
}

// --- Outils reconnus à leur signature : programme et arguments sans les options ---

const BASE_DETRUITE = [
  /^dropdb\b/, /^mysqladmin .*\bdrop\b/, /^prisma (.* )?migrate reset\b/, /^typeorm (.* )?schema:drop\b/, /^sequelize (.* )?db:drop\b/, /^(\S+ )?(rails|rake) (.* )?db:(drop|reset|purge|migrate:reset|schema:load|structure:load)\b/,
  /^(\S+ )?(\S*\/)?artisan (migrate:(fresh|reset|refresh)|db:wipe)\b/, /\bmanage\.py (flush|reset_db)\b/, /^flyway (.* )?clean\b/, /^liquibase (.* )?drop-?all\b/i, /^supabase (.* )?db reset\b/, /^(dbmate|migrate) (.* )?drop\b/,
  /\bdoctrine:(database|schema):drop\b/, /^firebase (.* )?(firestore:delete|database:remove)\b/, /^redis-cli (.* )?flush(all|db)\b/i, /^aws (.* )?delete-(table|db-\S+)/, /^gcloud (.* )?sql (databases|instances) delete\b/,
];
const BASE_MODIFIEE = [
  /^prisma (.* )?(migrate (deploy|dev|resolve)|db (push|execute|seed))\b/, /^typeorm (.* )?(migration:(run|revert)|schema:sync)\b/, /^sequelize (.* )?db:(migrate(?!:status)|seed)/, /^knex (.* )?(migrate:(latest|up|down|rollback|unlock)|seed:run)\b/,
  /^drizzle-kit (push|migrate|drop)\b/, /^(\S+ )?(rails|rake) (.* )?db:(migrate(?!:status)|rollback|seed|setup|prepare)/, /^(\S+ )?(\S*\/)?artisan (migrate(?!:(status|install))|db:seed)/, /\bmanage\.py (migrate|loaddata)\b/, /\balembic (.* )?(upgrade|downgrade|stamp)\b/,
  /^flyway (.* )?(migrate|undo|repair|baseline)\b/, /^liquibase (.* )?(update|rollback)/, /^supabase (.* )?(db push|migration (up|repair))\b/, /^(dbmate|goose|migrate) (.* )?(up|down|migrate|rollback|redo|reset|goto|force)\b/, /\bdoctrine:(migrations:(migrate|execute)|schema:update)\b/,
  /^(createdb|pg_restore|mongorestore|mysqlimport)\b/,
];
const DEPLOIE = [
  /^(firebase|netlify|fly|flyctl|cdk|sam|serverless|sls|wrangler|eb|convex|railway|gcloud|az|supabase|cap|kamal|make|gmake|just|task|rake|gradle|gradlew|mvn|mvnw|ant|turbo|nx|lerna|fastlane|eas|ng|docker stack) ([^ ]+ )*?([^ :_-]+[:_-])?deploy([:_-][^ ]*)?( |$)/,
  /^(railway up|wrangler publish|amplify (push|publish)|pulumi (up|update|destroy)|(cdk|sam|serverless|sls) (destroy|remove|delete)|eas (submit|update)|surge|gh-pages|heroku container:release|aws s3 (sync|rm|mv|cp))\b/,
  /^aws (.* )?(cloudformation (deploy|delete-stack)|deploy create-deployment|ecs update-service|lambda update-function-code)\b/,
  /^(terraform|tofu|terragrunt) (run-all )?(apply|destroy|import|taint|untaint|state (rm|mv|push))\b/, /^helm (install|upgrade|uninstall|delete|rollback)\b/,
  /^(npm|pnpm|yarn|bun|cargo|yarn npm) publish\b/, /^(twine upload|gem push|docker (image )?push|docker compose push)\b/,
];
const KUBECTL = parmi('apply create delete replace patch scale autoscale edit set drain cordon uncordon taint annotate label expose run');
const VERCEL_LECTURE = parmi('dev build env ls list link logs login logout whoami inspect pull project projects teams switch help domains dns certs git init');
const KUBECTL_VALEUR = parmi('-n --namespace --context --kubeconfig --cluster --user -s --server');
const FICHIER_DEPLOIEMENT = /(^|[-_.])deploy([-_.]|$)/i;
const ESSAI = /^--dry-?run(=(client|server|true))?$/;
export const INTERPRETES = /^(node|nodejs|deno|bun|tsx|ts-node|python[\d.]*|py|ruby|perl|php|bash|sh|zsh|dash|ksh|ash|fish)$/;

function deploie(nom, args, signature, positionnels) {
  if (args.some((a) => ESSAI.test(a))) return false;
  if (nom === 'vercel') return !args.some((a) => /^(--version|-v|--help|-h)$/.test(a)) && !VERCEL_LECTURE(positionnels[0]);
  if (nom === 'kubectl' || nom === 'oc') {
    const [verbe, objet] = args.slice(finOptions(args, KUBECTL_VALEUR));
    return KUBECTL(verbe) || (verbe === 'rollout' && /^(restart|undo|pause|resume)$/.test(objet));
  }
  // Exécution d'un fichier nommé deploy : ./deploy.sh, bash scripts/deploy-prod.sh
  if (FICHIER_DEPLOIEMENT.test(nom)) return true;
  if ((INTERPRETES.test(nom) || nom === 'source' || nom === '.') && FICHIER_DEPLOIEMENT.test((positionnels[0] ?? '').split(/[\\/]/).at(-1)) && !/\s/.test(positionnels[0])) return true;
  return DEPLOIE.some((r) => r.test(signature));
}

function classerGit(args) {
  const { sous, reste } = lireGit(args);
  if (sous === 'push') {
    const force = reste.some((a, i) => /^--(forc|mir)/.test(a) || /^-[a-np-z46]*f/.test(a) || (/^\+./.test(a) && reste[i - 1] !== '-o'));
    return [...(force ? [['push-force', 'git push qui réécrit l\'historique distant']] : []), ['push', 'git push vers le dépôt distant']];
  }
  if (sous === 'send-pack' || (/^(subtree|lfs)$/.test(sous) && reste[0] === 'push')) return [['push', `git ${sous} vers le dépôt distant`]];
  return [];
}

// Rend les familles touchées, la plus grave d'abord : [[famille, ce qui est fait], …].
export function classer(nom, args, appel, entreeFichier) {
  if (args.at(-1) === '--help' && !args.includes('--')) return [];
  if (nom === 'git') return classerGit(args);
  if (CLIENTS(nom)) { const r = classerSql(nom, args, appel, entreeFichier); return r ? [r] : []; }
  const docker = lireDocker(nom, args);
  const base = docker ? ['docker', ...(docker.compose ? ['compose'] : []), docker.sous, ...docker.reste] : [nom, ...args];
  const positionnels = base.slice(1).filter((a) => !a.startsWith('-')).slice(0, 12);
  const signature = [base[0], ...positionnels].join(' ').slice(0, 400);
  const resultat = [];
  const options = (...tests) => args.some((a) => tests.some((t) => t(a)));
  const longue = (option) => (a) => a === option || a.startsWith(`${option}=`);
  if ((docker?.compose && docker.sous === 'down' && options(longue('--volumes'), court('v')))
    || (docker && !docker.compose && ((docker.sous === 'volume' && /^(rm|remove|prune)$/.test(docker.reste[0])) || (docker.sous === 'system' && docker.reste[0] === 'prune' && options(longue('--volumes')))))) {
    resultat.push(['base-suppression', 'suppression de volumes Docker, où sont souvent les bases']);
  } else if (BASE_DETRUITE.some((r) => r.test(signature)) || (/^prisma (.* )?db push\b/.test(signature) && options(longue('--force-reset'), longue('--accept-data-loss')))
    || (nom === 'pg_restore' && options(longue('--clean'), court('c'))) || (nom === 'mongorestore' && options(longue('--drop')))) {
    resultat.push(['base-suppression', `commande ${nom} qui supprime ou recrée la base`]);
  } else if (BASE_MODIFIEE.some((r) => r.test(signature))) resultat.push(['base-modification', `commande ${nom} qui modifie la base`]);
  if (/^(gh|glab) ((pr|mr) merge|repo (delete|sync)|release (create|delete|upload))\b/.test(signature)) resultat.push(['push', `commande ${nom} qui modifie le dépôt distant`]);
  if (deploie(nom, args, signature, positionnels)) resultat.push(['deploiement', `commande ${nom} qui déploie, publie ou modifie un service en ligne`]);
  return resultat;
}
