// Maven, Gradle, Liquibase et Flyway : ce que font un objectif, une tâche ou une propriété. Aucun accès disque.

// Seule liste des objectifs, comparés en minuscules et sans tirets. Dans l'ordre : detruit, lit, modifie. Un objectif inconnu est supposé modifier la base.
const OUTILS_BASE = {
  liquibase: {
    detruit: /^dropall$/,
    lit: /^(status|history|validate|diff|diffchangelog|generatechangelog|dbdoc|listlocks|help|(?!executesql$)\w*sql)$/, // updateSQL… n'écrit qu'un script, execute-sql l'exécute
    modifie: /^(update(count|totag|testingrollback|onechangeset)?|rollback\w*|changelogsync\w*|clearchecksums|releaselocks|tag|executesql)$/,
  },
  flyway: { detruit: /^clean$/, lit: /^(info|validate)$/, modifie: /^(migrate|undo|repair|baseline)$/ },
};
// Objectifs et tâches qui publient ou déploient ; `deploy` relève de la règle générale.
const LIVRE = {
  mvn: /^(release:(perform|prepare(-with-pom)?)|jib:build)$/i,
  gradle: /^(jib|publish(?!\w*ToMavenLocal$)\w*)$/,
};

// Propriétés dont l'effet compte, quel que soit l'objectif. Clés comparées sans ponctuation : quarkus.flyway.clean-at-start vaut QUARKUS_FLYWAY_CLEAN_AT_START.
const VIDE = ['base-suppression', 'propriété qui vide la base au démarrage'];
const ENVOIE = ['deploiement', 'propriété qui publie une image ou déploie'];
const PROPRIETES = [
  [/quarkus(liquibase|flyway)\w*cleanatstart$/, /^true$/, VIDE],
  [/quarkushibernateorm\w*databasegeneration$/, /^drop(andcreate)?$/, VIDE],
  [/springjpahibernateddlauto$/, /^create(drop)?$/, VIDE],
  [/liquibasedropfirst$/, /^true$/, VIDE], // spring.liquibase.drop-first et liquibase.dropFirst
  [/quarkuscontainerimagepush$/, /^true$/, ENVOIE],
  [/quarkuskubernetesdeploy$/, /^true$/, ENVOIE],
];
const CLE_MAX = 200; // caractères de fin de clé comparés

const NOMS = { mvn: 'mvn', mvnw: 'mvn', mvnd: 'mvn', gradle: 'gradle', gradlew: 'gradle', liquibase: 'liquibase', flyway: 'flyway', java: 'java', quarkus: 'quarkus' };
// Nom commun d'un programme et de son lanceur. Lu par un shell, « .\mvnw » donne « .mvnw ». Les autres noms sont rendus tels quels.
export function outilJava(nom) { const n = nom.replace(/^\./, ''); return Object.hasOwn(NOMS, n) ? NOMS[n] : nom; }

const options = (liste) => new Set(liste.split(' '));
const VALEUR = {
  mvn: options('-s --settings -gs --global-settings -t --toolchains -gt --global-toolchains -f --file -P --activate-profiles -pl --projects -rf --resume-from -T --threads -l --log-file -b --builder -D --define --color'),
  gradle: options('-p --project-dir -b --build-file -c --settings-file -I --init-script -g --gradle-user-home -x --exclude-task -D --system-prop -P --project-prop -F --dependency-verification -M --write-verification-metadata --project-cache-dir --include-build --console --warning-mode --max-workers --priority --tests --args --task --configuration --dependency'),
};

// org.liquibase:liquibase-maven-plugin:4.29.0:dropAll@vider → liquibase:dropAll
function objectifMaven(mot) {
  const morceaux = mot.split('@', 1)[0].split(':');
  if (morceaux.length < 3) return morceaux.join(':');
  const [, avant, apres] = /^(?:maven-(.+)-plugin|(.+)-maven-plugin)$/.exec(morceaux[1]) ?? [];
  return `${avant ?? apres ?? morceaux[1]}:${morceaux.at(-1)}`;
}

// Objectifs Maven ou tâches Gradle demandés, sans version ni projet. null pour un autre programme.
export function objectifs(outil, args) {
  if (!Object.hasOwn(VALEUR, outil)) return null;
  const mots = args.filter((a, i) => !a.startsWith('-') && !VALEUR[outil].has(args[i - 1]));
  return mots.map((m) => (outil === 'mvn' ? objectifMaven(m) : m.slice(m.lastIndexOf(':') + 1)));
}

export const livreJava = (outil, demandes) => Object.hasOwn(LIVRE, outil) && demandes.some((o) => LIVRE[outil].test(o));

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
  gradle: /^-D(liquibase\.propertyFile|flyway\.configFiles)$/,
  liquibase: /^--defaults-?file$/i,
  flyway: /^-configFiles$/,
};
export function sansFichiersUtilises(nom, args) {
  const outil = outilJava(nom);
  if (!Object.hasOwn(FICHIER_UTILISE, outil)) return args;
  const utilise = (option) => FICHIER_UTILISE[outil].test(option);
  return args.filter((a, i) => !utilise(args[i - 1] ?? '') && !(a.includes('=') && utilise(a.split('=', 1)[0])));
}
