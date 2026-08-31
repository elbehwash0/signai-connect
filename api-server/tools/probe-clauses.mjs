/**
 * The multi-clause half of the grammar question, probed on its own.
 *
 *     node tools/probe-clauses.mjs
 *
 * Every sentence here has more than one clause, because that is where the two
 * modes were reported to converge. temperature is 0, so a mode pair that comes
 * back identical is a deterministic property of the prompt, not variance.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-clause-'));

const { translateToGloss, setVocabulary, glossStatus } = await import('../gloss.js');
setVocabulary(JSON.parse(
    fs.readFileSync(path.join(root, 'renderable-words.json'), 'utf-8')).words);
if (!glossStatus().enabled) { console.log('no key'); process.exit(1); }

const PACE_MS = Number(process.env.SIGNAI_PROBE_PACE_MS || 6000);
const pace = () => new Promise(r => setTimeout(r, PACE_MS));

const SENTENCES = [
    // conditional
    'If it rains tomorrow, we should stay home.',
    'If you finish your work early, you can come with us.',
    // cause
    'I am tired because I worked all night.',
    'She is not coming because she is sick.',
    // contrast
    'I wanted to help, but I was too busy.',
    // reported speech
    'He said he will call me later.',
    // relative clause
    'The book that you gave me is very good.',
    // the user's sentence
    'i hate that stupid cat i dont want her in my home anymore',
];

for (const sentence of SENTENCES) {
    console.log(`\n${'─'.repeat(72)}\n${sentence}`);
    const out = {};
    for (const grammar of ['english', 'asl']) {
        try {
            await pace();
            const r = await translateToGloss(sentence, { grammar });
            out[grammar] = r.words.join(' ');
            console.log(`  ${grammar.padEnd(7)} ${r.words.join(' · ')}`);
        } catch (e) {
            console.log(`  ${grammar.padEnd(7)} FAILED: ${e.message}`);
        }
    }
    if (out.english && out.asl) {
        console.log(`  ${'='.repeat(7)} ${out.english === out.asl ? '!! IDENTICAL' : 'differ'}`);
    }
}

fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
