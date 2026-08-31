/**
 * Checks for localGuard.js — who may run the operator tools, and what a word may
 * look like on the way to a command line.
 *
 * Run:  node localGuard.test.mjs
 *
 * Two independent properties, so two halves.
 *
 * Section 3 is the one worth reading. `isLocalRequest` reads
 * `req.socket.remoteAddress` and never `req.ip`, because the two are equal only
 * while Express's `trust proxy` is off — turn it on for any unrelated reason and
 * `req.ip` becomes `X-Forwarded-For`, a header the caller writes. A guard that
 * read it would keep passing a test that only sent honest requests, so the test
 * sends dishonest ones: a LAN peer claiming loopback in every header and property
 * a well-meaning refactor might reach for.
 *
 * Section 8 exists because sections 5-7 could all pass while still admitting a
 * shell metacharacter, if the validators and the interpolation check ever drifted
 * apart. It asserts the join between them rather than either side.
 */

import os from 'os';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    ANIMATOR_ACTIONS,
    LOCAL_ONLY_MESSAGE,
    MAX_WORDS,
    MAX_WORD_LEN,
    assertShellSafe,
    canonicalAddress,
    forgetOwnAddresses,
    isLocalAddress,
    isLocalRequest,
    isSafeAction,
    localOnly,
    safeWords,
} from './localGuard.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }

/** A request as Express hands one over: the peer address lives on the socket. */
const reqFrom = (remoteAddress, extra = {}) => ({ socket: { remoteAddress }, ...extra });

/** Enough of a response to see which branch a guarded handler took. */
function fakeRes() {
    const res = { statusCode: 200, body: null };
    res.status = code => { res.statusCode = code; return res; };
    res.json = payload => { res.body = payload; return res; };
    return res;
}

// Reserved for documentation (RFC 5737), so no interface on any machine running
// this test can hold one. Anything the guard says about these is about the rule,
// not about the host that happened to run it.
const ELSEWHERE = ['192.0.2.1', '198.51.100.7', '203.0.113.9'];

/** One real non-loopback address of this machine, or null on a host with none. */
function ownExternalAddress() {
    for (const list of Object.values(os.networkInterfaces() || {})) {
        for (const iface of list || []) {
            if (iface && !iface.internal && typeof iface.address === 'string') return iface.address;
        }
    }
    return null;
}

// ── 1. What counts as this machine ───────────────────────────────────────────
group('1. loopback and this machine\'s own interfaces count as local');
{
    check('IPv4 loopback', isLocalAddress('127.0.0.1'));
    check('the whole 127/8 block, since a client may use any of it',
        isLocalAddress('127.0.0.53') && isLocalAddress('127.1.2.3'));
    check('IPv6 loopback', isLocalAddress('::1'));

    // A v4 peer on a dual-stack listener arrives spelled like this, which is what
    // Node reports when the server binds :: and the browser connects to 127.0.0.1.
    check('a v4-mapped v6 peer is the same address', isLocalAddress('::ffff:127.0.0.1'));
    check('and case in the mapping prefix changes nothing', isLocalAddress('::FFFF:127.0.0.1'));

    // A link-local address carries the interface it belongs to. Comparing raw
    // strings would make the verdict depend on which stack the client used.
    check('a zone id is not part of the address',
        canonicalAddress('fe80::1%eth0') === 'fe80::1');
    check('and surrounding whitespace is not either',
        canonicalAddress('  ::1 ') === '::1');
    check('a non-string address is no address at all',
        canonicalAddress(undefined) === '' && canonicalAddress(null) === ''
        && canonicalAddress(42) === '');

    const own = ownExternalAddress();
    if (own === null) {
        check('this host has no external interface, so that half is untestable here', true);
    } else {
        // Load-bearing: VITE_SIGN_API_URL may point at a LAN address so the panel
        // can be demoed from a phone, and the browser on this machine then connects
        // from this address too. Refusing it would refuse the operator's own page.
        check('so is an address this machine actually answers on', isLocalAddress(own), own);
        forgetOwnAddresses();
        check('and still is after the memo is dropped, because it is rebuilt on demand',
            isLocalAddress(own), own);
    }
}

// ── 2. What does not ─────────────────────────────────────────────────────────
group('2. every other host is refused, including the ones that look harmless');
{
    for (const addr of ELSEWHERE) {
        check(`${addr} is not this machine`, !isLocalAddress(addr));
    }
    // The two that read as "local" to a human and are not: a private LAN address
    // this machine does not hold, and the address family's own shorthand.
    check('a private LAN address that is not ours is still not ours',
        !isLocalAddress('10.44.7.99') || ownExternalAddress() === '10.44.7.99');
    check('the wildcard :: is what a socket binds to, never what a peer connects from',
        !isLocalAddress('::'));
    check('and neither is 0.0.0.0', !isLocalAddress('0.0.0.0'));

    check('an empty address is refused', !isLocalAddress(''));
    check('a non-string address is refused',
        !isLocalAddress(undefined) && !isLocalAddress(null) && !isLocalAddress({}));
    // Not a parser: anything that is not recognisably one of ours is refused,
    // rather than normalised until it resembles one.
    check('so is something merely shaped like loopback',
        !isLocalAddress('127.0.0.1.evil.example') && !isLocalAddress('0127.0.0.1'));
    check('and a hostname, which is a name and not an address',
        !isLocalAddress('localhost'));
}

// ── 3. The answer comes from the connection, not from the caller ──────────────
group('3. the verdict is read off the socket, so the caller cannot type it');
{
    check('a request from loopback is local', isLocalRequest(reqFrom('127.0.0.1')));
    check('a request from elsewhere is not', !isLocalRequest(reqFrom(ELSEWHERE[0])));

    // Older Node and some middleware expose the socket as `connection`.
    check('the legacy connection property is read too',
        isLocalRequest({ connection: { remoteAddress: '::1' } }));

    // The refactor this is here to survive: someone enables `trust proxy`, `req.ip`
    // starts returning X-Forwarded-For, and a guard that read it starts trusting
    // a header. Every field below is attacker-controlled.
    const spoofed = reqFrom(ELSEWHERE[1], {
        ip: '127.0.0.1',
        ips: ['127.0.0.1'],
        hostname: 'localhost',
        headers: {
            'x-forwarded-for': '127.0.0.1',
            'x-real-ip': '::1',
            host: 'localhost:3001',
            origin: 'http://localhost:5173',
            referer: 'http://localhost:5173/admin',
        },
    });
    check('a LAN peer claiming loopback in X-Forwarded-For is still a LAN peer',
        !isLocalRequest(spoofed));
    check('and claiming it in req.ip changes nothing either', !isLocalRequest(spoofed));

    // A request with no socket is not one this server accepted off a TCP
    // connection, and the safe direction for a check like this is closed.
    check('no socket is a refusal, not a pass', !isLocalRequest({}));
    check('nor does a socket without an address pass',
        !isLocalRequest({ socket: {} }) && !isLocalRequest({ socket: { remoteAddress: 42 } }));
    check('and neither does no request at all',
        !isLocalRequest(undefined) && !isLocalRequest(null) && !isLocalRequest('127.0.0.1'));
}

// ── 4. The wrapper ───────────────────────────────────────────────────────────
group('4. localOnly runs the handler for this machine and refuses everyone else');
{
    let ran = 0;
    const handler = (req, res) => { ran++; return res.json({ status: 'ok' }); };

    const okRes = fakeRes();
    localOnly(handler)(reqFrom('127.0.0.1'), okRes);
    check('a local request reaches the handler', ran === 1 && okRes.body?.status === 'ok',
        JSON.stringify(okRes.body));
    check('and keeps its own status code', okRes.statusCode === 200, String(okRes.statusCode));

    const noRes = fakeRes();
    localOnly(handler)(reqFrom(ELSEWHERE[0]), noRes);
    check('a remote request does not reach it at all', ran === 1, `ran ${ran}`);
    // 403 rather than 404: the endpoint exists and the caller is simply not where
    // it has to be. Hiding that makes the operator's own misconfiguration —
    // VITE_SIGN_API_URL pointing at a second machine — unreadable.
    check('it is told so with a 403', noRes.statusCode === 403, String(noRes.statusCode));
    check('and the message says where the tool runs',
        noRes.body?.status === 'error' && noRes.body?.message === LOCAL_ONLY_MESSAGE,
        JSON.stringify(noRes.body));

    // The refusal the operator most often causes is their own, so it is logged.
    const seen = [];
    localOnly(handler, addr => seen.push(addr))(reqFrom('::ffff:198.51.100.7'), fakeRes());
    check('the refusal is reported to the caller-supplied logger', seen.length === 1);
    check('with the address canonicalised, not as it arrived',
        seen[0] === '198.51.100.7', JSON.stringify(seen));

    const noAddr = [];
    localOnly(handler, addr => noAddr.push(addr))({}, fakeRes());
    check('an unreadable address is reported as unknown rather than blank',
        noAddr[0] === 'unknown', JSON.stringify(noAddr));

    // A log is not allowed to turn a refusal into a crash — which, on a route
    // reached before any error handler, would be a 500 where a 403 belonged.
    const throwingRes = fakeRes();
    let threw = false;
    try {
        localOnly(handler, () => { throw new Error('log sink is gone'); })(
            reqFrom(ELSEWHERE[2]), throwingRes);
    } catch { threw = true; }
    check('a logger that throws does not break the refusal', !threw);
    check('which still comes back as a 403', throwingRes.statusCode === 403,
        String(throwingRes.statusCode));

    // Express passes (req, res, next); the wrapper must not swallow the rest.
    let sawNext = null;
    localOnly((req, res, next) => { sawNext = next; return res.json({ status: 'ok' }); })(
        reqFrom('::1'), fakeRes(), 'the next function');
    check('extra arguments are handed through to the handler',
        sawNext === 'the next function', String(sawNext));
}

// ── 5. The action allow-list ─────────────────────────────────────────────────
group('5. only the seven animator flags the panel offers are accepted');
{
    for (const action of ANIMATOR_ACTIONS) {
        check(`--${action} is offered and accepted`, isSafeAction(action));
    }
    check('the list is frozen, so a caller cannot push onto it',
        Object.isFrozen(ANIMATOR_ACTIONS));

    // Left out on purpose, and each for its own reason: --daemon would start a
    // second animator competing with the live one for the camera and the model,
    // and --output / --output-frames take a path, which is a filesystem write
    // wearing a flag.
    for (const action of ['daemon', 'demo', 'output', 'output-frames']) {
        check(`--${action} is not offered, so it is not accepted`, !isSafeAction(action));
    }
    check('nor is a flag spelled with its dashes', !isSafeAction('--status'));
    check('nor one with anything appended',
        !isSafeAction('status ') && !isSafeAction('status&') && !isSafeAction('status status'));
    check('nor the empty string, nor a non-string',
        !isSafeAction('') && !isSafeAction(undefined) && !isSafeAction(null)
        && !isSafeAction(['status']));
    // A Set holds own properties only, so nothing inherited can pass as a member.
    check('nor a name borrowed from Object.prototype',
        !isSafeAction('constructor') && !isSafeAction('toString')
        && !isSafeAction('hasOwnProperty'));

    // The panel and the guard must agree or a button in the UI 400s. Read from
    // the source rather than restated, so drift is a failure and not a surprise.
    const panel = fs.readFileSync(
        path.join(HERE, '..', 'frontend', 'src', 'components', 'AIToolsPanel.tsx'), 'utf8');
    const block = panel.match(/const ACTIONS = \[([\s\S]*?)\n\];/);
    const offered = [...(block?.[1] ?? '').matchAll(/value:\s*'([^']+)'/g)].map(m => m[1]);
    check('the panel still declares its actions where this can find them',
        offered.length > 0, JSON.stringify(offered));
    check('and every action it offers is one the server will run',
        offered.every(isSafeAction), JSON.stringify(offered.filter(a => !isSafeAction(a))));
    check('with nothing accepted that no button can send',
        ANIMATOR_ACTIONS.every(a => offered.includes(a)),
        JSON.stringify(ANIMATOR_ACTIONS.filter(a => !offered.includes(a))));
}

// ── 6. The shape of a word ───────────────────────────────────────────────────
group('6. a word is a gloss, and the panel accepts a short list of them');
{
    check('a plain gloss', JSON.stringify(safeWords('how')) === '["how"]');
    check('mixed case is kept, because the animator lowercases its own lookups',
        JSON.stringify(safeWords('Hello')) === '["Hello"]');
    // Real glosses have these. Neither is special to cmd.exe.
    check('an apostrophe inside a word', JSON.stringify(safeWords("don't")) === '["don\'t"]');
    check('a hyphen inside a word', JSON.stringify(safeWords('ice-cream')) === '["ice-cream"]');
    check('a digit after the first letter', JSON.stringify(safeWords('v2')) === '["v2"]');

    // "Separate several with spaces." — the hint under the panel's word field.
    check('several words separated by spaces',
        JSON.stringify(safeWords('how happy please')) === '["how","happy","please"]');
    check('runs of whitespace collapse, and the ends are trimmed',
        JSON.stringify(safeWords('  how   happy \t please \n')) === '["how","happy","please"]');

    check('nothing at all is not a word list',
        safeWords('') === null && safeWords('   ') === null);
    check('nor is a non-string',
        safeWords(undefined) === null && safeWords(null) === null
        && safeWords(['how']) === null && safeWords(42) === null);

    // A leading hyphen would read as another flag on the animator's command line.
    check('a word may not start with a hyphen', safeWords('-daemon') === null);
    check('nor with a digit, since no gloss does', safeWords('2fast') === null);
    check('a path is not a word', safeWords('C:\\Windows\\System32') === null
        && safeWords('../../etc/passwd') === null);
    check('a flag is not a word', safeWords('--output') === null);

    check(`a word longer than ${MAX_WORD_LEN} is not a word`,
        safeWords('a'.repeat(MAX_WORD_LEN)) !== null
        && safeWords('a'.repeat(MAX_WORD_LEN + 1)) === null);
    const twelve = Array.from({ length: MAX_WORDS }, (_, i) => `w${i}`).join(' ');
    check(`${MAX_WORDS} words is a list, ${MAX_WORDS + 1} is not`,
        safeWords(twelve) !== null && safeWords(`${twelve} extra`) === null);
    check('and the caller may ask for a smaller ceiling',
        safeWords('how happy', 1) === null && safeWords('how', 1) !== null);

    // All or nothing. Filtering the offending token would run the utility on a
    // word the operator never typed, which for unsfix deletes the wrong clip.
    check('one bad token rejects the whole list, rather than being dropped',
        safeWords('how & happy') === null);
    check('even when it is the last one', safeWords('how happy pl$ase') === null);
}

// ── 7. The check at the point of interpolation ────────────────────────────────
group('7. assertShellSafe is the last thing between a string and a command line');
{
    check('a safe value comes back unchanged', assertShellSafe('how happy') === 'how happy');
    check('as does an action from the allow-list',
        ANIMATOR_ACTIONS.every(a => assertShellSafe(a) === a));
    check("and a gloss with the punctuation real words have",
        assertShellSafe("don't ice-cream") === "don't ice-cream");

    const throws = value => {
        try { assertShellSafe(value); return false; } catch { return true; }
    };
    check('a non-string throws rather than being coerced',
        throws(undefined) && throws(null) && throws(42) && throws(['how']));
    check('a newline throws, because a command line ends at one',
        throws('how\nwhoami') && throws('how\r\nwhoami'));
    check('so does a tab, which cmd reads as a separator', throws('how\twhoami'));

    // The error is what a caller sees if a validator is ever widened for a reason
    // that has nothing to do with shells, so it should say which value it was.
    let message = '';
    try { assertShellSafe('rm -rf /', 'word list'); } catch (err) { message = err.message; }
    check('and the throw names what was unsafe', message.includes('word list'), message);
}

// ── 8. The two halves cannot drift apart ─────────────────────────────────────
group('8. nothing either validator accepts can carry a cmd.exe metacharacter');
{
    // Everything cmd.exe would act on, minus whitespace — whitespace is handled
    // below, because it separates rather than executes.
    const META = ['"', '&', '|', '<', '>', '^', '%', '!', '(', ')', ';', ',', '=', '+',
        '`', '~', '[', ']', '{', '}', '$', '\\', '/', ':', '*', '?', '@', '#', '\0'];

    const wordLeaks = META.filter(c => safeWords(`how${c}happy`) !== null
        || safeWords(`${c}how`) !== null || safeWords(`how${c}`) !== null);
    check('no metacharacter survives safeWords, in any position',
        wordLeaks.length === 0, JSON.stringify(wordLeaks));

    const actionLeaks = META.filter(c => ANIMATOR_ACTIONS.some(a => isSafeAction(`${a}${c}`)
        || isSafeAction(`${c}${a}`)));
    check('nor past the action allow-list', actionLeaks.length === 0, JSON.stringify(actionLeaks));

    // Whitespace inside a word does not fail — it splits, and both halves may be
    // ordinary words. So the property to hold is not "rejected" but "safe once
    // joined", which is the form the command line actually receives.
    const corpus = ['how', 'how happy please', "don't ice-cream", 'ho\nw', 'ho\tw',
        'how\r\nhappy', 'a'.repeat(MAX_WORD_LEN), 'Hello v2', '  spaced  out  ',
        ...META.map(c => `how${c}happy`), ...META.map(c => `how ${c} happy`)];
    const joinLeaks = [];
    for (const input of corpus) {
        const words = safeWords(input);
        if (words === null) continue;
        try { assertShellSafe(words.join(' ')); } catch { joinLeaks.push(input); }
    }
    check('and whatever safeWords does return passes the interpolation check',
        joinLeaks.length === 0, JSON.stringify(joinLeaks));

    // The one that matters most in practice: the two payloads that used to reach a
    // command line unchecked.
    check('the injection this closed is closed',
        safeWords('how" & calc & "') === null
        && safeWords('how && shutdown /s') === null
        && !isSafeAction('status" & calc & "')
        && !isSafeAction('x & calc'));
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL LOCAL GUARD CHECKS PASSED');
