// Analyse un projet sans rien exécuter ni modifier. Les fichiers .env sont repérés par leur nom, jamais lus.
import fs from 'node:fs';
import path from 'node:path';
import { interne } from './fichiers.mjs';

const IGNORES = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'coverage', 'venv', '__pycache__', 'Pods', 'out', 'bin', 'obj']);
const PROFONDEUR = 3;
const DOSSIERS_MAX = 20_000;
// Dossiers natifs générés par Flutter et React Native : leurs commandes ne sont pas celles du projet.
const NATIFS = new Set(['android', 'ios', 'macos', 'windows', 'linux', 'web']);
const GRADLE = ['build.gradle.kts', 'build.gradle'];

const lire = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const scripts = (pkg) => { try { return JSON.parse(pkg)?.scripts ?? {}; } catch { return {}; } };
// Un lien compte aussi, même cassé, sauf vers un dossier. Seul le type de la cible est lu.
const estFichier = (abs, e) => { if (!e.isSymbolicLink()) return e.isFile(); try { return !fs.statSync(abs).isDirectory(); } catch { return true; } };
const existe = (...p) => fs.existsSync(path.join(...p));
const present = (abs) => { try { return Boolean(fs.lstatSync(abs, { throwIfNoEntry: false })); } catch { return true; } }; // dans le doute, présent

const SECRET = /^\.env(\..+)?$/;
const MODELE = /(example|sample|template|dist)$/;
const INDICES_BASE = [/(^|\/)prisma\/schema\.prisma$/, /\.sql$/, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/];
const INDICES_DEPLOIEMENT = [/(^|\/)(firebase\.json|vercel\.json|netlify\.toml|fly\.toml)$/, /\.tf$/];

// Un seul parcours : modules (profondeur limitée), secrets et indices (dossiers entiers, hors liens symboliques).
// codex : sous-dossiers qui ont leur propre .codex/config.toml. illisibles : ce que le parcours n'a pas pu voir.
export function parcourir(racine, max = DOSSIERS_MAX) {
  const dossiers = []; const secrets = []; const illisibles = []; const codex = []; let vus = 0;
  const indices = { base: [], deploiement: [] };
  const visiter = (rel, niveau, module, gradleParent, dansIndice) => {
    vus += 1;
    if (vus > max) { if (vus === max + 1) illisibles.push(`au-delà de ${max} dossiers`); return; }
    let entrees;
    try { entrees = fs.readdirSync(path.join(racine, rel), { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1)); } catch { illisibles.push(rel || '.'); return; }
    const fichiers = entrees.filter((e) => e.isFile()).map((e) => e.name);
    const chemin = (nom) => path.posix.join(rel, nom);
    for (const e of entrees) if (SECRET.test(e.name) && !MODELE.test(e.name) && estFichier(path.join(racine, rel, e.name), e)) secrets.push(chemin(e.name));
    for (const f of fichiers) {
      if (dansIndice) continue;
      if (INDICES_BASE.some((r) => r.test(chemin(f)))) indices.base.push(chemin(f));
      if (INDICES_DEPLOIEMENT.some((r) => r.test(chemin(f)))) indices.deploiement.push(chemin(f));
    }
    if (module) dossiers.push({ rel, fichiers, gradleParent });
    const pkg = fichiers.includes('package.json') && (module || niveau <= PROFONDEUR) ? lire(path.join(racine, rel, 'package.json')) : '';
    if (scripts(pkg).deploy) indices.deploiement.push(chemin('package.json'));
    const mobile = fichiers.includes('pubspec.yaml') || /"react-native"/.test(pkg);
    const gradle = gradleParent || GRADLE.some((f) => fichiers.includes(f));
    for (const e of entrees) {
      if (!e.isDirectory()) continue;
      const enfant = chemin(e.name);
      if (e.name !== '.codex' && present(path.join(racine, enfant, '.codex/config.toml'))) codex.push(enfant);
      if (IGNORES.has(e.name) || e.name.startsWith('.')) continue;
      const indice = !dansIndice && (e.name === 'migrations' || e.name === 'k8s');
      if (indice) indices[e.name === 'k8s' ? 'deploiement' : 'base'].push(`${enfant}/`);
      visiter(enfant, niveau + 1, module && niveau < PROFONDEUR && !(mobile && NATIFS.has(e.name)), gradle, dansIndice || indice);
    }
  };
  visiter('', 0, true, false, false);
  return { dossiers, secrets, illisibles, indices, codex };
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

function analyserDossier(racine, { rel, fichiers, gradleParent }) {
  const abs = path.join(racine, rel);
  const a = (f) => fichiers.includes(f);
  const m = { dossier: rel || '.', langages: [], frameworks: [], commandes: {} };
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
  const gradle = !gradleParent && GRADLE.find(a);
  if (a('pom.xml') || gradle) {
    const source = a('pom.xml') ? 'pom.xml' : gradle;
    const texte = lire(path.join(abs, source));
    m.langages.push(/kotlin/i.test(texte) ? 'Kotlin' : 'Java');
    if (/org\.springframework\.boot/.test(texte)) m.frameworks.push('Spring Boot');
    if (/quarkus/i.test(texte)) m.frameworks.push('Quarkus');
    const o = source === 'pom.xml' ? (a('mvnw') ? './mvnw' : 'mvn') : (a('gradlew') ? './gradlew' : 'gradle');
    cmd('build', source === 'pom.xml' ? `${o} package` : `${o} build`, source);
    cmd('test', `${o} test`, source);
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
  return m.langages.length ? m : null;
}

export function scanner(racine) {
  const { dossiers, secrets, illisibles, indices } = parcourir(racine);
  const modules = dossiers.map((d) => analyserDossier(racine, d)).filter(Boolean);
  const commandes = {};
  for (const m of modules) {
    for (const [nom, c] of Object.entries(m.commandes)) {
      commandes[m.dossier === '.' ? nom : `${m.dossier}:${nom}`] = { ...c, dossier: m.dossier };
    }
  }
  const wf = path.join(racine, '.github/workflows');
  return {
    projet: path.basename(path.resolve(racine)),
    modules: modules.map(({ dossier, langages, frameworks, erreur }) => ({ dossier, langages, frameworks, ...(erreur && { erreur }) })),
    commandes,
    ci: [
      ...(interne(racine, '.github/workflows') && fs.statSync(wf, { throwIfNoEntry: false })?.isDirectory() ? fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => `.github/workflows/${f}`) : []),
      ...['.gitlab-ci.yml', 'Jenkinsfile', 'azure-pipelines.yml'].filter((f) => existe(racine, f)),
    ],
    secrets,
    illisibles,
    indices,
    fichiersIA: ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.claude/agents', '.github/agents', '.codex/agents', '.cursor/rules'].filter((f) => existe(racine, f)).map((f) => {
      const st = interne(racine, f) && fs.statSync(path.join(racine, f)); // un lien qui sort du projet n'est pas lu
      return st && st.isFile() ? { chemin: f, ko: Math.round(st.size / 1024), lignes: lire(path.join(racine, f)).split('\n').length } : { chemin: f };
    }),
    documentation: ['README.md', 'CONTRIBUTING.md', 'docs'].filter((f) => existe(racine, f)),
  };
}
