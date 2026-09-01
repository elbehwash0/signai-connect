/* ═══════════════════════════════════════════════════════
   Sentence → ASL gloss
   ═══════════════════════════════════════════════════════
   Turns a whole sentence into an ordered list of glosses the animator can sign,
   instead of animating the input word by word in the order it was typed.

   Why this exists
   ───────────────
   ASL is not English with different vocabulary. "Are you going to the store
   tomorrow?" signs as TOMORROW YOU GO STORE YOU — time first, no copula, no
   article, question word last. Feeding the raw words to the animator produced a
   sequence that was individually correct and collectively meaningless, and it
   burned clip time on words ASL has no sign for at all ("are", "to", "the").

   How
   ───
   One Groq chat completion, JSON mode, temperature 0. The model does the part
   that needs language knowledge — reorder, drop function words, lemmatize,
   translate Arabic input, and offer simpler alternatives for words it thinks are
   rare. It is NOT trusted to know what we can render: every gloss it returns is
   checked against the local vocabulary here, and that check is authoritative.
   A gloss we cannot sign falls to its alternatives, then to local lemma rules,
   then out as a caption-only token.

   Speed, and what it is traded against
   ────────────────────────────────────
   The call sits directly in the translation path, so it is bounded on every
   axis that costs nothing. Repeat sentences never reach the network (memory LRU
   in front of a disk cache). Literal lookups and one-or-two-word inputs that are
   already signable skip the model entirely. The request carries a ~250-token
   static system prompt rather than the 2001-word vocabulary — sending the
   vocabulary would cost ~3.5k tokens a call and blow the free tier's per-minute
   token budget after three sentences.

   What it is NOT bounded by is a deadline short enough to lose an answer. It used
   to be: 2.6 s per attempt, 5.2 s overall, and a 700 ms grace window in the
   endpoint above that signed the sentence as typed if the gloss had not landed. A
   real round trip here is 707 ms at best and 2.4-5.0 s typically, so the common
   case was the sentence being signed in English word order while the model's
   answer arrived too late to use — and the second play of the same sentence,
   reading that answer from cache, came out different. One sentence, two orders,
   depending on timing.

   So the trade is now explicit and it goes the other way: correctness first. Every
   sentence is glossed by a model, every model is tried twice, and if none of them
   answers the request fails with a 503 the user can retry. There is no silent
   downgrade — the offline rule engine is still in this file, but only reachable
   with no API key at all or an explicit SIGNAI_GLOSS_ALLOW_RULES=1. The cost of
   that honesty is a first play that can take several seconds, which is why
   translateToGloss reports its stages to the progress pill.
   ═══════════════════════════════════════════════════════ */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { normalizeSentence } from './cacheKeys.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ═══════════════════════════════════════════════════════
// .env
//
// Read by hand rather than adding dotenv. The api-server has exactly two
// dependencies and the key is one line of KEY=VALUE; a new package in the
// install path is a worse trade than fifteen lines here.
// ═══════════════════════════════════════════════════════
function loadEnvFile(file) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf-8');
    } catch {
        return;
    }
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();
        // Quotes are stripped so a key with trailing spaces can be written safely.
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        // A real environment variable always wins over the file.
        if (process.env[key] === undefined) process.env[key] = value;
    }
}

loadEnvFile(path.join(__dirname, '.env'));
loadEnvFile(path.join(__dirname, '..', '.env'));

// ═══════════════════════════════════════════════════════
// Configuration
// ═══════════════════════════════════════════════════════
const GROQ_BASE = process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
const GROQ_KEY = process.env.GROQ_API_KEY || '';

/**
 * Candidate models, fastest first.
 *
 * Groq renames and retires model ids, so these are matched as substrings
 * against whatever /models actually reports rather than being requested blind —
 * a hardcoded id that has been retired costs a round trip and a 404 before the
 * fallback runs. Small models come first deliberately: this task is a short
 * structured rewrite, not reasoning, and a small model answers in a few hundred
 * milliseconds where a 70B takes ~1s of time-to-first-token alone. Stepping
 * down the list one at a time also spreads the free tier's per-model request
 * budget instead of exhausting one model's quota.
 *
 * Override with GROQ_MODELS=id1,id2,... to pin exact ids.
 *
 * Written as *fragments*, not full ids, because the substring match is the whole
 * point: Groq retires and renames ids faster than this file is edited, and an
 * entry that no longer matches anything is not an error — it silently hands the
 * choice to the ranked tail. `tools/groq-models.mjs` prints what a key actually
 * has, and glossStatus reports how many of these were found.
 *
 * The order below was set against a real account (2026-08-29) rather than from
 * memory of Groq's catalogue, because guessing is how this went wrong: five of the
 * seven fragments here previously matched nothing at all, so *every* sentence was
 * glossed by whatever the tail sorted first. Present on that account: gpt-oss-20b,
 * gpt-oss-120b, qwen3.8-27b, qwen3.6-27b, allam-2-7b.
 *
 * Both gpt-oss models lead because they are mixture-of-experts — a fraction of
 * their parameters run per token, so the 120B is still quick — and because they
 * honour `response_format: json_object`, which is what keeps the parse at the
 * bottom of this file safe. 120B leads 20B on measurement: over three runs each,
 * 707/849/938 ms against 916/1090/994 ms, and its glosses were consistently the
 * better of the two on misspelled and chat-speak input. allam-2-7b is smaller and
 * Arabic-first, which suits this app's other input language, but it is last of the
 * present ids precisely because strict-JSON support is the uncertain part.
 *
 * `8b-instant` and `llama-3.3-70b` are absent from that account and kept anyway.
 * A fragment that matches nothing now costs nothing and is reported by
 * `preferredMatched` rather than hidden. They sit *after* the present ids rather
 * than before them: this layer is now correctness-first, and a small non-reasoning
 * model appearing on the account should not silently displace the model that was
 * measured to gloss best.
 */
const MODEL_PREFERENCE = (process.env.GROQ_MODELS || [
    'gpt-oss-120b',        // ~5B active of 120B: the best gloss on this account
    'gpt-oss-20b',         // ~3.6B active of 20B: nearly as good, marginally faster
    'qwen3.8-27b',
    'qwen3.6-27b',
    'allam-2-7b',          // Arabic-first; see above on strict JSON
    '8b-instant',          // absent from this account; see below
    'llama-3.3-70b',
].join(','))
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

/**
 * Ids that answer /models but must never be asked to gloss a sentence.
 *
 * `compound` is the one that mattered. Groq's compound endpoints are an agentic
 * system rather than a chat model: they decide to call tools, may search the web,
 * and answer in prose with their reasoning left in. Asked for a strict JSON gloss
 * one returns something that parses sometimes and reorders the sentence the rest
 * of the time — which is exactly the reported "the translator messes up the word
 * order, and the same phrase translates differently when I try it again".
 *
 * It was never chosen on purpose. Only two of the ids this file asked for existed
 * on the account, and before the ranking below the "anything else" tail was
 * appended in Groq's own order, which put compound-mini first.
 *
 * `orpheus`/`canopylabs` were found the same way and are the reason this list is
 * not just `compound`: the account carries canopylabs/orpheus-arabic-saudi and
 * orpheus-v1-english, which are speech-generation models whose ids say nothing
 * about audio at all. They sorted fourth and fifth in the usable tail — reachable
 * on any request where both gpt-oss models were cooling off. Matching by vendor as
 * well as by family, because a speech model named after something else is exactly
 * the case that got through the first time.
 */
const MODEL_EXCLUDE =
    /whisper|tts|guard|compound|embed|rerank|vision|moderation|playai|image|audio|ocr|orpheus|canopylabs|speech|voice|sonic/i;

/**
 * Where an id nobody has heard of goes in the tail. Lower sorts earlier.
 *
 * The tail exists so a newly released fast model is still reachable without a
 * code change. "Reachable" must not mean "tried first, in whatever order the API
 * happened to list it" — that is how an agentic endpoint came to be doing the
 * glossing for weeks. Small instruction-tuned models are what this task wants: it
 * is a short structured rewrite, and a reasoning model spends the whole attempt
 * budget on a thinking preamble before the JSON.
 */
function tailRank(id) {
    let score = 50;
    if (/instant|mini|small|lite|flash|[^0-9](8|9)b\b/i.test(id)) score -= 20;
    if (/instruct|-it$|-it-|chat/i.test(id)) score -= 5;
    if (/think|reason|r1\b|qwq|preview|experimental/i.test(id)) score += 25;
    if (/70b|120b|405b|large|maverick|scout/i.test(id)) score += 15;
    const billions = /(\d{2,3})b\b/i.exec(id);
    if (billions) score += Math.min(20, Number(billions[1]) / 10);
    return score;
}

/**
 * Hard deadline for one model attempt.
 *
 * 12 s, not the 2.6 s this was. A real Groq round trip from here measures 707 ms at
 * best and 2.4-5.0 s typically, so the old ceiling was cutting off answers that were
 * on their way — and every cut-off answer stepped down to a worse model or to the
 * rule engine. There is no longer anything worse to step down to, so the only thing
 * a tight timeout can buy is a wrong gloss.
 */
const ATTEMPT_TIMEOUT_MS = Number(process.env.GROQ_TIMEOUT_MS) || 12_000;
/**
 * Whole-call budget across all attempts, so a sentence can never hang.
 *
 * 40 s. Generous on purpose: this is the ceiling on how long a *first* play of a new
 * sentence can take, and the progress pill now shows which model attempt is in
 * flight, so the wait reads as work. Every later play of the same sentence is a
 * cache hit and pays none of it.
 */
const TOTAL_BUDGET_MS = Number(process.env.GROQ_BUDGET_MS) || 40_000;
/**
 * Bumped when the prompt or the parsing changes, to retire cached glosses.
 *
 * 3: a prompt change. Version 2's rule 3 named the words to drop — a, an, the, is,
 * do, does, did, of, to — and the model obeyed it, which is why "on", "in", "its"
 * and "doing" vanished from sentences that had clips for them on disk. Version 3
 * hands that judgement to the model per sentence and asks it for the meaning of the
 * input first. Every gloss cached under 2 was thinned by the old rule, so bumping
 * retires them rather than serving them forever.
 *
 * 4: rule 9, against substituting an associated concept for a word and against
 * working word by word. "How to go to the mosque?" came back as PRAY TO GO HOW:
 * the sentence is about a place, and it was answered with an activity that place
 * is associated with. A gloss cached under 3 can still contain that, and there is
 * no way to tell which ones do, so they are re-earned.
 *
 * 5: multi-clause sentences. Both prompts now say that a clause is a unit and must
 * not be interleaved or merged with the next one; the ASL prompt states the clause
 * order for conditions, causes, contrasts, time clauses, reported speech and
 * requests, that a possessive precedes its noun (HOME MY was reported), and that a
 * subject pronoun is not repeated inside a clause (the same report had two i's).
 * The English prompt gained the rule that an auxiliary is not a content word — WAS
 * was being glossed as HAPPEN — and that a pronoun stays a pronoun rather than
 * becoming "that man". And the contract's "Keep it under 14 glosses" is gone: the
 * reported cat sentence came back as exactly 14 tokens with its second clause
 * mangled, which is the cap doing precisely what a cap does. Every gloss cached
 * under 4 was earned under that cap, so they are retired.
 *
 * The grammar mode is NOT in this number. It is a separate segment of the key
 * (see `cacheKey`), so the two modes coexist rather than evicting each other.
 */
const PROMPT_VERSION = 5;

const CACHE_DIR = process.env.GLOSS_CACHE_DIR || path.join(__dirname, '.cache', 'gloss');
const MEM_CACHE_MAX = 400;
/**
 * Whether the offline rule engine may answer at all. Off.
 *
 * It used to be the last line of every request: when Groq failed, `ruleGloss`
 * reordered the words by hand, `DROP` thinned them against a fixed list, and the
 * result was returned as though it were a gloss. Nothing told the user, and the
 * counters recorded it as `rules` where nobody was looking. That is the reported
 * "sometimes words do be translated and then I try again it's not translated
 * anymore" — two requests for one sentence, answered by two different engines.
 *
 * So a failed gloss is now a failed request: `translateToGloss` throws, the endpoint
 * answers 503, and the user gets a retry instead of a wrong animation. `ruleGloss`
 * and `DROP` stay in the file behind this flag because they are the only thing that
 * works with no key and no network, and someone running this offline should be able
 * to choose that explicitly.
 *
 * With no key at all the flag is irrelevant — there is nothing to fail over *from*,
 * so the rules run regardless and the source is reported as `rules-nokey`.
 */
const ALLOW_RULES = process.env.SIGNAI_GLOSS_ALLOW_RULES === '1';

// ═══════════════════════════════════════════════════════
// Vocabulary index
//
// The authority on what can be signed. Built from the same renderable-words
// export the /api/available-words endpoint serves, so "signable" here means
// exactly what the UI already tells the user is available.
// ═══════════════════════════════════════════════════════
let vocabIndex = null;

/**
 * @param {{english:string, tier:string, arabic?:string[]}[]} entries
 */
export function setVocabulary(entries) {
    const byWord = new Map();
    const arabicToEnglish = new Map();
    for (const e of entries || []) {
        const w = String(e.english || '').trim().toLowerCase();
        if (!w) continue;
        byWord.set(w, { tier: e.tier || 'fetch', arabic: (e.arabic || [])[0] || '' });
        for (const ar of e.arabic || []) {
            const key = normalizeArabic(String(ar).trim());
            if (key && !arabicToEnglish.has(key)) arabicToEnglish.set(key, w);
        }
    }
    // Not part of the cache key anymore: a single global version meant one
    // acquired word retired every gloss ever cached. outdatedByVocabulary does it
    // per entry instead. Kept because it is a cheap fingerprint for health checks.
    const version = crypto
        .createHash('md5')
        .update(`${byWord.size}:${[...byWord.keys()].slice(0, 64).join(',')}`)
        .digest('hex')
        .slice(0, 8);
    vocabIndex = { byWord, arabicToEnglish, version, size: byWord.size };
    return vocabIndex;
}

/** True when the animator has, or can fetch, a clip for this exact word. */
function known(word) {
    return !!(vocabIndex && vocabIndex.byWord.has(word));
}

/**
 * True when this word on its own resolves to something signable — verbatim, as a
 * base form, or through the Arabic side of the dictionary.
 *
 * Narrower than resolveGloss on purpose: no chat-speak, no sign variants, no
 * model-supplied alternatives. This decides whether a one- or two-word input can
 * skip the model entirely, and the fewer things that can be true here, the smaller
 * the set of inputs that quietly bypass the AI.
 */
function signableAlone(word) {
    if (known(word)) return true;
    if (ARABIC_RE.test(word)) {
        const en = vocabIndex && vocabIndex.arabicToEnglish.get(normalizeArabic(word));
        if (en && known(en)) return true;
    }
    return lemmaCandidates(word).some(known);
}

function arabicFor(word) {
    const hit = vocabIndex && vocabIndex.byWord.get(word);
    return hit ? hit.arabic : '';
}

// ═══════════════════════════════════════════════════════
// Text normalisation
// ═══════════════════════════════════════════════════════
/** Same folding the animator's Arabic lookup uses, so keys agree end to end. */
export function normalizeArabic(text) {
    return String(text)
        .replace(/[\u0617-\u061A\u064B-\u0652]/g, '')  // diacritics
        .replace(/[\u0623\u0625\u0622]/g, '\u0627')            // alef forms
        .replace(/\u0649/g, '\u064A');                       // alef maqsura
}

/**
 * Cache-key form: case, punctuation and spacing folded away.
 *
 * Imported from cacheKeys.js rather than defined here, because the plan pointer
 * over in server.js keys on the typed sentence and has to fold it exactly as
 * this cache does. Two implementations would eventually disagree about which
 * sentences are the same sentence, and the symptom would be a pointer aimed at
 * an animation for a different gloss. normalizeArabic above is the definition
 * that copy was lifted from; a check pins the two together.
 */

function tokenize(text) {
    const t = normalizeSentence(text);
    return t ? t.split(' ') : [];
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F]/;

// ═══════════════════════════════════════════════════════
// Offline rule engine
//
// Answers when there is no key, no network, or the budget ran out. It is not a
// grammar — it is the three transformations that account for most of the
// difference between English word order and ASL gloss order, and it is much
// better than signing the sentence exactly as typed.
// ═══════════════════════════════════════════════════════

/** Words ASL has no sign for in running text; signing them wastes clip time. */
const DROP = new Set([
    'a', 'an', 'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
    'do', 'does', 'did', 'of', 'to', 'at', 'as', 'that', 'this', 'these',
    'those', 'there', 'it', 'its', 'so', 'just', 'very', 'really', 'some',
    'any', 'and', 'or', 'but', 'because', 'than', 'then', 'about',
]);

/** ASL puts the time frame first: TOMORROW I GO, never I GO TOMORROW. */
const TIME_FIRST = new Set([
    'yesterday', 'today', 'tomorrow', 'now', 'later', 'tonight', 'morning',
    'afternoon', 'evening', 'night', 'week', 'month', 'year', 'always',
    'never', 'sometimes', 'often', 'soon', 'already', 'finish', 'before',
    'after', 'yesterday.', 'last', 'next',
]);

/** Wh-signs go last in an ASL question: YOU NAME WHAT. */
const WH_LAST = new Set(['what', 'who', 'where', 'when', 'why', 'how', 'which', 'whose']);

/**
 * Informal spellings, expanded on the way *in* — never on the way out.
 *
 * The user's own failing sentence was "hi i am going for shoping wanna come with
 * me?", and two of its words were reported as having no sign. 'wanna' is not in
 * the vocabulary and no suffix rule reaches 'want' from it; 'hi' is not there
 * either, only 'hello'. Neither is a gap in the dataset — they are gaps in
 * spelling, and this is the cheapest place to close them.
 *
 * Why input only. 'u' is in the vocabulary: it is the fingerspelled letter U. So
 * `known('u')` is true, and resolveGloss's exact-match step answers with the
 * letter before anything else runs. That is right when the *model* returns U as a
 * gloss — it was asked for ASL glosses and means the letter — and wrong when a
 * *person* types "r u coming", where they mean YOU. Expanding here, before the
 * sentence reaches either Groq or the rule engine, gives both readings their own
 * path: typed 'u' becomes 'you', a gloss of 'U' stays the letter. That is the
 * distinction in the requirement, "sometimes u is mapped into the letter u itself
 * … depends on the output of the online ai/nlp".
 *
 * Expansions may be several words. The extra words are ordinary English that the
 * rest of the pipeline already handles: 'to' and 'do' are in DROP, so
 * "wanna" -> "want to" signs as WANT, and "dont know" -> "do not know" as NOT
 * KNOW.
 *
 * One rule keeps this list out of trouble: **no single letters except 'u'.**
 * Every letter of the alphabet is a sign in its own right, so expanding a typed
 * 'r' or 'k' destroys a fingerspelling the user may have meant and there is no
 * way to recover it downstream. 'u' is the exception because the requirement
 * names it. For the same reason 'ill' and 'id' are absent: "ill be there" and "i
 * am ill" cannot both be right, and guessing wrong replaces a sign with two
 * unrelated ones. 'ill' is handled in SIGN_VARIANTS instead, where it only fires
 * if the vocabulary has no sign of its own for it.
 *
 * The one deliberate guess is "'d". It is WOULD in "I'd go" and HAD in "I'd
 * gone", and nothing at this layer can tell the two apart, so it expands to
 * 'would' — the commoner reading, and the one the requirement names first ("'d
 * and would and had"). "I'd gone" therefore signs WOULD GO, which is wrong in a
 * way a viewer can follow; the alternative on offer is the behaviour it replaces,
 * where the auxiliary vanished without trace.
 */
const CHAT_SPEAK = new Map(Object.entries({
    u: 'you', ur: 'your', urs: 'yours',
    // 'r' for 'are', the other half of "r u". Both letters are fingerspelled signs
    // the vocabulary genuinely has, which is exactly why they are here: expansion
    // runs before the resolver and only outside literal mode, so a dictionary
    // lookup still reaches the letter, while "r u going" no longer signs the letter
    // R in the middle of a sentence. See the whitelist in variants.test.mjs.
    r: 'are',
    im: 'i am', ive: 'i have',
    dont: 'do not', doesnt: 'does not', didnt: 'did not',
    cant: 'can not', cannot: 'can not', wont: 'will not', wouldnt: 'would not',
    couldnt: 'could not', shouldnt: 'should not', isnt: 'is not',
    arent: 'are not', wasnt: 'was not', werent: 'were not',
    havent: 'have not', hasnt: 'has not', hadnt: 'had not',
    aint: 'not', nah: 'no', nope: 'no', yeah: 'yes', yep: 'yes', ya: 'you',
    wanna: 'want to', gonna: 'going to', gotta: 'must',
    gimme: 'give me', lemme: 'let me', hafta: 'have to', outta: 'out of',
    kinda: 'kind of', sorta: 'sort of', lotta: 'lot of', dunno: 'do not know',
    cuz: 'because', coz: 'because', bcuz: 'because', tho: 'though',
    thx: 'thanks', thnx: 'thanks', tnx: 'thanks', ty: 'thanks',
    pls: 'please', plz: 'please',
    tmrw: 'tomorrow', tmr: 'tomorrow', tonite: 'tonight', ppl: 'people',
    bday: 'birthday', bro: 'brother', sis: 'sister', mom: 'mother',
    mum: 'mother', mama: 'mother', dad: 'father', papa: 'father',
    hi: 'hello', hey: 'hello', bye: 'goodbye', byebye: 'goodbye',
    wut: 'what', wat: 'what', whats: 'what is', hows: 'how is',
    whos: 'who is', wheres: 'where is', lets: 'let us',

    // Written with the apostrophe, which is what most people actually type. These
    // are not decoration: normalizeSentence keeps apostrophes, so without them a
    // contraction reaches lemmaCandidates, whose last rule strips everything from
    // the apostrophe on — and "don't know" becomes DO KNOW, then KNOW once DROP
    // removes the 'do'. A negation silently inverting is the worst thing this
    // module could do, and it is what happens today for the commonest spelling of
    // the commonest sentence in the language.
    "i'm": 'i am', "i've": 'i have', "i'll": 'i will', "i'd": 'i would',
    "you're": 'you are', "you've": 'you have', "you'll": 'you will',
    "you'd": 'you would', "we're": 'we are', "we've": 'we have',
    "we'll": 'we will', "we'd": 'we would', "they're": 'they are',
    "they've": 'they have', "they'll": 'they will', "they'd": 'they would',
    "he's": 'he is', "she's": 'she is', "it's": 'it is', "that's": 'that is',
    "there's": 'there is', "what's": 'what is', "who's": 'who is',
    "where's": 'where is', "how's": 'how is', "let's": 'let us',
    "he'll": 'he will', "she'll": 'she will', "it'll": 'it will',
    "he'd": 'he would', "she'd": 'she would',
    "don't": 'do not', "doesn't": 'does not', "didn't": 'did not',
    "can't": 'can not', "won't": 'will not', "wouldn't": 'would not',
    "couldn't": 'could not', "shouldn't": 'should not', "isn't": 'is not',
    "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not',
    "haven't": 'have not', "hasn't": 'has not', "hadn't": 'had not',
    "ain't": 'not',
}));

/**
 * Bridges usable in both directions: a spelling nobody would call informal that
 * simply is not the vocabulary's spelling for the same sign.
 *
 * Safe to consult from resolveGloss because it runs *after* the exact match, so a
 * key that turns out to be in the vocabulary is never reached. That is what keeps
 * this list free of the 'u' problem — add a word here that later gains its own
 * clip and the entry quietly stops being used.
 */
const SIGN_VARIANTS = new Map(Object.entries({
    hi: 'hello', hey: 'hello', bye: 'goodbye', farewell: 'goodbye',
    mom: 'mother', mum: 'mother', dad: 'father', kid: 'child',
    kids: 'child', guys: 'people', folks: 'people', everybody: 'all',
    everyone: 'all', anybody: 'anyone', somebody: 'someone',
    okay: 'ok', alright: 'ok', sure: 'yes', yeah: 'yes', yep: 'yes',
    nope: 'no', shop: 'store', shopping: 'shop', store: 'shop',
    wanna: 'want', gonna: 'go', gotta: 'must', purchase: 'buy',
    physician: 'doctor', automobile: 'car', residence: 'home',
    inquire: 'ask', assist: 'help', commence: 'start', conclude: 'finish',
    unwell: 'sick', ill: 'sick', weary: 'tired', joyful: 'happy',
    // The clip under landmarks/thank you/ is corrupted, so THANKS is the canonical
    // entry now and the hand-recorded clip is filed under both spellings. "thank
    // you" is still in the vocabulary, so its entry here is only a fallback for the
    // day it is not — what it buys is that "thank" alone, and any input the phrase
    // pass misses, lands on one sign instead of being signed as two.
    thank: 'thanks', 'thank you': 'thanks',
    // No sign for US, and WE is the sign ASL uses for both. Safe here for the
    // reason the whole map is safe: the day 'us' gains a clip this entry stops
    // being reached.
    us: 'we',
}));

/**
 * Irregular past and participle forms, mapped to the base form the vocabulary has.
 *
 * `lemmaCandidates` below is suffix arithmetic — it undoes -s, -es, -ies, -ing, -ed
 * and a doubled consonant — and no amount of suffix arithmetic turns "went" into
 * "go". Measured against the current export, 18 of 20 common irregular pasts
 * resolved to nothing at all while their base form sat in the vocabulary, so the
 * word fell down the entire ladder to the paraphrase layer and came back as a
 * different word: the store on this machine held said -> ["told","spoke","stated"].
 * A table is the only thing that reaches these.
 *
 * Values are checked against the vocabulary by every caller, so an entry whose base
 * form is missing costs nothing and is not a bug waiting to happen.
 *
 * `saw` and `left` are here too, and they are also the two entries this table
 * cannot fix on its own: both spellings are words in their own right that the
 * vocabulary *does* have, so resolveGloss's exact match answers before the lemma
 * ladder is ever consulted. See VERB_HOMOGRAPHS.
 */
const IRREGULAR_VERBS = new Map(Object.entries({
    said: 'say', went: 'go', gone: 'go', made: 'make', took: 'take',
    taken: 'take', came: 'come', gave: 'give', given: 'give', told: 'tell',
    saw: 'see', seen: 'see', left: 'leave', got: 'get', gotten: 'get',
    knew: 'know', known: 'know', thought: 'think', bought: 'buy',
    brought: 'bring', found: 'find', felt: 'feel', kept: 'keep', lost: 'lose',
    met: 'meet', paid: 'pay', ran: 'run', sold: 'sell', sent: 'send',
    sat: 'sit', slept: 'sleep', spoke: 'speak', spoken: 'speak',
    stood: 'stand', taught: 'teach', understood: 'understand', wore: 'wear',
    worn: 'wear', won: 'win', wrote: 'write', written: 'write', ate: 'eat',
    eaten: 'eat', drank: 'drink', drunk: 'drink', drove: 'drive',
    driven: 'drive', fell: 'fall', fallen: 'fall', flew: 'fly', flown: 'fly',
    forgot: 'forget', forgotten: 'forget', heard: 'hear', held: 'hold',
    began: 'begin', begun: 'begin', broke: 'break', broken: 'break',
    chose: 'choose', chosen: 'choose', built: 'build', spent: 'spend',
    swam: 'swim', swum: 'swim', woke: 'wake', woken: 'wake',
    became: 'become', grew: 'grow', grown: 'grow',
    threw: 'throw', thrown: 'throw', rode: 'ride', ridden: 'ride',
    led: 'lead', meant: 'mean',
}));

/**
 * Past forms whose spelling is also a different, signable word.
 *
 * The vocabulary has SAW as the tool and LEFT as the direction, so "I saw my
 * friend" signs a carpentry saw and "he left the room" signs a direction. The
 * lemma table above cannot reach either, because the lemma ladder only runs for a
 * gloss the vocabulary does *not* have verbatim — and it has both of these.
 *
 * So the reading is decided before resolution, from the words on either side, and
 * only where there are words on either side: a one-word input is a dictionary
 * lookup, where "saw" means the tool. A determiner or a possessive in front is the
 * signal for the noun reading ("a saw", "the left", "my left"), and so is a
 * preposition or TURN ("on the left", "turn left"). Everything else is the verb,
 * which is overwhelmingly what a sentence containing one of these means.
 */
const VERB_HOMOGRAPHS = new Map(Object.entries({
    saw: 'see', left: 'leave',
}));

/** In front of a homograph, these force the noun reading. See VERB_HOMOGRAPHS. */
const NOMINAL_BEFORE = new Set([
    'a', 'an', 'the', 'my', 'your', 'his', 'her', 'their', 'our', 'its',
    'this', 'that', 'these', 'those', 'one', 'two', 'some', 'any', 'no',
    'on', 'to', 'at', 'in', 'of', 'from', 'toward', 'towards', 'turn',
    'use', 'used', 'using', 'with', 'electric', 'hand',
]);

/**
 * The verb reading of a homograph, or the word unchanged.
 *
 * @param {string} word     the gloss, already lowercased and trimmed
 * @param {string} previous the gloss before it, or '' at the start
 */
function homographReading(word, previous) {
    const verb = VERB_HOMOGRAPHS.get(word);
    if (!verb) return word;
    if (NOMINAL_BEFORE.has(String(previous || '').trim().toLowerCase())) return word;
    return verb;
}

/**
 * Expand chat spellings in a typed sentence. Returns a new token list.
 *
 * Unconditional rather than gated on `known()`: every target is ordinary English,
 * so a target with no sign lands in exactly the machinery the original token
 * would have — the paraphrase pass, then a caption — and reads better there too.
 */
function expandChatSpeak(tokens) {
    const out = [];
    for (const raw of tokens) {
        const w = String(raw || '').trim().toLowerCase();
        if (!w) continue;
        const sub = CHAT_SPEAK.get(w);
        if (sub) out.push(...sub.split(' '));
        else out.push(w);
    }
    return out;
}

/**
 * Spellings to try when a word is not in the vocabulary verbatim. Ordered by how
 * likely each is to be the lemma, because the first hit wins.
 */
function lemmaCandidates(word) {
    const out = [];
    const push = w => { if (w && w.length > 1 && !out.includes(w)) out.push(w); };
    // First, because a table entry is knowledge and everything below it is a guess:
    // "said" would otherwise be tried as "sai" (the -d rule under -ed) before
    // anything reached "say", and "went" has no suffix to undo at all.
    push(IRREGULAR_VERBS.get(word));
    if (word.endsWith('ies')) push(`${word.slice(0, -3)}y`);
    if (word.endsWith('es')) push(word.slice(0, -2));
    if (word.endsWith('s') && !word.endsWith('ss')) push(word.slice(0, -1));
    if (word.endsWith('ing')) {
        push(word.slice(0, -3));
        push(`${word.slice(0, -3)}e`);
        // running → run: undouble the consonant before -ing.
        const stem = word.slice(0, -3);
        if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
            push(stem.slice(0, -1));
        }
    }
    if (word.endsWith('ed')) {
        push(word.slice(0, -2));
        push(word.slice(0, -1));
        const stem = word.slice(0, -2);
        if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
            push(stem.slice(0, -1));
        }
    }
    if (word.endsWith('er')) push(word.slice(0, -2));
    if (word.endsWith("n't")) push(word.slice(0, -3));
    if (word.includes("'")) push(word.replace(/'.*$/, ''));
    return out;
}

/**
 * Reorder and thin a token list into something closer to ASL gloss order.
 * Pure, synchronous, ~0ms — also used to sanity-check the model's answer.
 */
function ruleGloss(tokens) {
    const time = [];
    const wh = [];
    const body = [];
    for (const raw of tokens) {
        const w = raw.trim();
        if (!w) continue;
        if (TIME_FIRST.has(w)) { time.push(w); continue; }
        if (WH_LAST.has(w)) { wh.push(w); continue; }
        // A dropped word is only dropped if it is not the entire message: asking
        // the dictionary for "the" should still sign THE.
        if (DROP.has(w)) continue;
        body.push(w);
    }
    const out = [...time, ...body, ...wh];
    return out.length > 0 ? out : tokens.slice();
}

// ═══════════════════════════════════════════════════════
// Cache
//
// Two layers for one reason: latency. The memory map answers a repeated sentence
// in microseconds, and the disk copy means a server restart does not re-buy
// glosses we have already paid for — which matters most for the sentences the
// demo actually uses, since those are typed over and over.
// ═══════════════════════════════════════════════════════
const memCache = new Map();

/**
 * The identity of a gloss.
 *
 * `grammar` is a segment rather than part of `PROMPT_VERSION` because the two
 * modes are two different right answers to the same sentence, not two generations
 * of one answer: they have to be able to sit in the cache side by side, so that
 * switching the mode back is free instead of buying the same gloss twice. ASL is
 * unmarked so every gloss cached before the mode existed keeps its name.
 */
function cacheKey(normalized, literal, grammar) {
    const mode = grammar === 'english' ? 'eng:' : '';
    return crypto
        .createHash('md5')
        .update(`p${PROMPT_VERSION}:${mode}${literal ? 'lit:' : ''}${normalized}`)
        .digest('hex');
}

/**
 * True when a vocabulary change since this gloss was cached could have changed
 * the answer.
 *
 * The vocabulary used to be in the key, as an 8-character hash of its size and
 * first 64 words. Adding one word therefore retired every gloss ever cached —
 * and the background acquirer adds words continuously, so in practice the disk
 * cache was being thrown away every few minutes and every sentence re-glossed
 * from scratch. That is one of the two reasons the cache stopped working.
 *
 * Only two changes can actually matter to a given entry, and both are visible in
 * the entry itself. A word it gave up on (kind 'skip') that we can now sign
 * would come out differently, so it has to be re-derived. And a word it did use
 * that is no longer signable would resolve differently now — resolveGloss only
 * ever returns words the vocabulary contained at the time, so a non-skip gloss
 * that is not `known()` any more is proof the vocabulary shrank under it.
 * Everything else is untouched by the change, which is what makes an acquisition
 * retire the handful of glosses that mentioned the new word instead of all of
 * them.
 *
 * With no vocabulary loaded there is nothing to judge against, so nothing is
 * stale — the same answer the old key gave when it hashed `v none`.
 */
function outdatedByVocabulary(record) {
    if (!vocabIndex || !record || !Array.isArray(record.tokens)) return false;
    for (const t of record.tokens) {
        const g = String((t && t.gloss) || '').trim().toLowerCase();
        if (!g) continue;
        if (t.kind === 'skip') {
            if (known(g)) return true;
        } else if (!known(g)) {
            return true;
        }
    }
    return false;
}

function memGet(key) {
    if (!memCache.has(key)) return null;
    const hit = memCache.get(key);
    // Nothing writes an `expires` any more — the rule-engine memo that used to was
    // removed along with the silent fallback. Honoured anyway, so an entry left over
    // in a long-lived process from before this change lapses instead of persisting.
    if (hit.expires && Date.now() > hit.expires) {
        memCache.delete(key);
        return null;
    }
    // Re-inserting moves the key to the end, so the oldest eviction below is a
    // true least-recently-used and not merely least-recently-written.
    memCache.delete(key);
    memCache.set(key, hit);
    return hit;
}

function memSet(key, value) {
    memCache.set(key, value);
    if (memCache.size > MEM_CACHE_MAX) {
        memCache.delete(memCache.keys().next().value);
    }
}

function diskGet(key) {
    try {
        const raw = fs.readFileSync(path.join(CACHE_DIR, `${key}.json`), 'utf-8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed.tokens) ? parsed : null;
    } catch {
        return null;
    }
}

function diskSet(key, value) {
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        // Written through a temp name so a killed process cannot leave a
        // half-written file that every later read has to fail on.
        const tmp = path.join(CACHE_DIR, `.${key}.tmp`);
        fs.writeFileSync(tmp, JSON.stringify(value));
        fs.renameSync(tmp, path.join(CACHE_DIR, `${key}.json`));
    } catch {
        /* A cache that cannot be written is a slower server, not a broken one. */
    }
}

// ═══════════════════════════════════════════════════════
// Groq client
//
// Model ids are discovered rather than hardcoded, because Groq retires and
// renames them and a dead id costs a round trip and a 404 before the fallback
// runs. Discovery happens once, in the background, and its result is cached for
// an hour; a request never waits for it — if the list is not ready yet the
// preference order is used as-is.
// ═══════════════════════════════════════════════════════
let modelList = null;          // ids reported by /models, preference-ordered
let modelListAt = 0;
let modelListPromise = null;
const MODEL_LIST_TTL_MS = 60 * 60 * 1000;

/**
 * Cool-down for a 400 that is not an unknown model.
 *
 * Short on purpose: a request-shaped failure should cost this attempt and nothing
 * more. Long enough that the same sentence's remaining attempts step past the model
 * rather than hammering it.
 */
const BAD_REQUEST_COOL_MS = 20_000;

/**
 * How many of MODEL_PREFERENCE were actually found in the account's /models.
 *
 * Zero is the condition that broke glossing without ever failing: the list is
 * still non-empty, so everything looks healthy, but every id in it is one nobody
 * chose. It is surfaced by glossStatus for exactly that reason — "which model
 * answered" was not a question this layer could answer before.
 */
let preferredMatched = null;

/** Models that just rate-limited us, with the timestamp they may be tried again. */
const cooling = new Map();

/** The model that answered last. Tried first, so a warm path costs one call. */
let stickyModel = null;

/** Last Groq failure, surfaced by glossStatus for health checks. */
let lastError = null;

/**
 * Where the gloss answers came from, and how long they took.
 *
 * The benchmark harness reads this to check that a run it is calling "with the
 * NLP layer" actually reached the network. Every sentence quietly falling back
 * to the rule engine — no key, cooling models, a dead link — measures the
 * offline path twice and reports it as a pass, which is the one way that
 * comparison can lie without failing.
 *
 * Declared here, above every function that touches it, rather than beside the
 * accessors at the bottom: `const` is in its own temporal dead zone until the
 * module body reaches it, so a `stats` below `translateToGloss` would throw the
 * moment anything called that function during module evaluation.
 */
const stats = {
    calls: 0, rewrote: 0, totalMs: 0, stale: 0,
    bySource: Object.create(null),
    // Counted per id because "is the AI being used at all" was unanswerable from
    // the outside, and the answer turned out to be "yes, but by a model nobody
    // picked". A count per model is the cheapest way to keep that visible.
    byModel: Object.create(null),
};

function isCool(id) {
    const until = cooling.get(id);
    if (until === undefined) return true;
    if (Date.now() >= until) { cooling.delete(id); return true; }
    return false;
}

/**
 * Turn whatever /models reported into the order this layer will try.
 *
 * Exported and pure so it can be checked without a key and printed by
 * tools/groq-models.mjs — the ranking is the part that went wrong, and a ranking
 * that can only be observed by watching production glosses come out odd is not
 * one anybody will notice going wrong again.
 *
 * @param {(string|{id:string,active?:boolean})[]} entries
 * @returns {{ordered:string[], matched:number, excluded:string[]}}
 */
export function rankModelIds(entries) {
    const all = (entries || [])
        .map(e => (typeof e === 'string' ? { id: e } : e))
        .filter(e => e && typeof e.id === 'string' && e.id.trim())
        // `active: false` is Groq's own marker for a listed-but-retired id.
        .filter(e => e.active !== false)
        .map(e => e.id.trim());
    const excluded = all.filter(id => MODEL_EXCLUDE.test(id));
    const usable = all.filter(id => !MODEL_EXCLUDE.test(id));

    // Preference order first, matched as a substring so a suffix change
    // ("-preview", a date) still resolves.
    const ordered = [];
    for (const pref of MODEL_PREFERENCE) {
        const hit = usable.find(id => id === pref) || usable.find(id => id.includes(pref));
        if (hit && !ordered.includes(hit)) ordered.push(hit);
    }
    const matched = ordered.length;
    // Then anything else, ranked — so a new fast model nobody has heard of is
    // still reachable as a fallback without being reached *first* by accident.
    const rest = usable.filter(id => !ordered.includes(id))
        .sort((a, b) => tailRank(a) - tailRank(b) || a.localeCompare(b));
    return { ordered: ordered.concat(rest), matched, excluded };
}

async function discoverModels() {
    if (!GROQ_KEY) return null;
    if (modelList && Date.now() - modelListAt < MODEL_LIST_TTL_MS) return modelList;
    if (modelListPromise) return modelListPromise;

    modelListPromise = (async () => {
        try {
            const r = await fetch(`${GROQ_BASE}/models`, {
                headers: { Authorization: `Bearer ${GROQ_KEY}` },
                signal: AbortSignal.timeout(8000),
            });
            if (!r.ok) throw new Error(`models ${r.status}`);
            const body = await r.json();
            const ranked = rankModelIds(body.data || []);
            preferredMatched = ranked.matched;
            modelList = ranked.ordered;
            modelListAt = Date.now();
            return modelList;
        } catch {
            // Leave modelList alone; the preference list is a usable substitute.
            return modelList;
        } finally {
            modelListPromise = null;
        }
    })();
    return modelListPromise;
}

/** Kick discovery off at startup so the first sentence does not pay for it. */
export function warmup() {
    if (!GROQ_KEY) return false;
    discoverModels().catch(() => {});
    return true;
}

/**
 * The order to try models in on this call: the ranked list, cooling ones last.
 *
 * Only ever ids that came back from /models. It used to fall back to
 * MODEL_PREFERENCE when the list was not ready, but those entries are substring
 * *fragments* — "gpt-oss-20b", not "openai/gpt-oss-20b". Asked for verbatim they
 * 404, and the 404 handler then cooled the fragment as though it were a retired id.
 * The live server's cooling map showed exactly that: `["gpt-oss-20b",
 * "gpt-oss-120b", "openai/gpt-oss-20b"]` — two fragments and one real id, the real
 * one cooled for an unrelated reason. Returning nothing here instead makes the
 * caller wait for discovery, which it can now afford.
 *
 * `stickyModel` used to be promoted to the front here, and that is what made gloss
 * quality drift over a session. The promotion is not "prefer the model we like": it
 * is "prefer whichever model answered last", and the model that answered last is
 * often a tail-ranked one that only got a turn because both preferred ids were
 * cooling off. Once it answered it was asked first on every later request, and it
 * kept answering, so a temporary rate limit turned into a permanent downgrade — with
 * nothing in the response to say the sentence had been glossed by the fourth-choice
 * model. Requirement: do not accept a lower-quality answer because it came back
 * first.
 *
 * So stickiness is now confined to the preferred prefix: a sticky id may jump the
 * queue only over other ids that also matched MODEL_PREFERENCE, which is a real
 * effect (the 120b and the 20b are both wanted, and preferring the one that is
 * warm avoids a needless round trip) and cannot reorder a wanted model behind an
 * unwanted one. Cooling is left as the only other thing that changes the order.
 * `stickyModel` is still reported by glossStatus().preferred.
 */
function candidateModels() {
    if (!modelList || !modelList.length) return [];
    const base = modelList.slice();
    // How many of the front of the list are MODEL_PREFERENCE matches, as counted by
    // discoverModels. Null means /models has not answered, and 0 means nothing on
    // the account was asked for — in both cases there is no prefix to be sticky in.
    const prefix = Number.isFinite(preferredMatched) ? preferredMatched : 0;
    if (stickyModel && prefix > 1) {
        const i = base.indexOf(stickyModel);
        if (i > 0 && i < prefix) base.splice(i, 1), base.unshift(stickyModel);
    }
    const usable = base.filter(isCool);
    // Everything cooling still beats no answer at all, so they go on the end
    // rather than being dropped — the deadline is what actually stops us.
    return usable.length ? usable : base;
}

/**
 * Models whose reasoning tokens are billed against `max_tokens`.
 *
 * The gpt-oss family on Groq is reasoning-tuned: it emits a thinking pass before the
 * answer, and those tokens count against the cap. At the 320 this file used to send,
 * the reasoning alone overran it, the JSON never closed, and Groq answered HTTP 400
 * `json_validate_failed` with an empty `failed_generation` — which the handler below
 * used to read as a retired id and cool for an hour. Two sentences was enough to
 * blacklist both of the good models on the account.
 *
 * `reasoning_effort: 'low'` is what makes 1024 comfortable rather than tight: with it,
 * both ids answer this prompt correctly in well under a second.
 */
const REASONING_MODEL_RE = /gpt-oss/i;

/** Room for a thinking pass plus a short JSON object. See REASONING_MODEL_RE. */
const MAX_COMPLETION_TOKENS = 1024;

/**
 * One chat completion. Returns the parsed JSON object, or throws with `.retry`
 * set when stepping to the next model is the right response.
 */
async function callModel(model, messages, deadline) {
    const left = deadline - Date.now();
    if (left <= 250) {
        const e = new Error('out of budget');
        e.retry = false;
        throw e;
    }
    let r;
    try {
        r = await fetch(`${GROQ_BASE}/chat/completions`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${GROQ_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model,
                messages,
                temperature: 0,
                max_tokens: MAX_COMPLETION_TOKENS,
                ...(REASONING_MODEL_RE.test(model) ? { reasoning_effort: 'low' } : {}),
                response_format: { type: 'json_object' },
                stream: false,
            }),
            signal: AbortSignal.timeout(Math.min(ATTEMPT_TIMEOUT_MS, left)),
        });
    } catch (err) {
        // Abort, DNS, connection reset — all worth trying the next model for.
        const e = new Error(`${model}: ${err.name === 'TimeoutError' ? 'timeout' : err.message}`);
        e.retry = true;
        throw e;
    }

    if (r.status === 429 || r.status === 413) {
        // Respect the reset hint when there is one; a fixed cool-down otherwise.
        const hint = Number(r.headers.get('retry-after'));
        cooling.set(model, Date.now() + (Number.isFinite(hint) ? hint * 1000 : 30000));
        if (stickyModel === model) stickyModel = null;
        const e = new Error(`${model}: rate limited`);
        e.retry = true;
        throw e;
    }
    if (r.status === 404 || r.status === 400) {
        // Two very different failures share these codes, and treating them alike is
        // what took both good models off the board.
        //
        // A genuinely unknown id — retired, renamed, never on this account — will
        // never work, so it is forgotten for as long as the model list itself is
        // trusted. But `json_validate_failed` says the *request* was wrong, not the
        // model: the completion hit the token cap before closing its JSON. That is a
        // property of this attempt, and cooling the model for an hour over it means
        // the next sentence is glossed by something worse.
        //
        // Groq's body carries the distinction, so read it rather than guessing.
        let code = '';
        let message = '';
        try {
            const body = await r.json();
            code = String(body?.error?.code || '');
            message = String(body?.error?.message || '');
        } catch { /* no body, or not JSON: fall through to the codes below */ }

        const unknownModel = r.status === 404
            || code === 'model_not_found'
            || /model .*(does not exist|not found)|decommissioned/i.test(message);

        cooling.set(model, Date.now() + (unknownModel ? MODEL_LIST_TTL_MS : BAD_REQUEST_COOL_MS));
        if (stickyModel === model) stickyModel = null;
        const e = new Error(`${model}: ${r.status}${code ? ` ${code}` : ''}`);
        e.retry = true;
        throw e;
    }
    if (!r.ok) {
        const e = new Error(`${model}: HTTP ${r.status}`);
        e.retry = r.status >= 500;
        throw e;
    }

    const body = await r.json();
    const text = body?.choices?.[0]?.message?.content;
    if (!text) {
        const e = new Error(`${model}: empty completion`);
        e.retry = true;
        throw e;
    }
    let parsed;
    try {
        parsed = parseModelJson(text);
    } catch (err) {
        // Unparseable content is the next model's turn, not the rule engine's.
        //
        // Marked retryable because the alternative is worse than it looks: an
        // unmarked throw here abandons the whole gloss for this sentence and falls
        // through to the offline rules, which is a silent quality loss on a request
        // where several working models were still untried. A model that cannot hold
        // the format is a property of that model.
        const e = new Error(`${model}: unparseable answer (${err.message})`);
        e.retry = true;
        throw e;
    }
    // Only now. `stickyModel` means "this one answered usefully, ask it first next
    // time"; setting it before the parse would promote a model whose output could
    // not be read.
    stickyModel = model;
    return parsed;
}

/**
 * The model's answer as an object, tolerating the three ways it arrives wrapped.
 *
 * `response_format: { type: 'json_object' }` above is what makes this mostly
 * unnecessary — Groq constrains the decoder, so a bare parse succeeds. It is here
 * for the models where that guarantee does not hold: a reasoning-tuned id can emit
 * a `<think>` block before the object, some ids fence their output in ```json, and
 * an id that ignores `response_format` entirely (400 is the usual answer, but not
 * always) may add a sentence of preamble.
 *
 * Cheap insurance rather than speculation: the account this ships against carries
 * two qwen3 ids, and the family emits think blocks when it is not constrained.
 * Falling back to the outermost braces is what makes promoting one of them in
 * MODEL_PREFERENCE a safe edit instead of a gamble.
 */
export function parseModelJson(text) {
    const raw = String(text == null ? '' : text);
    try {
        return JSON.parse(raw);
    } catch { /* wrapped; keep going */ }

    let s = raw
        // <think>...</think>, and an unterminated one — a think block cut off by
        // max_tokens has no closing tag, so drop everything up to the last opener.
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/[\s\S]*<\/think>/i, ' ')
        .replace(/<think>[\s\S]*$/i, ' ')
        // ```json ... ``` and bare ``` fences.
        .replace(/```[a-z]*\s*/gi, ' ')
        .replace(/```/g, ' ')
        .trim();

    try {
        return JSON.parse(s);
    } catch { /* still wrapped */ }

    // Outermost braces. Not a parser — the first `{` and the last `}` bound any
    // object with prose either side of it, and anything more elaborate is a model
    // that should be excluded rather than accommodated.
    const open = s.indexOf('{');
    const close = s.lastIndexOf('}');
    if (open >= 0 && close > open) return JSON.parse(s.slice(open, close + 1));

    throw new SyntaxError(`no JSON object in ${raw.length} chars`);
}

// ═══════════════════════════════════════════════════════
// Prompts
//
// Static, so Groq's prompt cache can hold them and only the sentence is new work.
// They deliberately do NOT contain the vocabulary: 2001 words is ~3.5k tokens a
// call, which would exhaust the free tier's per-minute token budget in three
// sentences and add real latency to every request. Instead the model is asked
// for plain, common wording plus alternatives, and the local resolver decides
// what is actually signable.
//
// There are two of them, one per grammar mode, and exactly one is sent. Asking
// for both representations in a single call and letting the caller pick would
// cost a second gloss list of tokens on every request and doubles the output the
// model has to get right; the mode is known before the call, so it is cheaper and
// more accurate to ask only for the one that will be used. Each is assembled from
// shared fragments at load time and then never changes, which is what keeps the
// prompt cache warm per mode.
// ═══════════════════════════════════════════════════════

/**
 * What the input actually looks like. Identical in both modes, on purpose: the
 * mode decides the shape of the answer, never how forgiving the reading is.
 */
const INPUT_IS_A_PERSON = [
    'The input is a real person typing. It may be misspelled ("shoping", "yesterdya"),',
    'chat-speak ("r u", "tmrw", "wanna", "im"), missing punctuation, half a sentence,',
    'or written in Arabic. Work out what the person means first, then answer for that',
    'meaning. Never answer a typo as if it were the word they typed.',
];

/**
 * The rule that "How to go to the mosque?" needed. It came back as PRAY TO GO HOW:
 * the sentence names a place, and the answer replaced it with an activity that
 * place is associated with, then dropped the place. Both halves are stated because
 * the two failures arrive together — a substitution is also a deletion.
 */
const NO_SUBSTITUTION = [
    'Never swap a word for a different concept that it merely makes you think of. A',
    'mosque is a building, not PRAY. A hospital is a building, not SICK. A teacher is',
    'a person, not TEACH. If a word has no obvious sign, keep the word — do not',
    'answer with something nearby.',
    'Read the whole sentence and answer for what it means. Do not convert the words',
    'one at a time and do not add anything the person did not say.',
];

/** The output contract. Byte-identical in both modes so the parser has one shape. */
const JSON_CONTRACT = [
    'Answer with JSON only:',
    '{"meaning":"...","gloss":["word",...],"alt":{"word":["simpler","simpler2"]}}',
    '"meaning" is one plain-English sentence saying what the input means, spelling',
    'corrected and chat-speak expanded. Write it before deciding the gloss.',
    '"gloss" is the ordered signs, lowercase, one word each unless it is a set phrase like "thank you".',
    '"alt" gives up to 3 simpler everyday synonyms for any gloss that is uncommon, rare, technical, or abstract.',
    'Do not put an "alt" entry on a pronoun, an auxiliary (was, have, will), a modal,',
    'a preposition or a conjunction. Those have no synonyms; leave them out of "alt".',
    'Always include "alt" entries for uncommon glosses. Never invent meaning that is not in the sentence.',
    // Was "Keep it under 14 glosses", which is why the reported cat sentence came
    // back as exactly 14 tokens with its second clause mangled to fit. A long
    // sentence is long; the fix for a long sentence is not a shorter one.
    'There is no length limit. Be as brief as the meaning allows and no briefer: never',
    'drop or merge a clause, a verb, a subject or a negation to make the list shorter.',
    'One "gloss" list and no more. No explanations outside the JSON.',
    'Before answering, check your "gloss" against your own "meaning": every verb, every',
    'subject, every negation, every IF or BECAUSE or BUT or WHEN, every time word and',
    'every object in "meaning" must appear in "gloss". If one is missing, add it.',
];

/**
 * Multi-clause handling, shared by both modes.
 *
 * The reported failures were all multi-clause and all the same shape: the clauses
 * were flattened into one another and something load-bearing fell out. "If it rains
 * tomorrow, we should stay home" came back as TOMORROW RAIN WE SHOULD HOME — no IF,
 * so no condition, and no STAY, so no action. "I hate that stupid cat. I don't want
 * her in my home anymore." came back with HOME MY IN HER and two separate I's,
 * because the second sentence's words had been shuffled as one flat bag.
 *
 * So: clauses are units, in both modes. Order inside a clause is what the mode
 * decides; which clause comes first is what the meaning decides.
 */
const CLAUSES_ARE_UNITS = [
    'A sentence with more than one clause is more than one clause in the gloss too.',
    'Finish one clause before starting the next. Never interleave words from two',
    'clauses, and never merge two clauses into one.',
    'Keep the word that joins them — if, because, but, when, while, until, although,',
    'so — and keep it next to the clause it belongs to. That word is the meaning of',
    'the sentence, not decoration.',
    'Keep each clause\'s own verb and its own subject. "I wanted to help, but I was',
    'too busy" has two clauses and two I\'s; do not collapse them into one.',
    'Reported speech is two clauses: the speaker and SAY, then what was said as its',
    'own clause. "He said he will call me later" -> he say, then will call me later.',
];


const ASL_PROMPT = [
    'You convert sentences into American Sign Language gloss order.',
    '',
    ...INPUT_IS_A_PERSON,
    '',
    'Rules:',
    '1. Time first: "I go tomorrow" -> tomorrow i go.',
    '2. Topic then comment: "I like pizza" -> pizza i like.',
    '3. Keep every word that carries meaning. Drop only words that carry no meaning',
    '   in ASL. Judge each sentence on its own: a preposition, a pronoun or a',
    '   possessive is often the meaning ("the book on the table", "its name"), and',
    '   dropping it changes what was said. Do not work from a fixed list of words to',
    '   remove.',
    '4. Question words go last: "what is your name" -> your name what.',
    '5. Negation follows the verb: "I do not know" -> i know not.',
    '6. Use dictionary base forms only: no plurals, no -ing, no -ed. "running" -> run, "books" -> book.',
    '7. Arabic input: translate to English base forms, then apply the rules above.',
    '8. Prefer short everyday words a beginner would know.',
    ...NO_SUBSTITUTION.map((line, i) => (i === 0 ? `9. ${line}` : `   ${line}`)),
    '10. ASL has no single word order that fits every sentence. The rules above are',
    '    the grammar to apply, not a template to force: let the meaning decide, and',
    '    handle questions, negation, time, pronouns, prepositions and modals as that',
    '    sentence needs.',
    ...CLAUSES_ARE_UNITS.map((line, i) => (i === 0 ? `11. ${line}` : `    ${line}`)),
    // Clause order in ASL is not free, and these are the five shapes the user
    // reported. Each is the ordering ASL actually uses, stated as the ordering
    // rather than as an example, because an example gets copied onto sentences it
    // does not fit.
    '12. Clause order, by clause type:',
    '    - Condition first, and keep IF: "we should stay home if it rains tomorrow"',
    '      -> if tomorrow rain, we should stay home. The condition is a clause of its',
    '      own; the result follows it.',
    '    - Cause after the result, with BECAUSE between them: "I am tired because I',
    '      worked all night" -> i tired because i work all night.',
    '    - Contrast with BUT between the two clauses, both clauses intact: "I wanted',
    '      to help, but I was too busy" -> i want help but i busy too.',
    '    - Time clause first, and keep WHEN/WHILE/UNTIL: "I will go outside when I',
    '      finish my homework" -> when i finish my homework, i will go outside.',
    '    - A request keeps ASK and keeps who is being asked: "please ask him to call',
    '      me tomorrow" -> tomorrow please ask him call me. Never lose the person',
    '      asked or the person to be called.',
    '13. A possessive comes before the thing it owns, exactly as in English: my home,',
    '    your name, her book. Never "home my" or "book her" — that is not ASL, and it',
    '    reads as a different phrase. The same goes for a preposition and its object:',
    '    keep "in my home" together as a unit.',
    '14. Do not repeat a subject pronoun inside one clause. "i hate cat i" is wrong;',
    '    one i, in the position the topic-comment rule gives it.',
    '',
    ...JSON_CONTRACT,
].join('\n');

const ENGLISH_PROMPT = [
    'You correct sentences into natural English and list the signs for that English.',
    '',
    ...INPUT_IS_A_PERSON,
    '',
    'Rules:',
    '1. Keep natural English word order. Do NOT reorder into ASL structure: no time',
    '   at the front, no topic before comment, no question word at the end.',
    '2. "meaning" is the whole sentence written out properly, the way a careful',
    '   writer would: punctuation, articles, "am"/"is"/"are", every small word.',
    '3. "gloss" is that same sentence\'s words, in that same order, as signs. Omit',
    '   only words that have no sign of their own: a, an, the, and a linking',
    '   am/is/are. Keep everything else, prepositions and pronouns and possessives',
    '   included.',
    '4. Keep every word that carries meaning. Judge each sentence on its own and do',
    '   not work from a fixed list of words to remove.',
    '5. Use dictionary base forms only: no plurals, no -ing, no -ed. "running" -> run, "books" -> book.',
    '6. Arabic input: translate it into natural English first, then apply the rules above.',
    '7. Prefer short everyday words a beginner would know.',
    ...NO_SUBSTITUTION.map((line, i) => (i === 0 ? `8. ${line}` : `   ${line}`)),
    // The reported failure: "I was going to go shopping" -> I HAPPEN GO SHOPPING.
    // The tense was the meaning of that sentence, and it was traded for a word that
    // means something else. This mode's whole job is that this does not happen.
    '9. A verb phrase keeps its own words. "was going to go" is an intention about the',
    '   past, so gloss the words that say that and keep them in that order. Do not',
    '   turn an auxiliary (was, have, will, did) into a content word: WAS is not',
    '   HAPPEN, HAVE is not OWN, WILL is not WANT. If a small word has no sign, list',
    '   it anyway; something downstream decides what can be shown, not you.',
    '10. Pronouns stay pronouns. he stays he, him stays him, she stays she. Never',
    '    "that man", "the guy", "that boy" — those name a person the sentence did not',
    '    name, and they are longer, not simpler.',
    ...CLAUSES_ARE_UNITS.map((line, i) => (i === 0 ? `11. ${line}` : `    ${line}`)),
    '12. In this mode the clauses stay in the order the English has them, joined by',
    '    the same word the English joins them with.',
    '',
    ...JSON_CONTRACT,
].join('\n');

/** One per grammar mode. Exactly one is sent per request. */
const SYSTEM_PROMPTS = { asl: ASL_PROMPT, english: ENGLISH_PROMPT };

/** The one line of per-request context worth spending tokens on. */
function buildUserMessage(sentence, tokens, wantArabic) {
    const lines = [`Sentence: ${sentence}`];
    // Telling the model which words we can already sign stops it paraphrasing
    // away a word we have a clip for — the commonest way a good gloss got worse.
    const have = [];
    for (const t of tokens) {
        if (known(t) && !have.includes(t)) have.push(t);
        else for (const c of lemmaCandidates(t)) if (known(c) && !have.includes(c)) { have.push(c); break; }
    }
    if (have.length) lines.push(`Already signable, keep these as-is: ${have.join(', ')}`);
    if (wantArabic) {
        lines.push('Also return "ar": the Arabic word for each gloss, same order and length.');
    }
    return lines.join('\n');
}

// ═══════════════════════════════════════════════════════
// Resolution
//
// The only authority on what can be signed. Everything above is a suggestion;
// this decides. A gloss resolves down a fixed ladder — verbatim, then its base
// form, then the model's simpler alternatives, then the words of a phrase — and
// what falls off the bottom is carried as a caption-only token rather than
// silently disappearing from the sentence.
// ═══════════════════════════════════════════════════════

/** One gloss → a signable word, or null. */
function resolveGloss(raw) {
    const g = String(raw || '').trim().toLowerCase();
    if (!g) return null;

    if (known(g)) return { word: g, via: 'exact' };

    // Arabic that came back unstranslated still resolves through the dictionary.
    if (ARABIC_RE.test(g)) {
        const en = vocabIndex && vocabIndex.arabicToEnglish.get(normalizeArabic(g));
        if (en && known(en)) return { word: en, via: 'arabic' };
    }

    for (const c of lemmaCandidates(g)) {
        if (known(c)) return { word: c, via: 'lemma' };
    }

    // A different spelling of the same sign. After exact and after lemma, so this
    // can only ever answer for a gloss the vocabulary genuinely does not have —
    // which is why 'u' can appear as a key in CHAT_SPEAK and never hijack the
    // letter U here.
    const variant = SIGN_VARIANTS.get(g);
    if (variant) {
        const parts = variant.split(' ');
        const resolved = [];
        for (const p of parts) {
            if (known(p)) { resolved.push(p); continue; }
            const lem = lemmaCandidates(p).find(known);
            if (lem) resolved.push(lem);
        }
        if (resolved.length) {
            return { word: resolved[0], via: 'variant', extra: resolved.slice(1) };
        }
    }

    // "ice cream" is one sign; "big house" is two. If the phrase itself is not in
    // the vocabulary, its words usually are.
    if (g.includes(' ')) {
        const parts = g.split(' ').filter(Boolean);
        const resolved = [];
        for (const p of parts) {
            if (known(p)) { resolved.push(p); continue; }
            const lem = lemmaCandidates(p).find(known);
            if (lem) { resolved.push(lem); continue; }
            resolved.length = 0;
            break;
        }
        if (resolved.length) return { word: resolved[0], via: 'split', extra: resolved.slice(1) };
    }

    return null;
}

// ═══════════════════════════════════════════════════════
// Meaning preservation
//
// Two different failures used to arrive looking identical: the model not producing
// a word, and the model producing it with no clip to show. The user asked for them
// to be told apart, and the difference decides who fixes it — a prompt or a
// download. Everything here works on the model's *raw gloss list*, before
// resolution, so "the AI lost IF" cannot be confused with "IF has no clip yet".
//
// The repair is local, deterministic and offline. A second corrective model call
// would be the obvious alternative and is the wrong one: one request per
// interaction is a hard requirement of this feature, and asking twice would also
// make the answer depend on which model happened to serve the retry.
// ═══════════════════════════════════════════════════════

/**
 * Words whose absence changes what the sentence asserts.
 *
 * Deliberately small and closed. A missing content word makes a gloss poorer; a
 * missing word from this set makes it *false* — drop IF and a condition becomes a
 * statement, drop NOT and the sentence means its opposite, drop BECAUSE and a cause
 * becomes a coincidence. Those are the ones worth restoring mechanically, and only
 * those: content-word fidelity is the prompt's job, and a general "put back
 * everything the model dropped" would undo the model's summarising as well as its
 * mistakes.
 */
const MEANING_CRITICAL = new Set([
    'if', 'not', 'no', 'never', 'none', 'nothing', 'cannot',
    'because', 'but', 'when', 'while', 'unless', 'until', 'although', 'though',
    'why', 'who', 'what', 'where', 'how', 'which', 'whose',
    'will', 'would', 'should', 'can', 'could', 'must', 'may', 'might',
]);

/** Everything a word could be signed as, for comparing two lists of words. */
function meaningForms(word) {
    const w = String(word || '').trim().toLowerCase();
    if (!w) return [];
    const forms = new Set([w]);
    for (const c of lemmaCandidates(w)) forms.add(c);
    const variant = SIGN_VARIANTS.get(w);
    if (variant) forms.add(variant);
    const irregular = IRREGULAR_VERBS.get(w);
    if (irregular) forms.add(irregular);
    return [...forms];
}

/** True when `word` is present in `glosses` under any of its forms. */
function coveredBy(word, glosses) {
    const forms = meaningForms(word);
    for (const g of glosses) {
        const other = meaningForms(g);
        if (forms.some(f => other.includes(f))) return true;
    }
    return false;
}

/**
 * Meaning-critical input words the model's own gloss list does not account for.
 *
 * @param {string[]} inputWords the sentence as typed, chat-speak already expanded
 * @param {string[]} glosses the model's raw gloss list
 * @returns {string[]} the missing words, in input order
 */
function missingCritical(inputWords, glosses) {
    const out = [];
    // "don't" arrives expanded by expandChatSpeak, but a bare "n't" or a contraction
    // the table does not know would otherwise hide a negation, so the contracted
    // forms are unfolded here too rather than trusted to have been.
    const expanded = [];
    for (const raw of inputWords) {
        const w = String(raw || '').trim().toLowerCase();
        if (!w) continue;
        expanded.push(w);
        if (/n't$/.test(w)) expanded.push('not');
        if (/^(cant|cannot|wont|dont|doesnt|didnt|isnt|arent|wasnt|werent)$/.test(w)) expanded.push('not');
    }
    for (const w of expanded) {
        if (!MEANING_CRITICAL.has(w)) continue;
        if (out.includes(w)) continue;
        if (coveredBy(w, glosses)) continue;
        out.push(w);
    }
    return out;
}

/**
 * What the gloss did and did not keep of the input's meaning.
 *
 * Exported through `__internals` for the probe tools, which is the only reason it
 * returns the covered list as well: a report that only names failures cannot show
 * that the sentence was understood.
 */
function auditMeaning(sentence, result) {
    const typed = normalizeSentence(sentence);
    const words = expandChatSpeak(typed ? typed.split(' ') : []);
    // The raw list where we have it. `tokens[].from` is the model's own gloss for
    // every token including skips, so it reconstructs the pre-resolution list — and
    // a restored token is excluded, because it was not the model's.
    const raw = (result?.tokens || [])
        .filter(t => t && t.via !== 'restored')
        .map(t => t.from || t.gloss);
    return {
        dropped: missingCritical(words, raw),
        covered: words.filter(w => MEANING_CRITICAL.has(w) && coveredBy(w, raw)),
    };
}

/**
 * Put back meaning-critical words the model dropped, next to where they belong.
 *
 * A marker introduces the words after it, so the insertion point is the earliest
 * position in the gloss of anything that followed it in the input: for "if it rains
 * tomorrow, we should stay home" glossed as TOMORROW RAIN WE SHOULD HOME, the words
 * after IF are placed at 0 (tomorrow), 1 (rain), 2 (we) and 4 (home), so IF goes to
 * 0 — the front of the clause it governs. Taking the *earliest* rather than the next
 * surviving word is what makes this survive ASL reordering: TOMORROW came from four
 * words later in the input and is nonetheless where the clause now starts.
 *
 * If nothing after it survived, the fallback is just past the last-placed word that
 * came before it, and failing that the end. Both are guesses, and both keep the word
 * in the sentence, which is the property being defended — position is the prompt's
 * job and presence is this function's.
 *
 * Mutates nothing; returns a new gloss list.
 *
 * @param {string[]} inputWords the sentence as typed, chat-speak expanded
 * @param {string[]} glosses the model's raw gloss list
 * @param {string[]|null} [ar] the parallel Arabic list, kept aligned across inserts
 */
function restoreCritical(inputWords, glosses, ar) {
    const missing = missingCritical(inputWords, glosses);
    if (missing.length === 0) return { glosses, ar, restored: [] };

    const out = glosses.slice();
    // Arabic is positional, so an insert into the gloss list has to be an insert
    // here too, or every word after it is captioned with its neighbour's Arabic.
    const arOut = Array.isArray(ar) ? ar.slice() : ar;
    const restored = [];
    const lower = inputWords.map(w => String(w || '').trim().toLowerCase());

    for (const word of missing) {
        // Only restore what the vocabulary can actually show. A word with no clip
        // gains nothing from being inserted — it would arrive as a skip either way —
        // and inserting it would make an honest data gap look like a translation.
        if (!resolveGloss(word)) continue;
        const at = lower.indexOf(word);
        const placed = i => out.findIndex(g => coveredBy(lower[i], [g]));
        // The front of what it introduces.
        let index = -1;
        for (let i = at + 1; i < lower.length; i++) {
            const hit = placed(i);
            if (hit >= 0 && (index < 0 || hit < index)) index = hit;
        }
        if (index < 0) {
            // Nothing after it survived. Just past the last-placed word before it.
            for (let i = 0; i < at; i++) {
                const hit = placed(i);
                if (hit >= 0 && hit + 1 > index) index = hit + 1;
            }
        }
        if (index < 0) index = out.length;
        out.splice(index, 0, word);
        if (Array.isArray(arOut)) arOut.splice(index, 0, '');
        restored.push(word);
    }
    return { glosses: out, ar: arOut, restored };
}

/**
 * Turn the model's answer into the token list the animator is driven by.
 *
 * @param {string[]} glosses  ordered glosses from the model (or the rule engine)
 * @param {Record<string,string[]>} alts  simpler synonyms, keyed by gloss
 * @param {string[]} ar  parallel Arabic words, when the model was asked for them
 * @param {{context?:boolean}} [opts] `context: true` when the neighbouring glosses
 *   are a sentence, so a homograph can be read from them. False for a bare
 *   dictionary lookup, where SAW is the tool. See homographReading.
 */
function resolveTokens(glosses, alts, ar, opts = {}) {
    const tokens = [];
    const seenAdjacent = () => (tokens.length ? tokens[tokens.length - 1] : null);
    // A single gloss has no context by definition, whatever the caller says.
    const useContext = opts.context !== false && glosses.length > 1;

    glosses.forEach((raw, i) => {
        const g0 = String(raw || '').trim().toLowerCase();
        // The verb reading is chosen here, before resolution, because resolveGloss's
        // exact match would answer with the noun and never reach the lemma ladder.
        // `from` stays g0 — the caption shows the word the user wrote.
        const g = useContext
            ? homographReading(g0, String(glosses[i - 1] || '').trim().toLowerCase())
            : g0;
        if (!g) return;

        const modelArabic = Array.isArray(ar) && typeof ar[i] === 'string' ? ar[i].trim() : '';
        const push = (word, kind, via) => {
            const prev = seenAdjacent();
            // The rules collapse different inputs onto the same sign often enough
            // that a doubled gloss is common ("very good" -> good good), and the
            // same sign twice in a row reads as an error, not as emphasis.
            if (prev && prev.gloss === word) return;
            tokens.push({
                gloss: word,
                arabic: arabicFor(word) || modelArabic,
                kind,
                from: g0,
                via,
            });
        };

        const direct = resolveGloss(g);
        if (direct) {
            push(direct.word, 'sign', direct.via);
            for (const extra of direct.extra || []) push(extra, 'sign', 'split');
            return;
        }

        // Paraphrase-only fallback: the model's simpler wording, in its order.
        // Keyed on the model's own spelling, and refused for the closed class for
        // the same reason the store is — see NEVER_PARAPHRASE.
        const candidates = NEVER_PARAPHRASE.has(g0) || NEVER_PARAPHRASE.has(g)
            ? []
            : (Array.isArray(alts?.[g0]) ? alts[g0] : []);
        for (const alt of candidates) {
            const hit = resolveGloss(alt);
            if (hit) {
                push(hit.word, 'paraphrase', hit.via);
                for (const extra of hit.extra || []) push(extra, 'paraphrase', 'split');
                return;
            }
        }

        // Nothing signable. Carried so the caption can still show the word and
        // the UI can report it, which is the behaviour that already existed for
        // words with no clip. Deliberately not fingerspelled.
        tokens.push({ gloss: g0, arabic: modelArabic, kind: 'skip', from: g0, via: 'none' });
    });

    return tokens;
}

// ═══════════════════════════════════════════════════════
// Paraphrase repair
//
// A gloss with no clip anywhere is a hole in the sentence, so before giving up
// we ask once for plainer wording. One call covers every unknown word in the
// sentence, and every answer is remembered on disk by word — so a word costs at
// most one extra round trip in the lifetime of the install, and repeat sentences
// cost none. Fingerspelling is deliberately not used.
// ═══════════════════════════════════════════════════════
const PARA_PATH = path.join(CACHE_DIR, 'paraphrase.json');
/**
 * Bumped when PARA_SYSTEM changes, to retire paraphrases earned under the old one.
 *
 * This store is keyed by bare word and has no other expiry — a word is asked about
 * once in the lifetime of the install, which is the point of it. That also means a
 * bad entry is permanent, and one was: "mosque" -> ["prayer house", "muslim
 * church", "place of prayer"], which no prompt bump would ever have retired
 * because `PROMPT_VERSION` does not reach this file. Hence a version of its own.
 *
 * 2: PARA_SYSTEM now forbids naming what happens somewhere instead of the place.
 *
 * 3: grammar words are no longer asked about at all — see NEVER_PARAPHRASE — and
 * the store on this machine held the entries that made that necessary:
 * was -> ["existed","happened","occurred"], he -> ["him","that man","the guy"],
 * him -> ["that guy","that boy","that man"], be -> ["exist","live","stay"],
 * anymore -> ["now","any longer","nowadays"]. Every one of those is a permanent
 * meaning change for a word that simply has no sign, and the guard below stops them
 * being consulted — but the file is still full of them, and a version bump is the
 * only thing that empties it.
 */
const PARA_VERSION = 3;
const PARA_KEY = '__v';
let paraMap = null;

function paraLoad() {
    if (paraMap) return paraMap;
    try {
        paraMap = JSON.parse(fs.readFileSync(PARA_PATH, 'utf-8'));
        if (!paraMap || typeof paraMap !== 'object') paraMap = {};
    } catch {
        paraMap = {};
    }
    // An unversioned or stale file is discarded whole rather than migrated: the
    // entries are what the old prompt produced, and there is no way to tell the
    // good ones from the "prayer house" ones by looking at them.
    if (paraMap[PARA_KEY] !== PARA_VERSION) paraMap = { [PARA_KEY]: PARA_VERSION };
    return paraMap;
}

function paraSave() {
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const tmp = `${PARA_PATH}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(paraMap));
        fs.renameSync(tmp, PARA_PATH);
    } catch {
        /* best effort */
    }
}

const PARA_SYSTEM = [
    'For each word, give up to 3 much simpler everyday English words or two-word',
    'phrases that a beginner would know and that keep the meaning.',
    'Each answer must describe the same thing the word describes. Do not answer with',
    'something that happens there, something it is used for, or something it reminds',
    'you of: a mosque is a building, so "prayer house" is right and "pray" is wrong;',
    'a hospital is a building, not "sick". Keep the part of speech — a place stays a',
    'place, an action stays an action.',
    'If a word is a grammar word — a pronoun, an auxiliary like was or have, a modal,',
    'a preposition, a conjunction or a determiner — answer with an empty list. There',
    'is no synonym for "he" or "was", and a guess changes what the sentence says.',
    'Use only very common words. Answer with JSON only:',
    '{"word":["simpler","simpler2"],...}',
].join('\n');

/**
 * Words that must never be answered with a synonym, however plainly they are missing.
 *
 * A paraphrase is a good trade for a content word: nobody minds EMPORIUM being
 * signed as STORE, and the alternative is a hole in the sentence. It is a terrible
 * trade for a grammar word, because a grammar word has no synonym — it has a *job*,
 * and the nearest content word with a similar feel does a different job. Every
 * example in this project's bug reports is of that shape:
 *
 *   "I was going to go shopping" -> I HAPPEN GO SHOPPING   (was -> happened -> happen)
 *   "he said he will call"       -> THAT MAN SAY ...        (he  -> that man)
 *   "ask him to call me"         -> ASK THAT BOY CALL ME    (him -> that boy)
 *   "I don't want her here anymore" -> ... WANT NOT NOW     (anymore -> now)
 *
 * The last one inverts the sentence. None of them is a model failure: the model
 * returned the right word, and this layer replaced it because the vocabulary has no
 * clip for it. ASL genuinely has no copula and no separate HE, so "no sign for was"
 * is the honest report, and it is the one the user asked for — skip only what
 * genuinely has no sign, never substitute a different concept.
 *
 * Content words are deliberately absent, including the degree words ("too" -> VERY
 * keeps the meaning) and the wh-words (which are all in the vocabulary anyway, so
 * they never reach here). What is here is the closed class: pronouns, the copula and
 * the auxiliaries, the modals, the determiners, the plain prepositions, the
 * conjunctions, and the two scope words whose paraphrases were observed to invert a
 * sentence.
 */
const NEVER_PARAPHRASE = new Set([
    // copula and auxiliaries
    'be', 'been', 'being', 'am', 'is', 'are', 'was', 'were',
    'do', 'does', 'did', 'have', 'has', 'had', 'having',
    // modals — modality is not a synonym relation. WOULD is not MIGHT.
    'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
    // pronouns, in every case and reflexive
    'i', 'me', 'my', 'mine', 'myself', 'you', 'your', 'yours', 'yourself',
    'yourselves', 'he', 'him', 'his', 'himself', 'she', 'her', 'hers',
    'herself', 'it', 'its', 'itself', 'we', 'us', 'our', 'ours', 'ourselves',
    'they', 'them', 'their', 'theirs', 'themselves', 'one', 'ones',
    // determiners
    'a', 'an', 'the', 'this', 'that', 'these', 'those', 'each', 'every',
    // prepositions
    'of', 'to', 'at', 'in', 'on', 'for', 'with', 'from', 'by', 'about',
    'into', 'onto', 'over', 'under', 'off', 'out', 'up', 'down', 'through',
    'between', 'among', 'against', 'during', 'without', 'within',
    // conjunctions and subordinators
    'and', 'or', 'but', 'so', 'because', 'if', 'than', 'then', 'as',
    'while', 'when', 'unless', 'until', 'although', 'though', 'whether',
    // scope words whose observed paraphrases inverted the sentence
    'anymore', 'longer', 'neither', 'nor', 'either',
]);

/**
 * Replace caption-only tokens with signable paraphrases where we can.
 * Mutates and returns `tokens`. Never throws; on any failure the holes stay.
 */
async function repairSkips(tokens, deadline, onStage) {
    // A grammar word is left exactly as it is, which means it stays in the skip list
    // and is reported as having no sign. That is the whole fix: the word is not lost,
    // it is named, and nothing invented a concept for it. See NEVER_PARAPHRASE.
    const skips = tokens.filter(t => t.kind === 'skip'
        && !NEVER_PARAPHRASE.has(String((t && (t.from || t.gloss)) || '').trim().toLowerCase()));
    if (skips.length === 0) return tokens;

    const store = paraLoad();
    const apply = (token, options) => {
        for (const alt of options || []) {
            const hit = resolveGloss(alt);
            if (hit) {
                token.gloss = hit.word;
                token.arabic = arabicFor(hit.word) || token.arabic;
                token.kind = 'paraphrase';
                token.via = hit.via;
                // Every word the paraphrase resolved to, not only the first —
                // `resolveTokens` already does this at both of its own call sites
                // (see `direct.extra` and the alt loop) and this one silently did
                // not. "mosque" is not in the vocabulary and the store offers
                // "prayer house"; resolveGloss answers { word:'pray',
                // extra:['house'], via:'split' }, so keeping the first word alone
                // turned a building into an activity. That is the reported
                // "How to go to the mosque?" -> PRAY TO GO HOW: nothing invented
                // PRAY, a two-word paraphrase lost its second half. A paraphrase
                // arrives whole or it is not a paraphrase of that word.
                const extras = (hit.extra || []).map(extra => ({
                    gloss: extra,
                    arabic: arabicFor(extra) || '',
                    kind: 'paraphrase',
                    from: token.from,
                    via: hit.via,
                }));
                if (extras.length) {
                    const at = tokens.indexOf(token);
                    // One splice, in order. Inserting them one at a time each
                    // "right after the token" would reverse them.
                    if (at >= 0) tokens.splice(at + 1, 0, ...extras);
                }
                return true;
            }
        }
        return false;
    };

    // Whatever is already on disk is free, so spend it before deciding to call.
    const unresolved = skips.filter(t => !apply(t, store[t.from]));
    if (unresolved.length === 0) return tokens;
    // A word we asked about before and got nothing usable for is not worth a
    // second call; the empty array on disk records that.
    const toAsk = [...new Set(unresolved.filter(t => store[t.from] === undefined).map(t => t.from))];
    if (toAsk.length === 0 || !GROQ_KEY || Date.now() > deadline - 400) return tokens;

    // Marked here rather than at the call site: everything above this line is free,
    // and a stage the user sees for 0 ms is noise on the pill.
    if (typeof onStage === 'function') onStage('paraphrasing', { total: toAsk.length });

    const messages = [
        { role: 'system', content: PARA_SYSTEM },
        { role: 'user', content: `Words: ${toAsk.join(', ')}` },
    ];
    for (const model of candidateModels()) {
        try {
            const answer = await callModel(model, messages, deadline);
            let dirty = false;
            for (const w of toAsk) {
                const opts = Array.isArray(answer?.[w]) ? answer[w].map(String) : [];
                store[w] = opts;
                dirty = true;
            }
            if (dirty) paraSave();
            for (const t of unresolved) apply(t, store[t.from]);
            return tokens;
        } catch (err) {
            if (!err.retry) break;
        }
    }
    return tokens;
}

// ═══════════════════════════════════════════════════════
// Entry point
// ═══════════════════════════════════════════════════════
/**
 * @param {string} sentence  raw user input, English or Arabic
 * @param {{literal?:boolean, grammar?:'asl'|'english', vocabulary?:object[],
 *   paraphrase?:boolean}} [opts]
 * @returns {Promise<{tokens:object[], words:string[], arabic:string[],
 *   skipped:object[], provider:string, model:string|null, source:string,
 *   grammar:string, cached:boolean, latencyMs:number}>}
 */
export async function translateToGloss(sentence, opts = {}) {
    const started = Date.now();
    if (opts.vocabulary && !vocabIndex) setVocabulary(opts.vocabulary);

    // Progress marks are decoration on work that has to happen anyway, so a caller
    // that does not pass one costs nothing and a callback that throws must not be
    // able to fail a translation.
    const stage = (name, detail) => {
        if (typeof opts.onStage !== 'function') return;
        try { opts.onStage(name, detail); } catch { /* never the caller's problem */ }
    };

    const literal = opts.literal === true;
    // Which grammar the answer is written in. Lenient like `literal` and `mode` at
    // the endpoint: anything that is not the word 'english' is ASL, so a caller
    // that never heard of the option — the dictionary page, the lesson player, the
    // benches — keeps exactly the behaviour it had.
    const grammar = opts.grammar === 'english' ? 'english' : 'asl';
    const normalized = normalizeSentence(sentence);
    // Chat spellings are expanded once, here, so every path below — the fast
    // paths, the prompt sent to Groq, and the offline rule engine — sees the same
    // sentence. Not in literal mode: a dictionary lookup means "sign exactly
    // this", and there "u" is the letter U.
    const typed = normalized ? normalized.split(' ') : [];
    const words = literal ? typed : expandChatSpeak(typed);
    // What Groq is shown. The cache key and the `rewritten` flag below still use
    // the sentence as typed, so expanding a spelling correctly counts as a rewrite
    // and does not collide with a different sentence's cache entry.
    const asked = words.join(' ');

    const finish = (tokens, extra) => {
        const signable = tokens.filter(t => t.kind !== 'skip');
        const glossed = signable.map(t => t.gloss);
        const out = {
            tokens,
            words: glossed,
            arabic: signable.map(t => t.arabic || ''),
            skipped: tokens.filter(t => t.kind === 'skip').map(t => ({ word: t.gloss, reason: 'no_sign' })),
            // True when the sign order is no longer the words as typed — which is
            // the only case where the animation cache needs a new identity. The
            // caller keys on this, so a dictionary lookup or a single word keeps
            // whatever is already on disk.
            rewritten: glossed.join(' ') !== normalized,
            provider: 'groq',
            model: null,
            // Which grammar this answer is in. Reported rather than inferred: the
            // page shows one of two switch positions as the one that produced what
            // is on screen, and a fast path that never asked a model still has to
            // be able to say which mode asked for it.
            grammar,
            // What the model understood the input to mean, when a model was asked.
            // Empty on every fast path — there is nothing to report about a
            // dictionary lookup.
            meaning: '',
            cached: false,
            latencyMs: Date.now() - started,
            ...extra,
        };
        // Counted here rather than at each return because there are eight of them,
        // and an uncounted one would understate exactly the path that got taken.
        stats.calls += 1;
        stats.totalMs += out.latencyMs;
        if (out.rewritten) stats.rewrote += 1;
        stats.bySource[out.source] = (stats.bySource[out.source] || 0) + 1;
        if (out.model) stats.byModel[out.model] = (stats.byModel[out.model] || 0) + 1;
        return out;
    };

    if (words.length === 0) return finish([], { provider: 'none', source: 'empty' });

    // ── Fast paths, no network ────────────────────────────────────────────────
    // A dictionary lookup means "sign exactly this", so reordering it would be
    // wrong as well as slow: "a" there is the letter A, not an article. The
    // vocabulary has multi-word entries, so an exact phrase hit stays one sign.
    if (literal) {
        const asPhrase = known(normalized);
        // No homograph re-reading here: "sign exactly this" includes "sign SAW as
        // the saw". The dictionary page is the caller.
        return finish(resolveTokens(asPhrase ? [normalized] : words, {}, null, { context: false }), {
            provider: 'none',
            source: 'literal',
        });
    }
    // "thank you", "a lot", "good morning" — one sign each, checked before
    // anything splits the input, so the commonest phrases cost nothing at all.
    // `asked` is checked too, so "thank u" reaches the single THANK YOU sign
    // instead of being signed as two words.
    if (known(normalized)) {
        return finish(resolveTokens([normalized], {}, null, { context: false }), { provider: 'none', source: 'phrase' });
    }
    if (asked !== normalized && known(asked)) {
        return finish(resolveTokens([asked], {}, null, { context: false }), { provider: 'none', source: 'phrase' });
    }
    // One or two words have no structure to fix. Skipping the call here is what
    // keeps single-word translation as fast as it was before any of this existed.
    //
    // The Arabic clause matters more than it looks. A single Arabic word is the
    // dictionary page's whole use of this layer, and English `known()` never
    // matches one — so before this it fell all the way through to the model, which
    // was invisible while a failed gloss still answered from the rule engine and is
    // a 503 now that it does not.
    if (words.length <= 2 && words.every(w => signableAlone(w))) {
        return finish(resolveTokens(words, {}, null), { provider: 'none', source: 'direct' });
    }

    // ── Cache ─────────────────────────────────────────────────────────────────
    const key = cacheKey(normalized, literal, grammar);
    const cached = memGet(key) || diskGet(key);
    if (cached && outdatedByVocabulary(cached)) {
        // An entry the vocabulary has moved on from is worse than no entry: it is
        // the reason a word the background acquirer had just downloaded kept being
        // reported as having no sign. Dropped from memory so the rejection is not
        // repeated on every later request; the disk copy is overwritten by the
        // answer this call is about to produce.
        memCache.delete(key);
        stats.stale += 1;
    } else if (cached) {
        memSet(key, cached);
        // A cached fallback is still a fallback. Reporting it as an ordinary cache
        // hit would let a run that never reached Groq look like one that had, and
        // "did anything reach the model" is the question the source counts exist to
        // answer.
        const fromRules = String(cached.provider || '').startsWith('rules');
        return finish(cached.tokens, {
            provider: cached.provider || 'groq',
            model: cached.model || null,
            meaning: cached.meaning || '',
            source: fromRules ? 'rules-cache' : 'cache',
            cached: true,
        });
    }

    // ── Groq ──────────────────────────────────────────────────────────────────
    const deadline = started + TOTAL_BUDGET_MS;
    if (GROQ_KEY) {
        // Awaited now, where it used to be fire-and-forget. candidateModels() only
        // returns ids that actually came back from /models, so skipping discovery
        // leaves nothing to try at all; and against a 40 s budget a one-off
        // discovery round trip on the first sentence is affordable where it was not
        // against 5.2 s.
        await discoverModels();

        const wantArabic = ARABIC_RE.test(sentence);
        const messages = [
            // One prompt, the selected one. Both modes read the same imperfect
            // input the same way; only the shape of the answer differs.
            { role: 'system', content: SYSTEM_PROMPTS[grammar] },
            { role: 'user', content: buildUserMessage(asked, words, wantArabic) },
        ];

        const errors = [];
        // Two sweeps of the list, not one. A model that timed out or overran its
        // token cap on the first pass usually answers on the second, and the
        // alternative to trying again is failing the request outright — there is no
        // rule engine underneath this any more. The budget is still what stops us.
        const ids = candidateModels();
        const attempts = ids.concat(ids);
        for (let i = 0; i < attempts.length; i++) {
            const model = attempts[i];
            if (Date.now() > deadline - 300) break;
            // Which try is in flight, for the progress pill. A number and a total,
            // never the model name or the sentence — see progress.js on why.
            stage('understanding', { index: i + 1, total: attempts.length });
            try {
                const answer = await callModel(model, messages, deadline);
                const list = Array.isArray(answer?.gloss)
                    ? answer.gloss
                    : Array.isArray(answer?.glosses) ? answer.glosses : null;
                if (!list || list.length === 0) throw Object.assign(new Error('no gloss'), { retry: true });

                // What the model understood the sentence to say. Carried through to
                // the response receipt: "use online ai to understand the phrase and
                // tell what it's saying" is a thing the user asked to see, and it is
                // also the single most useful line in a log when a gloss reads oddly.
                const meaning = typeof answer?.meaning === 'string'
                    ? answer.meaning.trim().replace(/\s+/g, ' ').slice(0, 300)
                    : '';

                // A meaning-critical word the model dropped is put back before
                // resolution, so it goes down the same ladder every other gloss does
                // and is reported the same way if it has no clip. See
                // restoreCritical: only IF/NOT/BECAUSE-class words, only when the
                // vocabulary can show them.
                const repaired = restoreCritical(words, list, answer.ar);
                let tokens = resolveTokens(repaired.glosses, answer.alt || answer.alts || {}, repaired.ar);
                // Provenance, so the probes and the receipt can say "the AI lost this
                // and we put it back" rather than crediting it to the model.
                if (repaired.restored.length) {
                    const put = new Set(repaired.restored);
                    for (const t of tokens) if (put.has(t.from)) t.via = 'restored';
                }
                if (opts.paraphrase !== false) tokens = await repairSkips(tokens, deadline, stage);

                if (tokens.some(t => t.kind !== 'skip')) {
                    const record = { tokens, provider: 'groq', model, meaning };
                    memSet(key, record);
                    diskSet(key, record);
                    return finish(tokens, { model, source: 'groq', meaning });
                }
                // Nothing signable at all usually means the model answered in a
                // language or register we cannot map. That is the next model's turn.
                errors.push(`${model}: nothing signable`);
            } catch (err) {
                errors.push(err.message);
                if (!err.retry) break;
            }
        }
        if (errors.length) {
            lastError = errors[errors.length - 1];
        }

        // Every model, twice, and none of them answered. This used to fall through
        // to the rule engine and return its output as though a model had produced
        // it. It no longer does: the caller answers 503 and the user retries, which
        // is the honest report and leaves no wrong gloss in the cache.
        if (!ALLOW_RULES) {
            const e = new Error(errors.length ? errors[errors.length - 1] : 'no model answered');
            e.glossFailed = true;
            e.attempts = errors.slice(-4);
            throw e;
        }
    }

    // ── Offline ───────────────────────────────────────────────────────────────
    // Reachable two ways only: no key at all, or SIGNAI_GLOSS_ALLOW_RULES=1. See
    // ALLOW_RULES. Reordered and thinned by rule, then resolved the same way.
    let tokens = resolveTokens(ruleGloss(words), {}, null);
    if (GROQ_KEY && opts.paraphrase !== false) tokens = await repairSkips(tokens, deadline, stage);
    const provider = GROQ_KEY ? 'rules' : 'rules-nokey';
    // Not cached, in memory or on disk. A rule gloss is not an answer to remember:
    // caching it is what made one sentence translate two different ways depending on
    // which request happened to reach the model.
    return finish(tokens, { provider, source: provider });
}

export function glossStats() {
    return {
        calls: stats.calls,
        rewrote: stats.rewrote,
        // Cumulative, so two readings a few requests apart give the exact time the
        // gloss layer cost over that window. The harness subtracts it from cold
        // latency: a Groq round trip is real time the word-by-word path never
        // spent, and hiding it inside one total would make the comparison a
        // referendum on the network instead of on this code.
        totalMs: stats.totalMs,
        avgMs: stats.calls ? Math.round(stats.totalMs / stats.calls) : 0,
        // Cached glosses thrown away because the vocabulary moved on. Should be a
        // trickle; a number close to `calls` means something is churning the
        // vocabulary and the cache is not being used at all.
        stale: stats.stale,
        bySource: { ...stats.bySource },
        byModel: { ...stats.byModel },
    };
}

export function resetGlossStats() {
    stats.calls = 0;
    stats.rewrote = 0;
    stats.totalMs = 0;
    stats.stale = 0;
    stats.bySource = Object.create(null);
    stats.byModel = Object.create(null);
}

/** Small snapshot for health checks; deliberately never includes the key. */
export function glossStatus() {
    return {
        enabled: !!GROQ_KEY,
        // Real ids only. Empty means /models has not answered yet, which now means
        // no model can be asked — the preference list is fragments, not ids, and
        // showing them here read as "these are being used" when they never were.
        models: modelList ? modelList.slice(0, 6) : [],
        preferred: stickyModel,
        // How many of `wanted` exist on the account. null means /models has not
        // answered yet; 0 means every model being used is one the tail ranking
        // chose rather than one anybody asked for, which is worth seeing before
        // wondering why the glosses read oddly.
        preferredMatched,
        wanted: MODEL_PREFERENCE.slice(),
        // False is the normal, correct state: a failed gloss fails the request.
        allowRules: ALLOW_RULES,
        cooling: [...cooling.keys()],
        vocabulary: vocabIndex ? vocabIndex.size : 0,
        memCached: memCache.size,
        lastError,
        calls: glossStats(),
    };
}

/**
 * Internals a check needs to reach, and nothing else should.
 *
 * The two spelling maps are the kind of thing that is easy to get subtly wrong in
 * a way no end-to-end assertion catches — an entry whose key is itself in the
 * vocabulary, or an expansion that quietly costs a single sign two clips. They
 * are exported so those properties can be asserted directly rather than inferred
 * from a translated sentence.
 */
export const __internals = {
    expandChatSpeak,
    resolveGloss,
    lemmaCandidates,
    CHAT_SPEAK,
    SIGN_VARIANTS,
    known,
    // Exposed for the tests that pin the two modes apart: that exactly one prompt
    // is sent, that the English one carries none of the ASL ordering rules, and
    // that a mode is a cache-key segment rather than a new prompt version.
    SYSTEM_PROMPTS,
    cacheKey,
    PROMPT_VERSION,
    PARA_VERSION,
    // The three tables the resolution ladder gained, and the meaning-preservation
    // pass. `auditMeaning` is what lets a probe say which of two different bugs it
    // is looking at — the AI dropping a word, or the word having no clip — which was
    // being guessed at from a printed gloss before.
    IRREGULAR_VERBS,
    VERB_HOMOGRAPHS,
    NEVER_PARAPHRASE,
    MEANING_CRITICAL,
    homographReading,
    restoreCritical,
    missingCritical,
    auditMeaning,
};


