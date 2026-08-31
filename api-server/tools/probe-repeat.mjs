/**
 * Is the same sentence in the same mode a stable answer?
 *
 *     node tools/probe-repeat.mjs "sentence" asl 5
 *
 * temperature is 0, so a varying answer cannot come from sampling. What can vary
 * is *which* model answered: MODEL_PREFERENCE is a ladder and a cooling id is
 * skipped, so two requests a minute apart can be served by different models with
 * different grasp of ASL structure. This prints the model beside each answer, so
 * "sometimes it comes back as English order" can be attributed or ruled out.
 *
 * A fresh cache directory per process is what makes each run reach the model.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-rep-'));

const { translateToGloss, setVocabulary, glossStatus } = await import('../gloss.js');
setVocabulary(JSON.parse(
    fs.readFileSync(path.join(root, 'renderable-words.json'), 'utf-8')).words);
if (!glossStatus().enabled) { console.log('no key'); process.exit(1); }

const sentence = process.argv[2] || 'If it rains tomorrow, we should stay home.';
const grammar = process.argv[3] || 'asl';
const n = Number(process.argv[4] || 3);
const pace = () => new Promise(r => setTimeout(r, Number(process.env.SIGNAI_PROBE_PACE_MS || 6000)));

console.log(`${grammar}  ${sentence}`);
for (let k = 0; k < n; k++) {
    // A trailing period count the normalizer strips would collide in the cache,
    // so the cache directory is re-rolled instead of the sentence being altered:
    // the thing under test is the answer to *this* sentence.
    fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
    fs.mkdirSync(process.env.GLOSS_CACHE_DIR, { recursive: true });
    await pace();
    try {
        const r = await translateToGloss(sentence, { grammar });
        console.log(`  ${String(r.model).padEnd(24)} ${r.words.join(' · ')}`);
    } catch (e) {
        console.log(`  ${'-'.padEnd(24)} FAILED: ${e.message}`);
    }
}
fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
