/**
 * A read-only probe, not a test: asks the real model the same sentences in both
 * modes and prints what came back, so the ASL-structure complaint can be judged
 * against evidence rather than against the prompt as written.
 *
 *     SIGNAI_PROBE=1 node tools/probe-grammar.mjs
 *
 * Every sentence reaches the model — a fresh cache directory per run, for the
 * same reason glossLive.test.mjs uses one: a cache hit would answer from the
 * previous prompt, and the prompt is what is in question.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-probe-'));

const { translateToGloss, setVocabulary, glossStatus } = await import('../gloss.js');
setVocabulary(JSON.parse(
    fs.readFileSync(path.join(root, 'renderable-words.json'), 'utf-8')).words);

if (!glossStatus().enabled) {
    console.log('No key visible to gloss.js — nothing to ask.');
    process.exit(1);
}

const PACE_MS = Number(process.env.SIGNAI_PROBE_PACE_MS || 6000);
const pace = () => new Promise(r => setTimeout(r, PACE_MS));

// Graded by clause count and by how much restructuring ASL actually demands, so
// the output shows where the two modes stop differing rather than just whether
// they ever do.
const SENTENCES = [
    ['simple', 'I am going to the store tomorrow.'],
    ['simple', 'What is your name?'],
    ['medium', 'I do not like coffee in the morning.'],
    ['medium', 'Do you want to come with me to the shop tomorrow?'],
    ['complex', 'i hate that stupid cat i dont want her in my home anymore'],
    ['complex', 'My brother said he will help me move next week, but I do not believe him.'],
    ['complex', 'If it rains tomorrow, we should stay home and watch a movie instead.'],
    ['complex', 'She told me yesterday that she is not coming to the party because she is sick.'],
];

const only = process.argv[2];

for (const [band, sentence] of SENTENCES) {
    if (only && band !== only) continue;
    console.log(`\n${'─'.repeat(72)}\n${band.toUpperCase()}  ${sentence}`);
    const out = {};
    for (const grammar of ['english', 'asl']) {
        try {
            await pace();
            const r = await translateToGloss(sentence, { grammar });
            out[grammar] = r;
            console.log(`  ${grammar.padEnd(7)} meaning: ${r.meaning || '(none)'}`);
            console.log(`  ${' '.repeat(7)} gloss:   ${r.words.join(' · ')}`);
            if (r.skipped.length) {
                console.log(`  ${' '.repeat(7)} no sign: ${r.skipped.map(s => s.word).join(', ')}`);
            }
        } catch (e) {
            console.log(`  ${grammar.padEnd(7)} FAILED: ${e.message}`);
        }
    }
    if (out.english && out.asl) {
        const e = out.english.words.join(' ');
        const a = out.asl.words.join(' ');
        console.log(`  ${'verdict'.padEnd(7)} ${e === a ? '!! IDENTICAL' : 'differ'}`);
        // Same words, different order, is a real restructuring. Same order is the
        // complaint. Reported separately because "differ" alone hides the case
        // where ASL only dropped a word.
        const sameSet = [...new Set(out.english.words)].sort().join(' ')
            === [...new Set(out.asl.words)].sort().join(' ');
        if (e !== a) console.log(`  ${' '.repeat(7)} ${sameSet ? 'reordered, same words' : 'different words'}`);
    }
}

fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
