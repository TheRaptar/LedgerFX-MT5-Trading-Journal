// Run after npm run build. Test-only policies must never be copied into production dist.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const src = resolve('dist');
const out = resolve('dist-staging');
if (!existsSync(resolve(src, 'index.html'))) throw new Error('Run npm run build first.');
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true });
const policies = resolve(out, '__staging');
mkdirSync(policies, { recursive: true });
for (const [file, title] of [['terms.html', 'Test terms'], ['privacy.html', 'Test privacy notice']]) {
  writeFileSync(resolve(policies, file), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>${title}</title></head><body><h1>${title}</h1><p>STAGING ONLY — synthetic policy for test accounts. Not the CurrencyFied production policy. Use test data only.</p></body></html>\n`);
}
console.log('Created isolated dist-staging; production dist was not changed.');
