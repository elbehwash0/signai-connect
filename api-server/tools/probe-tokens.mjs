/**
 * Which layer produced a wrong word: the model, or the local resolver.
 *
 *     node tools/probe-tokens.mjs
 *
 * The probes beside this one show the finished gloss, which cannot tell you
 * whether "too" became "also" because the model said so or because the resolver
 * reached for a variant. Every token carries `from` (the word the model sent),
 * `gloss` (what will be signed) and `via` (the rung of the ladder that decided
 * it), so a mismatch with via != 'exact' is the resolver's doing and a mismatch
 * at 'exact' is the model's.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-tok-'));

const { translateToGloss, setVocabulary, glossStatus } = await import('../gloss.js');
setVocabulary(JSON.parse(
    fs.readFileSync(path.join(root, 'renderable-words.json'), 'utf-8')).words);
if (!glossStatus().enabled) { console.log('no key'); process.exit(1); }

const pace = () => new Promise(r => setTimeout(r, Number(process.env.SIGNAI_PROBE_PACE_MS || 6000)));

const CASES = [
    ['I wanted to help, but I was too busy.', 'asl'],
    ['I wanted to help, but I was too busy.', 'english'],
    ['i hate that stupid cat i dont want her in my home anymore', 'asl'],
    ['He said he will call me later.', 'asl'],
    ['The book that you gave me is very good.', 'english'],
];

for (const [sentence, grammar] of CASES) {
    await pace();
    console.log(`\n${'─'.repeat(72)}\n${grammar}  ${sentence}`);
    try {
        const r = await translateToGloss(sentence, { grammar });
        console.log(`  meaning: ${r.meaning}`);
        for (const t of r.tokens) {
            const moved = String(t.from || '').toLowerCase() !== String(t.gloss || '').toLowerCase();
            console.log(`   ${moved ? '*' : ' '} ${String(t.from).padEnd(12)} -> ${String(t.gloss).padEnd(12)} [${t.kind}/${t.via}]`);
        }
        if (r.skipped.length) console.log(`  skipped: ${r.skipped.map(s => s.word).join(', ')}`);
    } catch (e) {
        console.log(`  FAILED: ${e.message}`);
    }
}

fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
