// Parcours de bout en bout + captures de toutes les pages (pile de dev déjà démarrée).
//   node scripts/e2e-smoke.mjs --base http://127.0.0.1:5400 --out /tmp/kourses-e2e [--csv chemin/belfort_drive.csv]
// Crée un foyer neuf (base vide attendue), peuple les données par l'API, parcourt toutes les
// pages en mobile et desktop, relève les erreurs navigateur et les réponses HTTP >= 400.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const base = opt('base', 'http://127.0.0.1:5400');
const out = opt('out', '/tmp/kourses-e2e');
const csv = opt('csv', null);
fs.mkdirSync(out, { recursive: true });

const email = 'e2e@kourses.local';
const password = 'motdepasse123';
const report = { steps: [], errors: [], http: [] };
const step = (name, ok, detail = '') => { report.steps.push({ name, ok, detail }); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const req = ctx.request;

async function call(method, url, data, multipart) {
  const res = await req.fetch(base + '/api' + url, { method, data, multipart });
  let body = null;
  try { body = await res.json(); } catch { /* vide */ }
  if (res.status() >= 400) report.http.push(`${method} ${url} → ${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
  return { status: res.status(), body };
}

// --- Données -------------------------------------------------------------------------
const status = (await call('GET', '/auth/status')).body;
if (!status.hasUsers) {
  const r = await call('POST', '/auth/register', { email, password, displayName: 'Alex', householdName: 'Famille E2E' });
  step('Création du foyer', r.status === 201, `HTTP ${r.status}`);
} else {
  const r = await call('POST', '/auth/login', { email, password });
  step('Connexion', r.status === 200, `HTTP ${r.status}`);
}
const people = [
  { name: 'Alex', avatar: '🧑‍🍳', birthYear: 1988, sex: 'm', weightKg: 78, heightCm: 180, activityLevel: 'active' },
  { name: 'Sam', avatar: '👩', birthYear: 1990, sex: 'f', weightKg: 60, heightCm: 165, activityLevel: 'light', diets: ['sans_porc'] },
  { name: 'Léa', avatar: '👧', birthYear: 2017, sex: 'f', allergens: ['arachides'] },
];
const existing = (await call('GET', '/persons')).body ?? [];
if (!existing.length) for (const p of people) await call('POST', '/persons', p);
step('Personnes', ((await call('GET', '/persons')).body ?? []).length >= 3);
await call('PATCH', '/household', { weeklyBudgetCents: 15000, mealSlots: ['lunch', 'dinner'] });

if (csv && fs.existsSync(csv)) {
  const r = await call('POST', '/catalog/import', undefined, {
    source: 'drive',
    file: { name: path.basename(csv), mimeType: 'text/csv', buffer: fs.readFileSync(csv) },
  });
  step('Import catalogue', r.status === 202 || r.status === 409, `HTTP ${r.status}`);
  for (let i = 0; i < 60; i++) {
    const imps = (await call('GET', '/catalog/imports')).body ?? [];
    if (imps[0] && imps[0].status !== 'running') { step('Import terminé', imps[0].status === 'done', `${imps[0].rowsImported} lignes`); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
step('Pack frais', [200, 201].includes((await call('POST', '/catalog/fresh-pack')).status));
step('Pack de recettes', [200, 201].includes((await call('POST', '/recipes/starter-pack')).status));
const recipes = (await call('GET', '/recipes')).body ?? [];
step('Recettes listées', recipes.length >= 16, `${recipes.length}`);

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const gen = await call('POST', `/weeks/${today}/generate`, { instructions: 'rien de long en semaine' });
step('Génération de la semaine', gen.status === 200, `${gen.body?.generatedBy ?? ''} ${gen.body?.estimatedCostCents ?? ''}`);
const week = gen.body;
const meals = (week?.days ?? []).flatMap((d) => d.meals).filter((m) => m.recipe);
if (meals[0]) step('Repas cuisiné', (await call('POST', `/meals/${meals[0].id}/cooked`, { cooked: true })).status === 200);
if (meals[1]) step('Repas non cuisiné (annulé)', (await call('POST', `/meals/${meals[1].id}/skip`, { action: 'cancel', reason: 'pas eu le temps' })).status === 200);
if (meals[2]) step('Avis', (await call('POST', `/meals/${meals[2].id}/feedback`, { rating: 4 })).status === 200);
const persons = (await call('GET', '/persons')).body ?? [];
const lea = persons.find((p) => p.name === 'Léa');
if (lea && week) step('Absence', [200, 201].includes((await call('POST', '/absences', { personIds: [lea.id], startDate: week.days[3].date, endDate: week.days[3].date, slots: ['dinner'] })).status));

const list = await call('POST', `/shopping/lists/from-week/${today}`, {});
step('Liste de courses générée', list.status === 200, `${list.body?.items?.length ?? 0} articles, ${list.body?.estimatedCents ?? 0} c`);
if (list.body?.id) {
  step('Article non alimentaire', [200, 201].includes((await call('POST', `/shopping/lists/${list.body.id}/items`, { label: 'Papier toilette', isFood: false })).status));
  const first = list.body.items?.[0];
  if (first) step('Cocher un article', (await call('PATCH', `/shopping/items/${first.id}`, { checked: true })).status === 200);
  step('Signaler un manque', [200, 201].includes((await call('POST', '/shopping/missing', { label: 'beurre' })).status));
}
const parsed = await call('POST', '/pantry/parse', { text: 'yaourts le 5, poulet demain, jambon jeudi' });
step('Placard : dictée (texte)', parsed.status === 200, `${parsed.body?.items?.length ?? 0} articles`);
if (parsed.body?.items?.length) step('Placard : ajout en lot', [200, 201].includes((await call('POST', '/pantry/bulk', { items: parsed.body.items })).status));
const voice = await call('POST', '/voice/interpret', { text: 'il manque du lait et ajoute du liquide vaisselle', context: { page: 'shopping', today } });
step('Voix (texte)', voice.status === 200, `${voice.body?.actions?.length ?? 0} action(s)`);
step('Mémoire : fait', [200, 201].includes((await call('POST', '/memory/facts', { text: 'Léa adore les pâtes', category: 'preference' })).status));
step('Statistiques', (await call('GET', '/stats')).status === 200);
step('Historique', (await call('GET', '/history')).status === 200);

// --- Pages ----------------------------------------------------------------------------
const pages = ['/', '/semaine', '/recettes', recipes[0] ? `/recettes/${recipes[0].id}` : null, '/recettes/nouvelle', '/courses', '/placard', '/foyer', '/memoire', '/historique', '/catalogue', '/reglages']
  .filter(Boolean);
for (const [label, viewport] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]]) {
  const page = await ctx.newPage();
  await page.setViewportSize(viewport);
  const errs = [];
  page.on('pageerror', (e) => errs.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/scainfo|openfoodfacts|ERR_TUNNEL|ERR_CONNECTION|Failed to load resource/.test(m.text())) errs.push(`console ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) errs.push(`HTTP ${r.status()} ${r.url().replace(base, '')}`); });
  for (const p of pages) {
    errs.length = 0;
    await page.goto(base + p, { waitUntil: 'networkidle' }).catch((e) => errs.push('goto ' + e.message));
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const file = path.join(out, `${label}${p.replace(/\//g, '_') || '_home'}.png`);
    await page.screenshot({ path: file, fullPage: label === 'mobile' });
    if (overflow > 1) errs.push(`débordement horizontal ${overflow}px`);
    if (errs.length) report.errors.push({ page: p, viewport: label, errs: [...errs] });
    step(`Page ${p} (${label})`, errs.length === 0, errs.slice(0, 3).join(' | '));
  }
  await page.close();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
const failed = report.steps.filter((s) => !s.ok).length;
console.log(`\n${report.steps.length - failed}/${report.steps.length} étapes OK ; ${report.http.length} réponses HTTP >= 400 (API) ; rapport : ${path.join(out, 'report.json')}`);
await browser.close();
process.exit(failed ? 1 : 0);
