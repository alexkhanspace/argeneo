// Résumé des appels à Gemini lus dans le journal du service (stdin, une ligne JSON pino par ligne).
// N'affiche que des étiquettes, des raisons d'échec et des nombres : aucune donnée du foyer.
import { createInterface } from 'node:readline';

const groups = new Map();
const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.includes('"gemini')) continue;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    continue;
  }
  if (typeof o.msg !== 'string' || !o.msg.startsWith('gemini')) continue;
  const label = typeof o.label === 'string' ? o.label.replace(/[^\w.-]/g, '') : '?';
  const kind = o.msg.includes('réponse reçue') ? 'OK' : o.msg.includes('échec') ? `ÉCHEC ${String(o.reason ?? '?').replace(/[^\w-]/g, '')}` : null;
  if (!kind) continue;
  const key = `${label} ${kind}`;
  const g = groups.get(key) ?? { n: 0, ms: [], thoughts: [] };
  g.n += 1;
  if (Number.isFinite(o.elapsedMs)) g.ms.push(o.elapsedMs);
  if (Number.isFinite(o.thoughtsTokens)) g.thoughts.push(o.thoughtsTokens);
  groups.set(key, g);
}
const avg = (a) => Math.round(a.reduce((s, x) => s + x, 0) / a.length);
if (!groups.size) console.log('Aucun appel à Gemini dans le journal récent.');
for (const [key, g] of [...groups.entries()].sort()) {
  const parts = [`${key} ×${g.n}`];
  if (g.ms.length) parts.push(`durée moy. ${(avg(g.ms) / 1000).toFixed(1)} s, max ${(Math.max(...g.ms) / 1000).toFixed(1)} s`);
  if (g.thoughts.length) parts.push(`réflexion moy. ${avg(g.thoughts)} jetons`);
  console.log(parts.join(' — '));
}
