#!/usr/bin/env node
/**
 * Sürüm bilgisi denetleyicisi (CI ve Release kapısı)
 *
 * Neden var?
 * Sürüm yükseltilirken README, kılavuz ya da sürüm notu eski kalabiliyor. Bu betik manifest.json
 * sürümünü esas alır ve sürümün geçtiği her yerin aynı olduğunu doğrular. Etiketle çalışınca
 * (Release) etiketin de bu sürümle eşleşmesini ister.
 */

import fs from 'node:fs';

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const versionOf = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).version;

const version = versionOf('apps/extension/public/manifest.json');
const tag = `v${version}`;
const zip = `qa-copilot-extension-${tag}.zip`;
const notesFile = `docs/surum-notlari/${tag}.md`;
const errors = [];

const packageVersion = versionOf('apps/extension/package.json');
if (packageVersion !== version) {
  errors.push(`apps/extension/package.json sürümü ${packageVersion}, manifest.json sürümü ${version}. İkisi aynı olmalı.`);
}

const notes = read(notesFile);
if (!notes) {
  errors.push(`${notesFile} yok. Kullanıcıya dönük sürüm notunu yaz.`);
} else {
  if (!notes.startsWith(`## ${tag} ile gelenler`)) errors.push(`${notesFile} "## ${tag} ile gelenler" başlığıyla başlamalı.`);
  if (!notes.includes(zip)) errors.push(`${notesFile} kurulum bölümünde ${zip} geçmeli.`);
}

// Satırda sürümden sonra bir cümle de istenir: README yalnızca numara değil, yenilik de söyler.
const readmeLine = read('README.md').split('\n').find((line) => line.startsWith('**Son sürüm:'));
const readmeStart = `**Son sürüm: [${tag}](${notesFile}).** `;
if (!readmeLine?.startsWith(readmeStart) || !/\p{L}{3}/u.test(readmeLine.slice(readmeStart.length))) {
  errors.push(`README.md "Durum" bölümünde "${readmeStart}<bu sürümün öne çıkan yeniliği>" satırı olmalı.`);
}

const guideZips = read('docs/kullanim-kilavuzu.md').match(/qa-copilot-extension-v\d+\.\d+\.\d+\.zip/g) ?? [];
if (guideZips.length === 0 || guideZips.some((name) => name !== zip)) {
  errors.push(`docs/kullanim-kilavuzu.md indirme adımında ${zip} yazmalı.`);
}

if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) {
  errors.push(`Etiket (${process.env.GITHUB_REF_NAME}) eklenti sürümüyle (${tag}) uyuşmuyor.`);
}

if (errors.length > 0) {
  console.error(`Sürüm bilgisi eksik ya da eski (${tag}):`);
  errors.forEach((error) => console.error(`  - ${error}`));
  process.exit(1);
}
console.log(`Sürüm bilgisi tutarlı: ${tag}`);
