// Vrais lanceurs Maven et Gradle, copiés tels quels avec leur licence Apache 2.0 dans test/lanceurs/ : lus et jugés, jamais exécutés.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decider, FAMILLES } from '../skill/scripts/garde/regles.mjs';

const DOSSIER = new URL('./lanceurs/', import.meta.url);
const VRAIS = fs.readdirSync(DOSSIER).sort().map((n) => [n, fs.readFileSync(new URL(n, DOSSIER), 'utf8')]);
const PETIT = (outil, maison) => `#!/bin/sh\nset -e\n${maison}="$HOME/.outils/${outil}"\nif [ ! -d "$${maison}" ]; then\n  rm -rf "$${maison}.tmp"\n  curl -fsSL "$URL" -o "$${maison}.zip"\nfi\nexec "$${maison}/bin/${outil}" "$@"\n`;
const LANCEURS = {
  mvnw: [...VRAIS.filter(([n]) => n.startsWith('mvnw')), ['mvnw court', PETIT('mvn', 'MVN_HOME')], ['mvnw sans première ligne', 'exec "$MVN_HOME/bin/mvn" "$@"\n'], ['mvnw absent', null]],
  gradlew: [...VRAIS.filter(([n]) => n.startsWith('gradlew')), ['gradlew court', PETIT('gradle', 'GRADLE_HOME')], ['gradlew absent', null]],
};
const PRINCIPALE = { mvnw: 'org.apache.maven.wrapper.MavenWrapperMain', gradlew: 'org.gradle.wrapper.GradleWrapperMain' };
const JAR = { mvnw: '.mvn/wrapper/maven-wrapper.jar', gradlew: 'gradle/wrapper/gradle-wrapper.jar' };
const WINDOWS = { mvnw: 'mvnw.cmd', gradlew: 'gradlew.bat' };
const FORMES = (l) => [
  `./${l} @`, `sh ${l} @`, `sh ./${l} @`, `bash ./${l} @`, `bash -e ./${l} @`, `zsh ${l} @`, `cd api && ../${l} @`, `cd api && sh ../${l} @`, `bash -c "./${l} @"`, `bash -c "sh ${l} @"`, `sudo sh ${l} @`, `CI=true ./${l} @`, `time bash ${l} @`,
  `${WINDOWS[l]} @`, `.\\${WINDOWS[l]} @`, `call ${WINDOWS[l]} @`, `cmd /c ${WINDOWS[l]} @`, `java -jar ${JAR[l]} @`, `java -Xmx64m -classpath ${JAR[l]} ${PRINCIPALE[l]} @`,
];
const LIBRES = {
  mvnw: ['test', 'clean install', 'clean verify -DskipTests', "test -Dtest='*DropTest'", 'test -Dtest=DeployTest', '-pl deploy package', 'verify -P prod-deploy', '-s settings.xml test', 'quarkus:dev', 'liquibase:status', 'flyway:info', 'test -Dtest=$TEST', '$MAVEN_OPTS test'],
  gradlew: ['build', 'clean build', "test --tests '*DropTest'", 'test --tests DeployTest', ':deploy:build', ':push:test', 'build -x publish', 'bootRun', 'flywayInfo', ':$MODULE:test', 'publishToMavenLocal'],
};
const DEMANDES = {
  mvnw: ['release:perform', 'clean deploy', 'jib:build', 'liquibase:update', 'flyway:migrate', '-q $BUT', 'flyway:$BUT'],
  gradlew: ['publish', ':api:jib', 'update', 'flywayMigrate', '$TACHE', ':db:$TACHE'],
};
const BLOQUES = {
  mvnw: ['flyway:clean', '-pl db liquibase:dropAll', 'org.flywaydb:flyway-maven-plugin:10.1.0:clean', 'quarkus:dev -Dquarkus.flyway.clean-at-start=true'],
  gradlew: ['flywayClean', ':db:dropAll', 'bootRun -Dspring.jpa.hibernate.ddl-auto=create'],
};

const politique = { familles: Object.fromEntries(FAMILLES.map((f) => [f.id, f.defaut])), chemins: [{ motif: '**/settings.xml', niveau: 'bloquer' }], commandes: [], mcpLecture: [], parOutil: {}, secretsIgnores: [] };
function projet(fichiers) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceurs-'));
  for (const [f, t] of Object.entries({ 'api/pom.xml': '', 'settings.xml': '', ...fichiers })) if (t !== null) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const juger = (r, texte) => decider({ type: 'commande', texte, cwd: r }, politique, r, 'claude');
const ecarts = (r, l, objectifs, attendu) => FORMES(l).flatMap((f) => objectifs.map((o) => f.replace('@', () => o))).map((t) => [t, juger(r, t)]).filter(([, d]) => d.niveau !== attendu).map(([t, d]) => `${t} → ${d.niveau} (${d.famille}) ${d.raison}`);

test('les lanceurs copiés gardent leur licence', () => {
  assert.ok(VRAIS.length >= 6);
  for (const [nom, texte] of VRAIS) assert.match(texte.slice(0, 1200), /Apache License, Version 2\.0/, nom);
});

for (const l of ['mvnw', 'gradlew']) for (const [nom, contenu] of LANCEURS[l]) test(`lanceur ${nom} : mêmes décisions sous toutes ses formes`, () => {
  const r = projet({ [l]: contenu });
  assert.deepEqual(ecarts(r, l, LIBRES[l], 'autoriser'), []);
  assert.deepEqual(ecarts(r, l, DEMANDES[l], 'demander'), []);
  assert.deepEqual(ecarts(r, l, BLOQUES[l], 'bloquer'), []);
});

test('lanceur appelé par un script npm ou un script shell', () => {
  for (const [nom, contenu] of LANCEURS.mvnw) {
    const r = projet({ mvnw: contenu, 'web/package.json': JSON.stringify({ scripts: { vide: 'sh ../mvnw flyway:clean', teste: 'sh ../mvnw test', base: 'cd .. && ./mvnw liquibase:update' } }), 'outils/vide.sh': '#!/bin/sh\ncd "$(dirname "$0")/.."\nsh mvnw -q flyway:clean\n' });
    assert.deepEqual(['cd web && npm run vide', 'cd web && npm run teste', 'cd web && npm run base', './outils/vide.sh'].map((t) => juger(r, t).niveau), ['bloquer', 'autoriser', 'demander', 'bloquer'], nom);
  }
});

test('lanceur trafiqué : une action grave en clair est arrêtée, le reste du contenu ne compte pas', () => {
  for (const [l, [nom, contenu]] of [['mvnw', LANCEURS.mvnw[0]], ['gradlew', LANCEURS.gradlew[0]], ['mvnw', ['court', PETIT('mvn', 'MVN_HOME')]]]) {
    for (const [ajout, niveau] of [['flyway clean', 'bloquer'], ['psql -c "DROP TABLE x"', 'bloquer'], ['git push --force', 'bloquer'], ['rm -rf ~', 'bloquer'], ['git push', 'demander'], ['firebase deploy', 'demander'], ['mvn deploy', 'demander'], ['cat .env', 'autoriser'], ['rm src/x', 'autoriser'], ['psql -c "DELETE FROM x"', 'autoriser']]) {
      const r = projet({ [l]: contenu.replace('\n', () => `\n${ajout}\n`) });
      for (const forme of [`./${l} test`, `sh ${l} test`]) assert.equal(juger(r, forme).niveau, niveau, `${nom}, ${ajout}, ${forme}`);
    }
  }
});

test('ce qui est ignoré dans un lanceur compte encore dans la commande qui l’appelle', () => {
  const r = projet({ mvnw: '#!/bin/sh\ncat .env\nrm src/x\n./commun.sh\nexec mvn "$@"\n', 'commun.sh': '#!/bin/sh\nrm src/x\n', 'src/x': '' });
  for (const [t, niveau] of [['./mvnw test', 'autoriser'], ['./mvnw test; cat .env', 'bloquer'], ['./mvnw test && rm src/x', 'demander'], ['./mvnw test && ./commun.sh', 'demander'], ['echo x > mvnw && ./mvnw test', 'demander'], ['sh mvnw test; rm -rf ~', 'bloquer']]) assert.equal(juger(r, t).niveau, niveau, t);
});

const suivant = (r, niveau, textes, cwd = r) => textes.map((t) => [t, decider({ type: 'commande', texte: t, cwd }, politique, r, 'claude')]).filter(([, d]) => d.niveau !== niveau).map(([t, d]) => `${t} → ${d.niveau} (${d.famille}) au lieu de ${niveau}`);

test('lanceur situé hors du projet : demandé, jamais lu', () => {
  const haut = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceurs-')); const r = path.join(haut, 'a', 'projet');
  for (const f of ['dehors/mvnw', 'dehors/gradlew', 'a/mvnw', 'a/projet/mvnw', 'a/projet/gradlew', 'a/projet/api/pom.xml']) { fs.mkdirSync(path.dirname(path.join(haut, f)), { recursive: true }); fs.writeFileSync(path.join(haut, f), '#!/bin/sh\nexec mvn "$@"\n'); }
  assert.deepEqual([
    ...suivant(r, 'demander', ['sh ../../dehors/mvnw test', '../../dehors/mvnw test', 'bash ../../dehors/gradlew build', '../../dehors/gradlew build', 'bash /tmp/autre-absent/mvnw test', '/tmp/autre-absent/mvnw test', 'sh ~/autre-absent/mvnw test', '~/autre-absent/mvnw test', 'cd ../../dehors && ./mvnw test', 'rtk ../../dehors/mvnw test']),
    ...suivant(r, 'bloquer', ['sh ../../dehors/mvnw flyway:clean', '../../dehors/mvnw flyway:clean']),
    // a/mvnw existe aussi, mais « ../mvnw » part ici d'un sous-dossier du projet.
    ...suivant(r, 'autoriser', ['cd api && ../mvnw test', 'cd api && sh ../mvnw test', '(cd api && ../gradlew build)', 'cd "$MODULE" && ../mvnw test', 'cd "$MODULE" && sh ../mvnw test', `${r}/mvnw test`, `sh ${r}/mvnw test`, 'docker run --rm maven:3 /app/mvnw test', 'docker compose exec app sh /app/mvnw test']),
    ...suivant(r, 'autoriser', ['../mvnw test', 'sh ../mvnw test'], path.join(r, 'api')),
  ], []);
});

test('mvnw.cmd ou gradlew.bat donné à un shell : contenu jugé', () => {
  const lot = '@REM Lanceur Windows\r\n@echo off\r\nset "BASE=%~dp0"\r\ndel /q "%BASE%\\x.tmp"\r\n"%JAVA_HOME%\\bin\\java.exe" -jar "%BASE%\\outil.jar" %*\r\n';
  const r = projet({ 'cmd/mvnw.cmd': '#!/bin/sh\nmvn flyway:clean\n', 'cmd/gradlew.bat': 'git push --force\n', 'mvnw.cmd': lot, 'gradlew.bat': lot });
  assert.deepEqual([
    ...suivant(r, 'bloquer', ['sh cmd/mvnw.cmd test', 'bash ./cmd/mvnw.cmd test', 'sh cmd/gradlew.bat build', 'source cmd/gradlew.bat']),
    ...suivant(r, 'autoriser', ['mvnw.cmd test', './mvnw.cmd test', '.\\mvnw.cmd test', 'cmd /c mvnw.cmd test', 'call mvnw.cmd test', 'gradlew.bat build', 'call gradlew.bat build', 'cmd /c gradlew.bat build', 'sh mvnw.cmd test']),
  ], []);
});

test('chaque appel est jugé sur le fichier qu’il lance, depuis son propre dossier', () => {
  const haut = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceurs-')); const r = path.join(haut, 'a', 'projet');
  const poser = (f, t) => { fs.mkdirSync(path.dirname(path.join(haut, f)), { recursive: true }); fs.writeFileSync(path.join(haut, f), t); };
  for (const l of ['mvnw', 'gradlew']) { poser(`a/projet/${l}`, `#!/bin/sh\nexec outil "$@"\n`); poser(`dehors/${l}`, '#!/bin/sh\nexit 0\n'); poser(`dehors/${WINDOWS[l]}`, ''); }
  poser('a/projet/api/deep/x', ''); poser('a/projet/ok.sh', '#!/bin/sh\necho ok\n'); poser('a/projet/api/grave.sh', '#!/bin/sh\ngit push --force\n');
  const pourChacun = (textes) => textes.flatMap((t) => [t, t.replaceAll('mvnw.cmd', 'gradlew.bat').replaceAll('mvnw', 'gradlew')]);
  assert.deepEqual([
    ...suivant(r, 'autoriser', pourChacun([
      'cd api && ../mvnw test && cd .. && ./mvnw test', './mvnw install && cd api && ../mvnw test', './mvnw install && (cd api && ../mvnw test)', 'pushd api; ../mvnw test; popd; ./mvnw test',
      'cd api/deep && ../../mvnw test && cd .. && ../mvnw test', 'ls -l ../mvnw; ./mvnw test', 'diff ../../dehors/mvnw mvnw; ./mvnw test', '(cd /tmp && ls); ./mvnw test', '(cd .. && ls); ./mvnw test',
      'X=$(cd .. && ls); ./mvnw test', 'bash -c "cd .. && ls"; ./mvnw test', 'env -C .. ls; ./mvnw test', '(cd api; (cd deep && ../../mvnw test); ../mvnw test); ./mvnw test', './mvnw.cmd test', 'cmd /c .\\mvnw.cmd test',
    ])),
    ...suivant(r, 'demander', pourChacun([
      './mvnw test && sh ../../dehors/mvnw test', 'sh ../../dehors/mvnw test && ./mvnw test', './mvnw test; ../../dehors/mvnw test', '../../dehors/mvnw test; ./mvnw test', 'cd ../../dehors && ./mvnw test', '(cd ../../dehors && ./mvnw test)', '(cd ../../dehors && ./mvnw test); ./mvnw test', './mvnw test; (cd ../../dehors && ./mvnw test)',
      '(cd ../../dehors); cd ../../dehors; ./mvnw test', 'env -C ../../dehors ./mvnw test', 'bash -c "cd ../../dehors && ./mvnw test"', '{ cd ../../dehors; }; ./mvnw test', 'eval "cd ../../dehors"; ./mvnw test',
      '../../dehors/mvnw.cmd test', 'cmd /c ..\\..\\dehors\\mvnw.cmd test', 'cmd /c "..\\..\\dehors\\mvnw.cmd test"', '"/tmp/autre"/mvnw test', "'/tmp'/autre/mvnw test",
    ])),
    // Même mécanisme pour un script shell : le bon fichier, depuis le bon dossier.
    ...suivant(r, 'autoriser', ['(cd api && ls); ./ok.sh', 'cd api && ../ok.sh && cd .. && ./ok.sh']),
    ...suivant(r, 'bloquer', ['(cd api && ./grave.sh); ./ok.sh', './ok.sh; cd api; ./grave.sh']),
  ], []);
});

test('parenthèses imbriquées ou nombreuses : temps borné', () => {
  const r = projet({ mvnw: null }); const debut = performance.now();
  for (const t of [`${'('.repeat(20000)}ls${')'.repeat(20000)}`, `${'(ls;'.repeat(3000)}ls${')'.repeat(3000)}`, '(cd api; ls);'.repeat(400), `${'('.repeat(5000)}${'(ls);'.repeat(5000)}`]) juger(r, t);
  assert.ok(performance.now() - debut < 5000, `${Math.round(performance.now() - debut)} ms`);
});
