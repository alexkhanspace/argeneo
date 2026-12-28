// Capture d'écran d'une page de la pile de dev (Playwright préinstallé).
//   node scripts/shot.mjs --base http://127.0.0.1:5250 --path /recettes --out /tmp/recettes.png [--mobile] [--dark]
//        [--email a@b.c --password motdepasse123]   (connexion automatique ; crée le compte+foyer si aucun compte)
//        [--full] (page entière) [--wait 800] (ms après chargement) [--click "texte"] (clic avant capture)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const base = opt('base', 'http://127.0.0.1:5173');
const path = opt('path', '/');
const out = opt('out', '/tmp/shot.png');
const email = opt('email', 'demo@kourses.local');
const password = opt('password', 'motdepasse123');
const mobile = flag('mobile');

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: flag('dark') ? 'dark' : 'light',
  locale: 'fr-FR',
  timezoneId: 'Europe/Paris',
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

// Session : login API (le cookie est posé sur l'origine Vite grâce au proxy).
const status = await (await page.request.get(base + '/api/auth/status')).json();
if (!status.hasUsers) {
  await page.request.post(base + '/api/auth/register', { data: { email, password, displayName: 'Alex', householdName: 'Famille Démo' } });
} else {
  await page.request.post(base + '/api/auth/login', { data: { email, password } });
}
await page.goto(base + path, { waitUntil: 'networkidle' });
const click = opt('click');
if (click) { await page.getByText(click, { exact: false }).first().click(); await page.waitForTimeout(400); }
await page.waitForTimeout(Number(opt('wait', '700')));
await page.screenshot({ path: out, fullPage: flag('full') });
console.log('capture :', out);
if (errors.length) console.log('ERREURS NAVIGATEUR :\n' + errors.join('\n'));
await browser.close();
