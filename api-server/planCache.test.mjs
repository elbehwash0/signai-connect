/**
 * Checks for planCache.js — the typed-sentence → animation pointer.
 *
 * Run:  node planCache.test.mjs
 *
 * The pointer is the one cache that is allowed to be wrong, so most of what
 * matters here is what happens when it is: a bad record has to read as a miss,
 * a dropped pointer has to stay dropped, and nothing may throw. It writes to a
 * temp directory and touches nothing else.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'plancache-'));
process.env.SIGNAI_PLAN_CACHE_DIR = DIR;

const planCache = await import('./planCache.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }
const files = () => {
    try { return fs.readdirSync(DIR).filter(n => n.endsWith('.json')); }
    catch { return []; }
};

// ── 1. Store and fetch ───────────────────────────────────────────────────────
group('1. a pointer survives being written and read');
{
    check('an empty cache misses', planCache.get('nothing-here') === null);
    const rec = planCache.set('k1', 'anim_aaa', { sentence: 'hello', mode: 'sprite' });
    check('setting returns the record it stored', rec && rec.sessionId === 'anim_aaa',
        JSON.stringify(rec));
    check('it carries a timestamp', rec && typeof rec.at === 'number');
    check('and the extra fields the caller passed', rec && rec.sentence === 'hello');
    check('getting it back gives the session', planCache.get('k1').sessionId === 'anim_aaa');
    check('one file per pointer', files().length === 1, files().join(','));
    check('no temp file was left behind',
        !fs.readdirSync(DIR).some(n => n.endsWith('.tmp')), fs.readdirSync(DIR).join(','));
}

// ── 2. Restarting the server keeps the pointers ──────────────────────────────
group('2. the disk copy is what makes a restart cheap');
{
    // A fresh import is the closest thing to a restart available in one process:
    // the module's memory map starts empty, so anything answered now came off
    // disk. The query string defeats the ESM module cache.
    const reloaded = await import(`./planCache.js?restart=${Date.now()}`);
    const before = reloaded.planCacheStats();
    check('the new instance starts with an empty memory map', before.memory === 0,
        `${before.memory}`);
    const hit = reloaded.get('k1');
    check('but still answers from disk', hit && hit.sessionId === 'anim_aaa',
        JSON.stringify(hit));
    const after = reloaded.planCacheStats();
    check('and counts it as a disk hit', after.diskHits === 1, JSON.stringify(after));
    check('promoting it into memory, so the next read is free', after.memory === 1,
        `${after.memory}`);
}

// ── 3. A record that is not usable is a miss, never an error ─────────────────
group('3. anything unusable reads as a miss');
{
    fs.writeFileSync(path.join(DIR, 'truncated.json'), '{"sessionId":"anim_');
    check('a half-written file misses', planCache.get('truncated') === null);

    fs.writeFileSync(path.join(DIR, 'wrongshape.json'), JSON.stringify({ sessionId: 42 }));
    check('a record with a non-string session misses', planCache.get('wrongshape') === null);

    fs.writeFileSync(path.join(DIR, 'notasession.json'),
        JSON.stringify({ sessionId: '../../etc/passwd' }));
    check('a session that is not an anim_ directory misses',
        planCache.get('notasession') === null);

    check('an empty key misses without touching disk', planCache.get('') === null);
    check('setting with no key stores nothing', planCache.set('', 'anim_x') === null);
    check('setting with no session stores nothing', planCache.set('k9', '') === null);
    check('setting a session that is not an anim_ directory stores nothing',
        planCache.set('k9', 'passwd') === null && planCache.get('k9') === null);
}

// ── 4. Dropping one ─────────────────────────────────────────────────────────
group('4. a pointer that turned out to be wrong stays gone');
{
    planCache.set('k2', 'anim_bbb');
    check('it is there first', planCache.get('k2') !== null);
    check('removing reports that it removed something', planCache.remove('k2') === true);
    check('and it is gone from memory and disk', planCache.get('k2') === null);
    check('the file is gone too', !files().includes('k2.json'), files().join(','));
    check('removing it twice is not an error', planCache.remove('k2') === false);
}

// ── 5. Forgetting everything aimed at deleted directories ────────────────────
group('5. clearing animations clears the pointers that named them');
{
    planCache.set('p1', 'anim_gone');
    planCache.set('p2', 'anim_gone');
    planCache.set('p3', 'anim_kept');
    const removed = planCache.forgetSessions(['anim_gone']);
    check('both pointers to the deleted animation went', removed >= 2, `${removed}`);
    check('by key', planCache.get('p1') === null && planCache.get('p2') === null);
    check('and the pointer to a surviving animation stayed',
        planCache.get('p3') && planCache.get('p3').sessionId === 'anim_kept');
    check('an empty list is a no-op', planCache.forgetSessions([]) === 0);
    check('so is a list of nothing but blanks',
        planCache.forgetSessions([null, undefined, '']) === 0);

    // An unreadable pointer can never be used again, and this is the only pass
    // that looks at these files as a set — so it is also the only chance to
    // collect them.
    fs.writeFileSync(path.join(DIR, 'garbage.json'), 'not json at all');
    planCache.forgetSessions(['anim_kept']);
    check('and an unreadable file was collected on the way past',
        !files().includes('garbage.json'), files().join(','));
}

// ── 6. Wiping ────────────────────────────────────────────────────────────────
group('6. a full clear leaves nothing');
{
    planCache.set('w1', 'anim_1');
    planCache.set('w2', 'anim_2');
    const n = planCache.clear();
    check('it reports what it deleted', n >= 2, `${n}`);
    check('nothing answers afterwards',
        planCache.get('w1') === null && planCache.get('w2') === null);
    check('and no files are left', files().length === 0, files().join(','));
    check('the memory map is empty too', planCache.planCacheStats().memory === 0);
    check('clearing an empty cache is not an error', planCache.clear() === 0);
}

// ── 7. Eviction ──────────────────────────────────────────────────────────────
group('7. the memory map is bounded and least-recently-*used* wins');
{
    planCache.clear();
    // MEM_MAX is 500. Write past it, keeping one key warm by reading it, and the
    // warm key has to survive: an insertion-ordered Map evicts the oldest write,
    // which would drop the sentence being retyped most.
    planCache.set('warm', 'anim_warm');
    for (let i = 0; i < 400; i++) planCache.set(`cold${i}`, `anim_c${i}`);
    check('the warm key reads back', planCache.get('warm') !== null);   // and is promoted
    for (let i = 400; i < 620; i++) planCache.set(`cold${i}`, `anim_c${i}`);

    const stats = planCache.planCacheStats();
    check('the memory map did not grow without bound', stats.memory <= 500,
        `${stats.memory}`);

    // "It answers" is not the claim — the disk copy would answer either way. The
    // claim is that it answered *without touching disk*, which is only true if the
    // read above moved it out of eviction range.
    const warm = planCache.get('warm');
    const afterWarm = planCache.planCacheStats();
    check('and the key that kept being read is still in memory',
        warm !== null && afterWarm.diskHits === stats.diskHits,
        `diskHits ${stats.diskHits} → ${afterWarm.diskHits}`);
    // The counterpart: a key written before it and never read again did fall out,
    // so the bound is doing something and the check above is not vacuous.
    const evicted = planCache.planCacheStats().diskHits;
    planCache.get('cold0');
    check('while a cold key of the same age was evicted and came off disk',
        planCache.planCacheStats().diskHits === evicted + 1,
        `diskHits ${evicted} → ${planCache.planCacheStats().diskHits}`);

    check('the disk copy kept everything', stats.onDisk >= 620, `${stats.onDisk}`);
    check('the stats name the directory in use', stats.dir === DIR, stats.dir);
    planCache.clear();
}

console.log(`\n${pass} passed, ${failures.length} failed`);
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* temp dir */ }
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL PLAN CACHE CHECKS PASSED');
