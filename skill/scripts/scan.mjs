// Analyse un projet sans rien exécuter ni modifier. Les fichiers de secrets ou qui contiennent souvent des mots de passe sont repérés par leur nom, jamais lus.
import fs from 'node:fs';
import path from 'node:path';
import { interne } from './fichiers.mjs';

const IGNORES = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'coverage', 'venv', '__pycache__', 'Pods', 'out', 'bin', 'obj']);
const PROFONDEUR = 3;
const DOSSIERS_MAX = 20_000;
// Dossiers natifs générés par Flutter et React Native : leurs commandes ne sont pas celles du projet.
const NATIFS = new Set(['android', 'ios', 'macos', 'windows', 'linux', 'web']);
const GRADLE = ['build.gradle.kts', 'build.gradle'];
const REGLAGES_GRADLE = ['settings.gradle.kts', 'settings.gradle'];

const lire = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const scripts = (pkg) => { try { return JSON.parse(pkg)?.scripts ?? {}; } catch { return {}; } };
// Un lien compte aussi, même cassé, sauf vers un dossier. Seul le type de la cible est lu.
const estFichier = (abs, e) => { if (!e.isSymbolicLink()) return e.isFile(); try { return !fs.statSync(abs).isDirectory(); } catch { return true; } };
const existe = (...p) => fs.existsSync(path.join(...p));
const present = (abs) => { try { return Boolean(fs.lstatSync(abs, { throwIfNoEntry: false })); } catch { return true; } }; // dans le doute, présent

const SECRET = /^\.env(\..+)?$/;
const MODELE = /(example|sample|template|dist)$/;
// Fichiers Java qui contiennent souvent des mots de passe, et le motif qui les couvre dans la politique.
const SENSIBLE = /^(?:(application-(?:local|dev)[.-])(?:.*\.)?(?:yml|yaml|properties)|settings\.xml|liquibase\.properties|flyway\.(?:conf|toml))$/;
function motifSensible(nom) {
  const m = SENSIBLE.exec(nom);
  return m && `**/${m[1] ? `${m[1]}*` : nom}`;
}
// Dossiers cachés où ne chercher aucun fichier sensible : dépôts, caches, copies de travail, réglages personnels de Maven.
const CACHES = new Set('.git .hg .svn .cache .gradle .m2 .npm .yarn .pnpm-store .next .nuxt .angular .nx .turbo .parcel-cache .svelte-kit .dart_tool .venv .tox .terraform .pytest_cache .mypy_cache .ruff_cache .worktrees .claude .agentkit'.split(' '));
const INDICES_BASE = [/(^|\/)prisma\/schema\.prisma$/, /\.sql$/, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/];
const INDICES_DEPLOIEMENT = [/(^|\/)(firebase\.json|vercel\.json|netlify\.toml|fly\.toml)$/, /\.tf$/];

// --- Modules déjà construits par leur parent ---

// Texte sans ce qui est entre debut et fin. Un commentaire jamais fermé court jusqu'au bout.
const sansBlocs = (texte, debut, fin) => texte.split(debut).map((t, i) => { const j = t.indexOf(fin); return i === 0 ? t : j < 0 ? '' : t.slice(j + fin.length); }).join(' ');
const depuis = (rel, chemin) => { const c = path.posix.join(rel, chemin).replace(/\/$/, ''); return c === '.' ? '' : c; };

const modulesMaven = (texte, rel) => [...sansBlocs(texte, '<!--', '-->').matchAll(/<module>([^<]*)<\/module>/g)].map((m) => depuis(rel, m[1].trim().replace(/\\/g, '/').replace(/(^|\/)pom\.xml$/, '')));

// Sous-projets cités par un settings.gradle, ou null si la liste est calculée ou déplacée : elle ne peut pas être lue sans l'exécuter.
function sousProjetsGradle(texte, rel) {
  const t = sansBlocs(texte, '/*', '*/').split('\n').map((l) => l.split('//', 1)[0]).join('\n');
  if (/\bprojectDir\b/.test(t)) return null;
  const chemins = [];
  for (const [, voisin, noms] of t.matchAll(/\binclude(Flat)?\b[ \t]*\(?\s*((?:["'][^"'\n]*["'][\s,]*)*)/g)) {
    if (!noms || noms.includes('$')) return null;
    for (const [, nom] of noms.matchAll(/["']([^"'\n]*)["']/g)) {
      if (voisin) { chemins.push(depuis(rel, `../${nom}`)); continue; }
      const segments = nom.split(':').filter(Boolean).slice(0, PROFONDEUR); // « a:b » crée aussi le projet a ; plus bas, rien n'est cherché
      segments.forEach((_, i) => chemins.push(depuis(rel, segments.slice(0, i + 1).join('/'))));
    }
  }
  return chemins;
}

// Modules construits par un parent, à partir de ceux que personne ne cite. Des parents qui se citent en boucle : le premier trouvé garde ses commandes.
function couvertsMaven(racine, dossiers) {
  const cites = new Map(dossiers.filter((d) => d.fichiers.includes('pom.xml')).map(({ rel }) => [rel, modulesMaven(lire(path.join(racine, rel, 'pom.xml')), rel).filter((m) => m !== rel)]));
  const tous = new Set([...cites.values()].flat()); const vus = new Set(); const couverts = new Set();
  const descendre = (depart) => {
    if (vus.has(depart)) return;
    vus.add(depart); const reste = [depart];
    while (reste.length) for (const m of cites.get(reste.pop())) if (cites.has(m) && !vus.has(m)) { vus.add(m); couverts.add(m); reste.push(m); }
  };
  for (const rel of cites.keys()) if (!tous.has(rel)) descendre(rel);
  for (const rel of cites.keys()) descendre(rel);
  return couverts;
}

// Dossiers dont le build Maven ou Gradle est lancé par un parent. parentGradle : null, ou { chemins } avec chemins null si la liste est inconnue.
function dossiersCouverts(racine, dossiers) {
  const couverts = { maven: couvertsMaven(racine, dossiers), gradle: new Set() };
  for (const { rel, fichiers, parentGradle, declares } of dossiers) {
    for (const p of declares ?? []) couverts.gradle.add(p);
    const autonome = REGLAGES_GRADLE.some((f) => fichiers.includes(f));
    if (parentGradle && (path.posix.basename(rel) === 'buildSrc' || (!parentGradle.chemins && !autonome))) couverts.gradle.add(rel);
  }
  return couverts;
}

// Un seul parcours : modules (profondeur limitée), secrets et indices (dossiers entiers, hors liens symboliques).
// codex : sous-dossiers qui ont leur propre .codex/config.toml. illisibles : ce que le parcours n'a pas pu voir.
export function parcourir(racine, max = DOSSIERS_MAX) {
  const dossiers = []; const secrets = []; const sensibles = []; const illisibles = []; const codex = []; let vus = 0; let cachesVus = 0;
  const indices = { base: [], deploiement: [] };
  const releverSensibles = (rel, entrees) => {
    for (const e of entrees) { const motif = motifSensible(e.name); if (motif && estFichier(path.join(racine, rel, e.name), e)) sensibles.push({ chemin: path.posix.join(rel, e.name), motif }); }
  };
  // Dossier caché : seuls les noms des fichiers sensibles y sont cherchés, avec sa propre limite.
  const visiterCache = (rel) => {
    cachesVus += 1;
    if (cachesVus > max) { if (cachesVus === max + 1) illisibles.push(`au-delà de ${max} dossiers cachés`); return; }
    let entrees; try { entrees = fs.readdirSync(path.join(racine, rel), { withFileTypes: true }); } catch { illisibles.push(rel); return; }
    releverSensibles(rel, entrees);
    for (const e of entrees) if (e.isDirectory() && !IGNORES.has(e.name) && !CACHES.has(e.name)) visiterCache(path.posix.join(rel, e.name));
  };
  const visiter = (rel, niveau, module, parentGradle, dansIndice) => {
    vus += 1;
    if (vus > max) { if (vus === max + 1) illisibles.push(`au-delà de ${max} dossiers`); return; }
    let entrees;
    try { entrees = fs.readdirSync(path.join(racine, rel), { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1)); } catch { illisibles.push(rel || '.'); return; }
    const fichiers = entrees.filter((e) => e.isFile()).map((e) => e.name);
    const chemin = (nom) => path.posix.join(rel, nom);
    for (const e of entrees) if (SECRET.test(e.name) && !MODELE.test(e.name) && estFichier(path.join(racine, rel, e.name), e)) secrets.push(chemin(e.name));
    releverSensibles(rel, entrees);
    for (const f of fichiers) {
      if (dansIndice) continue;
      if (INDICES_BASE.some((r) => r.test(chemin(f)))) indices.base.push(chemin(f));
      if (INDICES_DEPLOIEMENT.some((r) => r.test(chemin(f)))) indices.deploiement.push(chemin(f));
    }
    const reglages = REGLAGES_GRADLE.find((f) => fichiers.includes(f));
    const declares = reglages ? sousProjetsGradle(lire(path.join(racine, rel, reglages)), rel) : undefined;
    if (module) dossiers.push({ rel, fichiers, parentGradle, declares });
    const pkg = fichiers.includes('package.json') && (module || niveau <= PROFONDEUR) ? lire(path.join(racine, rel, 'package.json')) : '';
    if (scripts(pkg).deploy) indices.deploiement.push(chemin('package.json'));
    const mobile = fichiers.includes('pubspec.yaml') || /"react-native"/.test(pkg);
    const gradle = reglages ? { chemins: declares } : parentGradle ?? (GRADLE.some((f) => fichiers.includes(f)) ? { chemins: null } : null);
    for (const e of entrees) {
      if (!e.isDirectory()) continue;
      const enfant = chemin(e.name);
      if (e.name !== '.codex' && present(path.join(racine, enfant, '.codex/config.toml'))) codex.push(enfant);
      if (IGNORES.has(e.name)) continue;
      if (e.name.startsWith('.')) { if (!CACHES.has(e.name)) visiterCache(enfant); continue; }
      const indice = !dansIndice && (e.name === 'migrations' || e.name === 'k8s');
      if (indice) indices[e.name === 'k8s' ? 'deploiement' : 'base'].push(`${enfant}/`);
      visiter(enfant, niveau + 1, module && niveau < PROFONDEUR && !(mobile && NATIFS.has(e.name)), gradle, dansIndice || indice);
    }
  };
  visiter('', 0, true, null, false);
  return { dossiers, secrets, sensibles, illisibles, indices, codex };
}

const FRAMEWORKS_NODE = { next: 'Next.js', nuxt: 'Nuxt', '@angular/core': 'Angular', react: 'React', vue: 'Vue', svelte: 'Svelte', '@nestjs/core': 'NestJS', express: 'Express', fastify: 'Fastify', 'react-native': 'React Native', 'firebase-functions': 'Firebase Functions', prisma: 'Prisma', typeorm: 'TypeORM' };

function gestionnaireNode(abs, racine, pkg) {
  if (pkg.packageManager) return pkg.packageManager.split('@')[0];
  for (const d of [abs, racine]) {
    if (existe(d, 'pnpm-lock.yaml')) return 'pnpm';
    if (existe(d, 'yarn.lock')) return 'yarn';
    if (existe(d, 'bun.lockb') || existe(d, 'bun.lock')) return 'bun';
    if (existe(d, 'package-lock.json')) return 'npm';
  }
  return 'npm';
}

function analyserDossier(racine, { rel, fichiers }, couverts) {
  const abs = path.join(racine, rel);
  const a = (f) => fichiers.includes(f);
  const m = { dossier: rel || '.', langages: [], frameworks: [], commandes: {}, couvertes: {} };
  const cmd = (nom, commande, source) => { m.commandes[nom] ??= { commande, source: path.posix.join(rel, source) }; };

  if (a('package.json')) {
    let pkg = {};
    try { pkg = JSON.parse(lire(path.join(abs, 'package.json'))) ?? {}; } catch { m.erreur = 'package.json illisible'; }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    m.langages.push(deps.typescript || a('tsconfig.json') ? 'TypeScript' : 'JavaScript');
    for (const [d, nom] of Object.entries(FRAMEWORKS_NODE)) if (deps[d]) m.frameworks.push(nom);
    const g = gestionnaireNode(abs, racine, pkg);
    cmd('install', `${g} install`, 'package.json');
    for (const s of ['build', 'test', 'lint', 'format', 'typecheck', 'dev', 'start']) {
      const corps = pkg.scripts?.[s];
      if (corps && !corps.includes('no test specified')) cmd(s, `${g} run ${s}`, 'package.json');
    }
  }
  if (a('pubspec.yaml')) {
    const flutter = /^[ \t]+sdk:[ \t]*flutter/m.test(lire(path.join(abs, 'pubspec.yaml')));
    const o = flutter ? 'flutter' : 'dart';
    m.langages.push('Dart');
    if (flutter) m.frameworks.push('Flutter');
    cmd('install', `${o} pub get`, 'pubspec.yaml');
    cmd('test', `${o} test`, 'pubspec.yaml');
    cmd('lint', `${o} analyze`, 'pubspec.yaml');
    cmd('format', 'dart format .', 'pubspec.yaml');
  }
  const maven = a('pom.xml'); const gradle = [...GRADLE, ...REGLAGES_GRADLE].find(a);
  const couvert = maven ? couverts.maven.has(rel) : Boolean(gradle) && couverts.gradle.has(rel);
  if (couvert) for (const nom of ['build', 'test']) m.couvertes[nom] = path.posix.join(rel, maven ? 'pom.xml' : gradle);
  if (maven || (gradle && !couvert)) {
    const source = maven ? 'pom.xml' : gradle;
    const texte = lire(path.join(abs, source));
    m.langages.push(/kotlin/i.test(texte) ? 'Kotlin' : 'Java');
    if (/org\.springframework\.boot/.test(texte)) m.frameworks.push('Spring Boot');
    if (/quarkus/i.test(texte)) m.frameworks.push('Quarkus');
    const o = maven ? (a('mvnw') ? './mvnw' : 'mvn') : (a('gradlew') ? './gradlew' : 'gradle');
    if (!couvert) { cmd('build', maven ? `${o} package` : `${o} build`, source); cmd('test', `${o} test`, source); }
  }
  const py = ['pyproject.toml', 'requirements.txt', 'setup.py'].find(a);
  if (py) {
    const texte = lire(path.join(abs, py));
    m.langages.push('Python');
    for (const f of ['Django', 'FastAPI', 'Flask']) if (new RegExp(`\\b${f}\\b`, 'i').test(texte)) m.frameworks.push(f);
    if (py === 'requirements.txt') cmd('install', 'pip install -r requirements.txt', py);
    if (/pytest/.test(texte)) cmd('test', 'pytest', py);
    if (/\bruff\b/.test(texte)) cmd('lint', 'ruff check .', py);
  }
  if (a('go.mod')) { m.langages.push('Go'); cmd('build', 'go build ./...', 'go.mod'); cmd('test', 'go test ./...', 'go.mod'); }
  if (a('Cargo.toml')) { m.langages.push('Rust'); cmd('build', 'cargo build', 'Cargo.toml'); cmd('test', 'cargo test', 'Cargo.toml'); }
  if (a('composer.json')) {
    m.langages.push('PHP');
    if (/laravel\/framework/.test(lire(path.join(abs, 'composer.json')))) m.frameworks.push('Laravel');
    cmd('install', 'composer install', 'composer.json');
  }
  const cs = fichiers.find((f) => f.endsWith('.sln') || f.endsWith('.csproj'));
  if (cs) { m.langages.push('C#'); cmd('build', 'dotnet build', cs); cmd('test', 'dotnet test', cs); }
  return m;
}

export function scanner(racine) {
  const { dossiers, secrets, sensibles, illisibles, indices } = parcourir(racine);
  const couverts = dossiersCouverts(racine, dossiers);
  const analyses = dossiers.map((d) => analyserDossier(racine, d, couverts)); const modules = analyses.filter((m) => m.langages.length);
  const nomComplet = (m, nom) => (m.dossier === '.' ? nom : `${m.dossier}:${nom}`);
  const commandes = {};
  for (const m of modules) {
    for (const [nom, c] of Object.entries(m.commandes)) {
      commandes[nomComplet(m, nom)] = { ...c, dossier: m.dossier };
    }
  }
  const wf = path.join(racine, '.github/workflows');
  return {
    projet: path.basename(path.resolve(racine)),
    modules: modules.map(({ dossier, langages, frameworks, erreur }) => ({ dossier, langages, frameworks, ...(erreur && { erreur }) })),
    commandes,
    couvertes: Object.fromEntries(analyses.flatMap((m) => Object.entries(m.couvertes).map(([nom, source]) => [nomComplet(m, nom), source]))), // pas proposées, avec leur source : celles du projet parent suffisent
    ci: [
      ...(interne(racine, '.github/workflows') && fs.statSync(wf, { throwIfNoEntry: false })?.isDirectory() ? fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => `.github/workflows/${f}`) : []),
      ...['.gitlab-ci.yml', 'Jenkinsfile', 'azure-pipelines.yml'].filter((f) => existe(racine, f)),
    ],
    secrets,
    sensibles,
    illisibles,
    indices,
    fichiersIA: ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.claude/agents', '.github/agents', '.codex/agents', '.cursor/rules'].filter((f) => existe(racine, f)).map((f) => {
      const st = interne(racine, f) && fs.statSync(path.join(racine, f)); // un lien qui sort du projet n'est pas lu
      return st && st.isFile() ? { chemin: f, ko: Math.round(st.size / 1024), lignes: lire(path.join(racine, f)).split('\n').length } : { chemin: f };
    }),
    documentation: ['README.md', 'CONTRIBUTING.md', 'docs'].filter((f) => existe(racine, f)),
  };
}
