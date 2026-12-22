// Maven, Gradle, Liquibase et Flyway : ce que font un objectif, une tâche ou une propriété. Aucun accès disque.
import { developperAccolades } from './motifs.mjs';

// Seule liste des objectifs, comparés en minuscules et sans tirets. Dans l'ordre : detruit, lit, modifie. Un objectif inconnu est supposé modifier la base.
const OUTILS_BASE = {
  liquibase: {
    detruit: /^dropall$/,
    lit: /^(status|history|validate|diff|diffchangelog|generatechangelog|dbdoc|listlocks|help|(?!executesql$)\w*sql)$/, // updateSQL… n'écrit qu'un script, execute-sql l'exécute
    modifie: /^(update(count|totag|testingrollback|onechangeset)?|rollback(count|todate|totag|tag|onechangeset|oneupdate)?|changelogsync(totag)?|clearchecksums|releaselocks|tag|executesql)$/,
  },
  flyway: { detruit: /^clean$/, lit: /^(info|validate)$/, modifie: /^(migrate|undo|repair|baseline)$/ },
};
// Objectifs et tâches qui publient ou déploient ; `deploy` relève de la règle générale.
const LIVRE = {
  mvn: /^(release:(perform|prepare(-with-pom)?)|jib:build|docker:push)$/i,
  gradle: /^(jib|publish(?!\w*ToMavenLocal$)\w*|artifactoryPublish|release)$/,
};

// Propriétés dont l'effet compte, quel que soit l'objectif. Clés comparées sans ponctuation : quarkus.flyway.clean-at-start vaut QUARKUS_FLYWAY_CLEAN_AT_START.
const VIDE = ['base-suppression', 'propriété qui vide la base au démarrage'];
const ENVOIE = ['deploiement', 'propriété qui publie une image ou déploie'];
const PROPRIETES = [
  [/quarkus(liquibase|flyway)\w*cleanatstart$/, /^true$/, VIDE],
  [/quarkushibernateorm\w*(databasegeneration|schemamanagementstrategy)$/, /^drop(andcreate)?$/, VIDE],
  [/(springjpahibernateddlauto|hibernatehbm2ddlauto)$/, /^create(drop)?$/, VIDE],
  [/liquibasedropfirst$/, /^true$/, VIDE], // spring.liquibase.drop-first et liquibase.dropFirst
  [/quarkuscontainerimagepush$/, /^true$/, ENVOIE],
  [/quarkuskubernetesdeploy$/, /^true$/, ENVOIE],
];
const CLE_MAX = 200; // caractères de fin de clé comparés

const NOMS = { mvn: 'mvn', mvnw: 'mvn', mvnd: 'mvn', mvndebug: 'mvn', gradle: 'gradle', gradlew: 'gradle', liquibase: 'liquibase', flyway: 'flyway', java: 'java', quarkus: 'quarkus' };
// Nom commun d'un programme et de son lanceur. Lu par un shell, « .\mvnw » donne « .mvnw ». Les autres noms sont rendus tels quels.
export function outilJava(nom) { const n = nom.replace(/^\./, ''); return Object.hasOwn(NOMS, n) ? NOMS[n] : nom; }

const options = (liste) => new Set(liste.split(' '));
const VALEUR = {
  mvn: options('-s --settings -gs --global-settings -t --toolchains -gt --global-toolchains -f --file -P --activate-profiles -pl --projects -rf --resume-from -T --threads -l --log-file -b --builder -D --define --color -ep --encrypt-password -emp --encrypt-master-password'),
  gradle: options('-p --project-dir -b --build-file -c --settings-file -I --init-script -g --gradle-user-home -x --exclude-task -D --system-prop -P --project-prop -F --dependency-verification -M --write-verification-metadata --project-cache-dir --include-build --console --warning-mode --max-workers --priority --tests --args --task --configuration --dependency --type --dsl --project-name --package --test-framework --gradle-version --distribution-type'),
};

// org.liquibase:liquibase-maven-plugin:4.29.0:dropAll@vider → liquibase:dropAll
function objectifMaven(mot) {
  const morceaux = mot.split('@', 1)[0].split(':');
  if (morceaux.length < 3) return morceaux.join(':');
  const [, avant, apres] = /^(?:maven-(.+)-plugin|(.+)-maven-plugin)$/.exec(morceaux[1]) ?? [];
  return `${avant ?? apres ?? morceaux[1]}:${morceaux.at(-1)}`;
}

const estObjectif = (outil, args, i) => !args[i].startsWith('-') && !VALEUR[outil].has(args[i - 1]);
const sansProjet = (outil, mot) => (outil === 'mvn' ? objectifMaven(mot) : mot.slice(mot.lastIndexOf(':') + 1));

// Objectifs Maven ou tâches Gradle demandés, sans version ni projet, et sans ceux d'un essai à blanc. null pour un autre programme.
export function objectifs(outil, args) {
  if (!Object.hasOwn(VALEUR, outil)) return null;
  if (outil === 'gradle' && args.some((a) => /^(-m|--dry-run)$/.test(a))) return [];
  const demandes = args.filter((_, i) => estObjectif(outil, args, i)).flatMap(developperAccolades).map((m) => sansProjet(outil, m));
  return outil === 'mvn' && args.some((a) => /^-DdryRun(=true)?$/.test(a)) ? demandes.filter((o) => !/^release:prepare/i.test(o)) : demandes;
}

export const livreJava = (outil, demandes, args) => Object.hasOwn(LIVRE, outil) && (demandes.some((o) => LIVRE[outil].test(o)) || (demandes.includes('bootBuildImage') && args.includes('--publishImage')));

// --- Variables ---

// Affectations d'une commande, sous la forme X=valeur : A=1 seul ou devant un programme, export, declare, set de cmd, $env: de PowerShell.
const DANS_MAISON = /^\w+=\$(HOME|\{HOME\})(\/[\w.\/-]*)?$/; // D=$HOME/.m2 : la seule valeur variable que l'on connaît
export function definitions(appels, { affectations, autres, valeurs }) {
  const trouvees = [...affectations, ...valeurs.map((v) => `${v.nom}=${v.texte}`), ...autres.filter((t) => DANS_MAISON.test(t) && !affectations.includes(t))];
  for (const { mots } of appels) {
    if (/^(export|declare|typeset|readonly|local|set)$/i.test(mots[0])) for (const m of mots) { if (/^\w+=/.test(m)) trouvees.push(m); }
    else if (/^\$env:/i.test(mots[0])) trouvees.push(mots.slice(0, 3).join('').slice('$env:'.length));
  }
  return trouvees;
}

// Noms transmis par docker run -e X ou --env X=v : ils ne changent pas la variable de la commande.
export const nomsTransmis = (appels) => appels.filter(({ mots }) => mots.some((m) => /^(docker(-compose)?|podman|nerdctl)$/i.test(m)))
  .flatMap(({ mots }) => mots.flatMap((m, i) => (/^(-e|--env)$/.test(mots[i - 1]) ? /^\w+(?==|$)/ : /(?<=^--env=)\w+/).exec(m) ?? []));

const VALEURS_MAX = 10;
// Rend valeurs(nom) : toutes celles que la commande donne à cette variable, null si elles ne sont pas toutes connues, undefined si elle n'est définie nulle part.
// Le nom écrit ailleurs que dans ces affectations (read X, for X in…) peut en être une autre : valeur inconnue.
// dehors : valeurs() de la commande qui a lancé ce texte, pour un nom que ce texte ne définit pas.
export function creerValeurs(texte, liste, transmis, dehors) {
  let mentions = null; const connues = new Map(); const parDefaut = new Set(); const reponses = new Map();
  const compter = (nom, n) => mentions.set(nom, (mentions.get(nom) ?? 0) + n);
  const noter = (nom, valeur) => connues.set(nom, [...(connues.get(nom) ?? []).slice(0, VALEURS_MAX), valeur.replace(/^\$(HOME\b|\{HOME\})/, '~')]);
  const chercher = (nom) => {
    if (!mentions) {
      mentions = new Map();
      for (const [m] of texte.matchAll(/(?<![\w$]|\$\{)[A-Za-z_]\w*/g)) compter(m, 1);
      for (const d of liste) { const k = d.indexOf('='); noter(d.slice(0, k), d.slice(k + 1)); }
      for (const nom of transmis) compter(nom, -1);
      for (const [, nom, valeur] of texte.matchAll(/\$\{(\w+):?=([^{}]*)/g)) { compter(nom, 1); noter(nom, valeur.replace(/["']/g, '')); parDefaut.add(nom); }
    }
    if (!(mentions.get(nom) > 0)) return dehors?.(nom);
    const avant = parDefaut.has(nom) ? dehors?.(nom) : undefined; // ${X:=v} garde la valeur reçue
    const valeurs = connues.get(nom) ?? [];
    if (avant === null || valeurs.length !== mentions.get(nom) || valeurs.length > VALEURS_MAX || valeurs.some((v) => /[$`]/.test(v))) return null;
    return avant ? [...avant, ...valeurs] : valeurs;
  };
  return (nom) => { if (!reponses.has(nom)) reponses.set(nom, chercher(nom)); return reponses.get(nom); };
}

// Variables d'options courantes en CI : $MAVEN_OPTS, ${MAVEN_CLI_OPTS}, "${MVN_ARGS[@]}".
const VARIABLE_OPTIONS = /^\$\{?(\w*(?:OPTS|OPTIONS|ARGS|FLAGS))(?:\[[@*]\])?\}?$/;

const sansDefautVide = (mot) => mot.replace(/\$\{(\w+):?-\}/g, '${$1}'); // ${X:-} vaut ${X}

// Mots de MAVEN_ARGS, que Maven lit comme des arguments. Sa propre valeur précédente n'en est pas un.
export const motsMavenArgs = (valeur) => valeur.split(/\s+/).filter((m) => m && !/^\$\{?MAVEN_ARGS\}?$/.test(sansDefautVide(m)));

const DEVELOPPE_MAX = 50_000; // caractères, valeurs remplacées

// Remplace les variables placées en position d'objectif. { args, inconnu } : inconnu si l'une d'elles garde une valeur inconnue.
export function remplacerObjectifs(outil, args, valeurs) {
  if (!Object.hasOwn(VALEUR, outil)) return { args, inconnu: false };
  let inconnu = false; let taille = 0;
  const garder = (mot) => { inconnu = true; return [mot]; };
  const remplaces = args.flatMap((recu, i) => {
    if (!/[$`]/.test(recu) || !estObjectif(outil, args, i)) return [recu];
    const a = sansDefautVide(recu);
    const options = VARIABLE_OPTIONS.exec(a)?.[1];
    if (options && valeurs(options) === undefined) return [];
    if (/\$\(|`/.test(a)) return garder(a);
    const mot = a.replace(/\$\{([^{}]*)\}/g, (brut, n) => (/^\w+$/.test(n) ? brut : '$?')); // ${X:-a} contient un « : » qui n'en sépare rien
    const objectif = sansProjet(outil, mot);
    if (!objectif.includes('$')) return [mot];
    const [variable, ...autres] = objectif.matchAll(/\$(?:\{(\w+)\}|(\w+)|)/g);
    const connues = autres.length ? null : valeurs(variable[1] ?? variable[2]);
    if (!connues) return garder(mot);
    for (const v of connues) taille += objectif.length + v.length;
    if (taille > DEVELOPPE_MAX) return garder(mot);
    return connues.flatMap((v) => objectif.replace(variable[0], () => v).split(/\s+/).filter(Boolean));
  });
  return { args: remplaces, inconnu };
}

// 'detruit', 'lit', 'modifie' ou 'inconnu'.
function effet(outilBase, objectif) {
  const o = objectif.toLowerCase().replace(/-/g, '');
  return Object.entries(OUTILS_BASE[outilBase]).find(([, motif]) => motif.test(o))?.[0] ?? 'inconnu';
}

function effetsDemandes(outil, args, demandes) {
  if (demandes) {
    return demandes.map((d) => {
      const [, outilBase, objectif] = (outil === 'mvn' ? /^(liquibase|flyway):(.+)$/i : /^(liquibase|flyway)(.+)$/i).exec(d) ?? [];
      if (outilBase) return effet(outilBase.toLowerCase(), objectif);
      const seul = outil === 'gradle' ? effet('liquibase', d) : 'lit'; // tâches de Liquibase sans préfixe : update, dropAll…
      return seul === 'inconnu' ? 'lit' : seul;
    });
  }
  if (!Object.hasOwn(OUTILS_BASE, outil)) return [];
  // Lancé directement : un mot inconnu peut être la valeur de l'option qui le précède ou, pour Liquibase, l'argument d'une lecture.
  const mots = args.flatMap((a, i) => (a.startsWith('-') ? [] : [{ effet: effet(outil, a), valeur: /^-[^=]*$/.test(args[i - 1] ?? '') }]));
  const lecture = mots.findIndex((m) => m.effet === 'lit');
  const connu = mots.some((m) => m.effet !== 'inconnu');
  return mots.filter((m, i) => m.effet !== 'inconnu' || !connu || !(m.valeur || (outil === 'liquibase' && lecture >= 0 && i > lecture))).map((m) => m.effet);
}

// Famille touchée par les objectifs Liquibase et Flyway d'une commande, ou null.
export function familleBase(outil, args, demandes) {
  const effets = effetsDemandes(outil, args, demandes);
  if (effets.includes('detruit')) return 'base-suppression';
  return effets.some((e) => e !== 'lit') ? 'base-modification' : null;
}

const simplifier = (texte) => texte.toLowerCase().replace(/[^a-z0-9]/g, '');

// Effets de propriétés données par -Dclé=valeur, --clé=valeur ou CLÉ=valeur, y compris plusieurs dans un même texte (MAVEN_OPTS="-Da=b -Dc=d").
export function effetsProprietes(textes) {
  const trouves = new Set();
  for (const mot of textes.flatMap((t) => t.split(/[\s,]+/))) {
    const egal = mot.lastIndexOf('=');
    if (egal < 0 && !mot.startsWith('-D')) continue;
    const cle = simplifier((egal < 0 ? mot : mot.slice(0, egal)).slice(-CLE_MAX)); const valeur = egal < 0 ? 'true' : simplifier(mot.slice(egal + 1)); // -Dclé seul vaut true
    for (const [motifCle, motifValeur, quoi] of PROPRIETES) if (motifValeur.test(valeur) && motifCle.test(cle)) trouves.add(quoi);
  }
  return [...trouves];
}

// Options dont le fichier est utilisé par l'outil sans être montré.
const FICHIER_UTILISE = {
  mvn: /^(-s|-gs|--settings|--global-settings|-D(liquibase\.propertyFile|flyway\.configFiles))$/,
  gradle: /^-[DP](liquibase\.propertyFile|flyway\.configFiles)$/,
  liquibase: /^--defaults-?file$/i,
  flyway: /^-configFiles$/,
};
export function sansFichiersUtilises(nom, args) {
  const outil = outilJava(nom);
  if (!Object.hasOwn(FICHIER_UTILISE, outil)) return args;
  const utilise = (option) => FICHIER_UTILISE[outil].test(option);
  return args.filter((a, i) => !utilise(args[i - 1] ?? '') && !(outil === 'mvn' && /^-g?s./.test(a)) && // -s~/.m2/settings.xml
     !(a.includes('=') && utilise(a.split('=', 1)[0])));
}
