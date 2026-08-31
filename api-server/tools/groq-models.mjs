/**
 * What models this Groq key actually has, and which one would gloss a sentence.
 *
 *   api-server> node tools/groq-models.mjs
 *
 * Why this exists. gloss.js asks for a short list of small fast models by name
 * fragment, and takes anything else the account reports as a ranked fallback. If
 * none of the wanted fragments match — because an id was retired, or the account
 * is on a different tier — nothing fails. The list is still non-empty, glossing
 * still "works", and every sentence is quietly being rewritten by whichever model
 * happened to sort first. That is how an agentic compound endpoint came to be
 * doing the translating: it answers in prose, with its reasoning left in, so the
 * gloss it returns parses sometimes and scrambles the word order the rest of the
 * time.
 *
 * It also prints the quieter version of that, which is the one worth watching for
 * now that the list is pinned: a ranked fallback sitting in the first few
 * positions. It answers only once everything above it is rate limited, so a bad
 * one gives a rare, unreproducible wrong translation rather than an obvious break.
 * Two text-to-speech models were 4th and 5th here before their vendor was added to
 * MODEL_EXCLUDE.
 *
 * The ranking is imported rather than reimplemented, so what this prints is what
 * the server will do. Nothing here is written anywhere and the key is never
 * printed — only whether one was found, and its last four characters, which is
 * enough to tell two keys apart.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rankModelIds, glossStatus } from '../gloss.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(HERE, '..', '.env');

/** The key, from the environment or from api-server/.env. Never printed. */
function readKey() {
    if (process.env.GROQ_API_KEY) return { key: process.env.GROQ_API_KEY, from: 'environment' };
    try {
        for (const line of fs.readFileSync(ENV_PATH, 'utf-8').split(/\r?\n/)) {
            const m = /^\s*GROQ_API_KEY\s*=\s*(.*)$/.exec(line);
            if (!m) continue;
            const value = m[1].trim().replace(/^["']|["']$/g, '');
            if (value) return { key: value, from: '.env' };
        }
    } catch { /* no file, or unreadable */ }
    return { key: '', from: null };
}

const { key, from } = readKey();
if (!key) {
    console.error('No GROQ_API_KEY found in the environment or api-server/.env.');
    console.error('Glossing runs on the offline rule engine without one — which is');
    console.error('exactly the "it takes no time, so it cannot be using the AI" case.');
    process.exit(1);
}
console.log(`key: found in ${from}, ending ...${key.slice(-4)}\n`);

const base = process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
let body;
try {
    const r = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
        console.error(`GET ${base}/models answered ${r.status}.`);
        if (r.status === 401) console.error('That is a rejected key — rotate it and update api-server/.env.');
        process.exit(1);
    }
    body = await r.json();
} catch (err) {
    console.error(`Could not reach Groq: ${err.message}`);
    process.exit(1);
}

const entries = (body.data || []).filter(m => m && typeof m.id === 'string');
const { ordered, matched, excluded } = rankModelIds(entries);
const wanted = glossStatus().wanted;

console.log(`${entries.length} ids reported, ${ordered.length} usable for glossing\n`);

console.log('wanted, in order (matched as substrings):');
for (const pref of wanted) {
    const hit = ordered.slice(0, matched).find(id => id === pref || id.includes(pref));
    console.log(`  ${hit ? 'ok    ' : 'MISSING'} ${pref}${hit && hit !== pref ? `  ->  ${hit}` : ''}`);
}

console.log(`\ntry order (first is what answers almost every sentence):`);
ordered.slice(0, 10).forEach((id, i) => {
    const why = i < matched ? 'wanted' : 'ranked fallback';
    console.log(`  ${String(i + 1).padStart(2)}. ${id}   [${why}]`);
});
if (ordered.length > 10) console.log(`  ... and ${ordered.length - 10} more`);

if (excluded.length) {
    console.log(`\nexcluded (${excluded.length}) — cannot chat, or answer the wrong shape:`);
    console.log('  ' + excluded.join('\n  '));
}

const retired = entries.filter(m => m.active === false).map(m => m.id);
if (retired.length) console.log(`\nlisted but inactive: ${retired.join(', ')}`);

console.log('');
if (matched === 0) {
    console.log('PROBLEM: none of the wanted models exist on this key, so every sentence');
    console.log('is being glossed by a fallback nobody chose. Pin the ones you want:');
    console.log(`  GROQ_MODELS=${ordered.slice(0, 3).join(',')}`);
    console.log('in api-server/.env, then restart the API server.');
    process.exit(2);
}
console.log(`Fine: ${matched} of ${wanted.length} wanted models are available, and`);
console.log(`"${ordered[0]}" will answer almost every sentence.`);

// The quieter version of the same hazard, and the one that actually shipped. With
// matched > 0 the line above is true and everything looks well, while an id nobody
// vetted sits a couple of rate-limit cool-downs away from answering. That is how
// two text-to-speech models came to be 4th and 5th in the try order.
const fallbacks = ordered.slice(matched);
if (fallbacks.length) {
    console.log('');
    console.log(`Note: ${fallbacks.length} model(s) are reachable that nobody asked for,`);
    console.log(`starting at position ${matched + 1}. They answer only when everything above`);
    console.log('them is rate limited, so a bad one is rare and hard to reproduce:');
    console.log('  ' + fallbacks.slice(0, 5).join('\n  '));
    console.log('If any of those should never gloss a sentence, add a word from its id to');
    console.log('MODEL_EXCLUDE in gloss.js rather than leaving it to the ranking.');
}
