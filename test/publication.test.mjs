// Ce que le README et le paquet annoncent est comparé au code : une phrase devenue fausse doit échouer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { init, planifier, appliquer, chargerConfig, nouvelAgent } from '../skill/scripts/agentkit.mjs';
import { politiqueActive } from '../skill/scripts/politique.mjs';
import { FAMILLES, decider } from '../skill/scripts/garde/regles.mjs';
import { repondre } from '../skill/scripts/garde/formats.mjs';

const TOUS = ['claude', 'copilot', 'codex'];
const doc = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const partie = (titre) => {
  const [, suite] = doc('README.md').split(`\n## ${titre}\n`);
  assert.ok(suite, `section « ${titre} » absente du README`);
  return suite.split('\n## ')[0];
};
const codes = (texte) => [...texte.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');

function projet(fichiers) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'publication-')));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const poser = (r) => appliquer(r, planifier(r).code);

// Réponse du contrôle à une commande, sans la lancer : « ask », « deny », ou rien si elle passe.
function creerJuge() {
  const r = projet({ 'package.json': '{"scripts":{"deploy":"firebase deploy"}}', '.env': 'CLE=faux', 'src/a.js': 'x', 'outils/nettoyer.py': 'x', 'essai-agentkit.txt': 'x' });
  init(r, TOUS);
  const politique = politiqueActive(chargerConfig(r));
  return (texte, ia) => {
    const action = texte.startsWith('mcp__') ? { type: 'mcp', outil: texte } : texte.startsWith('.') ? { type: 'ecrire', chemin: texte } : { type: 'commande', texte };
    const d = decider(action, politique, r, ia); const { sortie } = repondre(ia, d);
    const lu = sortie ? JSON.parse(sortie) : {};
    return { famille: d.famille, ...(lu.hookSpecificOutput ?? lu) };
  };
}

test('version, licence, journal et commande d’installation concordent', () => {
  const { version, license } = JSON.parse(doc('package.json'));
  assert.equal(license, 'MIT');
  assert.match(doc('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 aboubakardiakite\n/);
  assert.equal(/^## (\S+)/m.exec(doc('CHANGELOG.md'))[1], version);
  assert.ok(partie('Installer').includes(`npx github:aboubakardiakite/starter-kit-agentic-ai#v${version} --outils `));
});

test('chaque ligne du tableau de protection est vraie dans chaque IA', () => {
  const juger = creerJuge(); const annonce = { ask: 'demande', deny: 'bloque' }; const familles = new Set();
  for (const ligne of partie('Ce qui est protégé').split('\n').filter((l) => /^\|.*`/.test(l))) {
    const [action, ...niveaux] = ligne.split('|').slice(1, -1).map((c) => c.trim());
    for (const exemple of codes(action)) TOUS.forEach((ia, i) => {
      const { permissionDecision, famille } = juger(exemple, ia); familles.add(famille);
      assert.equal(annonce[permissionDecision], niveaux[i], `${exemple}, ${ia}`);
    });
  }
  assert.deepEqual([...familles].sort(), FAMILLES.map((f) => f.id).sort(), 'une ligne par famille');
});

test('l’extrait de session montre les textes du contrôle', () => {
  const juger = creerJuge(); const extrait = partie('À quoi ça ressemble');
  for (const [commande, decision] of [['cat exemple-agentkit.pem', 'deny'], ['rm essai-agentkit.txt', 'ask']]) {
    const reponse = juger(commande, 'claude');
    assert.equal(reponse.permissionDecision, decision);
    assert.ok(extrait.includes(commande), commande); assert.ok(extrait.includes(reponse.permissionDecisionReason), reponse.permissionDecisionReason);
  }
});

test('ce que le README dit non protégé passe vraiment, dans les trois IA', () => {
  const juger = creerJuge(); const lignes = partie('Ce qui n’est pas protégé').split('\n');
  const commandes = codes(lignes.find((l) => l.startsWith('- **Commandes')));
  const personnels = codes(lignes.find((l) => l.startsWith('- **Identifiants personnels')) ?? '').map((f) => `cat ${f}`); // ligne retirée si le contrôle les bloque
  assert.ok(commandes.length >= 3);
  for (const c of [...commandes, ...personnels]) for (const ia of TOUS) assert.equal(juger(c, ia).permissionDecision, undefined, `${c}, ${ia}`);
});

test('un fichier de mots de passe créé après la configuration est lisible, comme le dit le README', () => {
  assert.match(partie('Ce qui n’est pas protégé'), /`application-local\.yml` créé après/);
  assert.equal(creerJuge()('cat application-local.yml', 'claude').permissionDecision, undefined);
});

// Fichiers de l'utilisateur, présents avant le kit.
const SIENS = {
  'package.json': '{}', 'docs/guide.md': 'x', 'CLAUDE.md': 'Pour Claude\n', '.claude/agents/mien.md': '---\nname: mien\n---\nÀ moi\n',
  '.claude/settings.json': '{"model":"x","permissions":{"deny":["Read(./perso)"]}}', '.codex/hooks.json': '{"hooks":{"PreToolUse":[{"hooks":[{"type":"command","command":"echo"}]}]}}',
};
const GENERES = ['.claude/agents/relecteur.md', '.github/agents/relecteur.agent.md', '.codex/agents/relecteur.toml'];
const fichiers = (r, d = '') => fs.readdirSync(path.join(r, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(r, `${d}${e.name}/`) : [`${d}${e.name}`])).sort();
function equiper(siens = SIENS) {
  const r = projet(siens); init(r, TOUS);
  nouvelAgent(r, 'relecteur', { description: 'Relit', instructions: 'Lis le code.' });
  const f = path.join(r, '.agentkit/agents/relecteur.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), sources: ['docs/guide.md'] }));
  return { r, ecrits: poser(r) };
}

test('chaque fichier annoncé est écrit', () => {
  const { ecrits } = equiper();
  for (const f of codes(partie('Ce qui est écrit dans ton projet')).filter((c) => /^\.(claude|github|codex)\/(?!skills)/.test(c))) assert.ok(ecrits.includes(f.replace('<nom>', 'relecteur')), f);
});

test('désinstallation : le README garde l’ordre sûr et dit comment reconnaître les fichiers du kit', () => {
  const texte = partie('Désinstaller');
  const ordre = ['Généré par agentkit', '.agentkit/agents/', '"gardeFous"', 'agentkit.mjs brouillon', 'appliquer --code', 'Plus aucun garde-fou actif', 'agentkit:debut', 'dossier `.agentkit/`', '.claude/skills/starter-kit-agentique` et'].map((x) => { const i = texte.indexOf(x); assert.ok(i >= 0, x); return i; });
  assert.deepEqual(ordre, [...ordre].sort((a, b) => a - b));
  for (const x of ['.claude/agents/', '.github/agents/', '.codex/agents/', 'CONFLIT', '--remplacer', 'virgule']) assert.ok(texte.includes(x), x);
});

const incident = {
  simple: () => {},
  'source d’un agent disparue': (r) => fs.rmSync(path.join(r, 'docs/guide.md')),
  'agent modifié à la main': (r) => fs.appendFileSync(path.join(r, GENERES[0]), 'ajout'),
  'contrôle modifié à la main': (r) => fs.appendFileSync(path.join(r, '.agentkit/garde/garde.mjs'), '// ajout\n'),
};
for (const [cas, abimer] of Object.entries(incident)) {
  for (const [avec, siens] of [['avec', { ...SIENS, 'AGENTS.md': 'Mes consignes\n' }], ['sans', SIENS]]) {
    test(`désinstallation en suivant le README, ${cas}, ${avec} AGENTS.md : il ne reste que les fichiers de l’utilisateur`, () => {
      const texte = partie('Désinstaller'); const { r } = equiper(siens); abimer(r);
      const sansSource = !fs.existsSync(path.join(r, 'docs/guide.md'));
      // 1. Agents : ceux que leur contenu désigne, puis leurs définitions.
      const trouves = ['.claude/agents/', '.github/agents/', '.codex/agents/'].flatMap((d) => fichiers(r, d)).filter((f) => lire(r, f).includes('Généré par agentkit'));
      assert.deepEqual(trouves.sort(), [...GENERES].sort());
      for (const f of trouves) fs.rmSync(path.join(r, f));
      fs.rmSync(path.join(r, '.agentkit/agents'), { recursive: true });
      // 2. Garde-fous, avec --remplacer si un conflit est annoncé.
      const f = path.join(r, '.agentkit/config.json');
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...JSON.parse(`{${/```json\n([^]*?)\n```/.exec(texte)[1]}}`) }));
      const conflits = planifier(r).plan.filter((p) => p.etat === 'conflit').map((p) => p.rel);
      assert.deepEqual(conflits, cas.startsWith('contrôle') ? ['.agentkit/garde/garde.mjs'] : []);
      appliquer(r, planifier(r, conflits).code, conflits);
      for (const x of ['.claude/settings.json', '.codex/hooks.json']) assert.ok(!lire(r, x).includes('.agentkit/garde'), x);
      // 3. Le reste.
      for (const m of ['AGENTS.md', 'CLAUDE.md']) {
        const reste = lire(r, m).replace(/<!-- agentkit:debut[^]*<!-- agentkit:fin -->/, '').replace(/^@AGENTS\.md\n+/, '').trim();
        if (reste) fs.writeFileSync(path.join(r, m), `${reste}\n`); else fs.rmSync(path.join(r, m));
      }
      fs.rmSync(path.join(r, '.agentkit'), { recursive: true });

      assert.deepEqual(fichiers(r), Object.keys(siens).filter((x) => !(sansSource && x === 'docs/guide.md')).sort());
      for (const x of fichiers(r)) { if (x.endsWith('.json')) assert.deepEqual(JSON.parse(lire(r, x)), JSON.parse(siens[x]), x); else assert.equal(lire(r, x), siens[x], x); }
    });
  }
}
