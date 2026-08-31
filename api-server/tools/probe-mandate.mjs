/**
 * The reported sentences, both modes, with the meaning-preservation verdict.
 *
 *     node tools/probe-mandate.mjs [asl|english]
 *
 * The probes beside this one print a gloss and leave the judging to a reader. This
 * one states the property that is actually in question: which meaning-bearing words
 * of the input did not survive into the gloss, and — separately — which survived the
 * gloss but have no sign. Those are two different bugs with two different owners, and
 * a printed gloss cannot tell them apart, which is how a data gap kept being read as
 * a translation error.
 *
 * A fresh cache directory per run: a hit would answer from whatever prompt was
 * current when it was written, and the prompt is usually what is being judged.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-mandate-'));

const gloss = await import('../gloss.js');
const { translateToGloss, setVocabulary, glossStatus, __internals } = gloss;
setVocabulary(JSON.parse(
    fs.readFileSync(path.join(root, 'renderable-words.json'), 'utf-8')).words);
if (!glossStatus().enabled) { console.log('no key visible to gloss.js'); process.exit(1); }

const PACE_MS = Number(process.env.SIGNAI_PROBE_PACE_MS || 5000);
const pace = () => new Promise(r => setTimeout(r, PACE_MS));

const SENTENCES = [
    // The two the user quoted as wrong, in the mode each was wrong in.
    'I was going to go shopping, but my friend called and asked me to stay home.',
    'I hate that stupid cat. I don\'t want her in my home anymore.',
    // The five named clause types.
    'If it rains tomorrow, we should stay home.',
    'I am tired because I worked all night.',
    'I wanted to help, but I was too busy.',
    'He said he will call me later.',
    'When I finish my homework, I will go outside.',
    // Broader coverage: irregulars, homographs, pronouns, requests, questions.
    'I saw my friend yesterday and she gave me a book.',
    'He took my pen and left the room.',
    'Please ask him to call me tomorrow.',
    'Where did you go last night?',
    'She told me she is not coming because she is sick.',
];

const only = process.argv[2];

for (const sentence of SENTENCES) {
    console.log(`\n${'═'.repeat(74)}\n${sentence}`);
    for (const grammar of ['english', 'asl']) {
        if (only && only !== grammar) continue;
        try {
            await pace();
            const r = await translateToGloss(sentence, { grammar });
            const audit = __internals.auditMeaning
                ? __internals.auditMeaning(sentence, r)
                : null;
            console.log(`  ${grammar.padEnd(7)} ${r.words.join(' · ')}`);
            console.log(`  ${' '.repeat(7)} meaning: ${r.meaning || '(none)'}`);
            if (r.skipped.length) {
                console.log(`  ${' '.repeat(7)} NO SIGN (data gap):  ${r.skipped.map(s => s.word).join(', ')}`);
            }
            if (audit && audit.dropped.length) {
                console.log(`  ${' '.repeat(7)} DROPPED (ai lost it): ${audit.dropped.join(', ')}`);
            }
            const restored = r.tokens.filter(t => t.via === 'restored').map(t => t.gloss);
            if (restored.length) {
                console.log(`  ${' '.repeat(7)} restored locally:    ${restored.join(', ')}`);
            }
        } catch (e) {
            console.log(`  ${grammar.padEnd(7)} FAILED: ${e.message}`);
        }
    }
}

fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
