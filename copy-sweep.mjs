import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
await p.goto('http://localhost:4463/', { waitUntil: 'networkidle' });
const txt = async () => (await p.$$eval('small, p, b, h1, h2, h3, li', ns => ns.map(n => (n.textContent||'').trim()).filter(t => t.length > 12)));
console.log('--- LANDING');
for (const t of new Set(await txt())) console.log(' ·', t.slice(0, 170));
const rodge = await p.$('.rodgeChoice');
if (rodge) { await rodge.click(); await p.waitForTimeout(1200); console.log('--- AFTER "Build it with Rodge"'); for (const t of new Set(await txt())) console.log(' ·', t.slice(0, 170)); }
await b.close();
