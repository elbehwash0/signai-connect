// api-server/localGuard.js

/**
 * Who may run the operator tools, and what a word may look like on the way in
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 * Four endpoints on this server are not translation: they start a camera window,
 * delete rendered frames, run the animator CLI, and open the sfix recorder. Three
 * of them spawn a process on the service machine. None of them had anything in
 * front of it, and the server listens on every interface, so anyone who could
 * reach the port could do all four — and two of them pasted `req.body.word`
 * straight into a `cmd.exe` command line, which turns "anyone who can reach the
 * port" into "anyone who can run commands on that machine".
 *
 * Two independent things are wrong there, so there are two answers here.
 *
 * **Network position.** `isLocalRequest` accepts a request only if its peer is
 * this machine: loopback, or one of this machine's own interface addresses. The
 * second half matters because the admin page reaches the API on whatever
 * `VITE_SIGN_API_URL` says — set it to a LAN address to demo from a phone and the
 * browser *on the service machine* connects from that LAN address too. Its peer
 * address is then the machine's own; a phone's is not. That distinction is the
 * whole check, and it holds without trusting anything the client sent: a host
 * elsewhere on the network cannot complete a TCP handshake while claiming an
 * address that belongs to someone else, because the SYN-ACK goes to the real owner.
 *
 * Be clear about what this is not. It is not authentication. It stops the internet
 * and it stops the LAN; it does not stop another user logged in to the same
 * machine, and it does not identify anybody. It is the right size for a tool whose
 * whole purpose is to open a window on that one desktop.
 *
 * **Shape.** `safeWords` and `isSafeAction` exist because the visible console
 * window those three endpoints open is a feature — the sfix recorder prompts, and
 * `/k` holds the window open afterwards so lines like "✘ No sfix_data found" can be
 * read — and `start` is a `cmd.exe` builtin, so Node cannot produce that window
 * without a shell. `spawn` with an argument array does not help: `detached` on
 * Windows means DETACHED_PROCESS, a child with no console at all, and without it
 * the child shares the server's own terminal. So the command line stays, and the
 * injection is closed at the other end — nothing reaches it that is not letters,
 * digits, hyphens, apostrophes and single spaces. `assertShellSafe` re-checks that
 * at the point of interpolation, so loosening a validator here cannot quietly make
 * the callers injectable again.
 */

import os from 'os';

// Exactly the utilities the admin panel offers, which are exactly the argparse
// flags of sign_animator_v2.py that take a word or nothing. `--daemon`, `--demo`,
// `--output` and `--output-frames` are deliberately absent: the first would start a
// second animator daemon competing with the live one for the camera and the model,
// and the last two take a path, which is a filesystem write dressed as a flag.
export const ANIMATOR_ACTIONS = Object.freeze([
    'status', 'words', 'fix', 'unfix', 'sfix', 'unsfix', 'list-fixed',
]);
const ACTIONS = new Set(ANIMATOR_ACTIONS);

// A gloss, and never more than a short list of them. 40 is the same ceiling
// acquire_queue.py puts on a word it will go looking for, and the reason is the
// same: past it, this is not a word.
export const MAX_WORD_LEN = 40;
export const MAX_WORDS = 12;

// Letters first, because every gloss in the vocabulary starts with one, and a
// leading hyphen would read as another flag. Apostrophes and inner hyphens are
// kept because real glosses have them ("don't", "ice-cream") — neither is special
// to cmd.exe. Everything cmd would act on is outside this class: " & | < > ^ %
// ! ( ) newline, and the path separators that would make a word a filename.
const WORD = /^[A-Za-z][A-Za-z0-9'-]*$/;

// The same class, plus the single spaces that separate several words. Anything
// interpolated into a command line is checked against this immediately before it
// goes in, whatever validator it claims to have passed.
const SHELL_SAFE = /^[A-Za-z0-9 '-]*$/;

let ownAddresses = null;

/**
 * Every address this machine answers on, memoized.
 *
 * Refreshed on a miss rather than on a timer: interfaces come and go — Wi-Fi
 * reconnects, a VPN raises one — and a long-lived server that cached the set at
 * boot would start refusing its own admin page. A miss is the rare case and costs
 * one os.networkInterfaces() call, so the recheck is free where it matters.
 */
function refreshOwnAddresses() {
    const found = new Set();
    try {
        for (const list of Object.values(os.networkInterfaces() || {})) {
            for (const iface of list || []) {
                if (iface && typeof iface.address === 'string') {
                    found.add(canonicalAddress(iface.address));
                }
            }
        }
    } catch {
        // An empty set is not a failure, it is loopback-only — which is the
        // conservative end of this check rather than the open one.
    }
    ownAddresses = found;
    return found;
}

/**
 * One spelling for an address that has several.
 *
 * A v4 peer arriving on a dual-stack socket is reported as `::ffff:127.0.0.1`, and
 * a link-local v6 address carries the interface it belongs to (`fe80::1%eth0`).
 * Neither difference means anything to this check, and comparing raw strings would
 * make it depend on which stack the client happened to use.
 */
export function canonicalAddress(address) {
    if (typeof address !== 'string') return '';
    let addr = address.trim().split('%')[0];
    if (/^::ffff:/i.test(addr)) addr = addr.slice(7);
    return addr.toLowerCase();
}

/**
 * True if `addr` is the whole of a v4 loopback address, not merely something
 * starting with one.
 *
 * A prefix test (`/^127\./`) also accepts `127.0.0.1.evil.example`. A TCP socket
 * would never report that — `remoteAddress` comes from the kernel, not from a name
 * — but this helper is exported, and a rule that is only correct because of its
 * caller is a rule that breaks when it acquires a second one.
 */
const V4_LOOPBACK = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function isV4Loopback(addr) {
    const parts = V4_LOOPBACK.exec(addr);
    return parts !== null && parts.slice(1).every(part => Number(part) <= 255);
}

/** True if `address` is this machine — loopback or one of its own interfaces. */
export function isLocalAddress(address) {
    const addr = canonicalAddress(address);
    if (!addr) return false;
    // `::` is the wildcard a socket binds to, never an address a peer connects
    // from. Refusing it keeps a malformed or synthetic request out.
    if (addr === '::') return false;
    if (addr === '::1' || isV4Loopback(addr)) return true;
    if (ownAddresses === null) refreshOwnAddresses();
    if (ownAddresses.has(addr)) return true;
    // Second look, in case an interface appeared since the set was built.
    return refreshOwnAddresses().has(addr);
}

/**
 * True if this request came from the machine the server is running on.
 *
 * Deliberately `req.socket.remoteAddress` and not `req.ip`. They are the same
 * value today because Express's `trust proxy` is off, but `req.ip` *becomes*
 * `X-Forwarded-For` the moment anybody turns it on — a header the client writes.
 * A guard that reads it would keep passing its tests and silently stop guarding,
 * which is the worst failure available here. Reading the socket means the answer
 * comes from the TCP connection and cannot be typed by the caller.
 *
 * No socket at all is refused: a request shaped like that is not one this server
 * accepted, and the safe direction for a check like this is closed.
 */
export function isLocalRequest(req) {
    if (!req || typeof req !== 'object') return false;
    const socket = req.socket || req.connection;
    if (!socket || typeof socket.remoteAddress !== 'string') return false;
    return isLocalAddress(socket.remoteAddress);
}

export const LOCAL_ONLY_MESSAGE =
    'This tool runs on the service machine and only answers requests from it.';

/**
 * Wrap a handler so a request from anywhere else is refused before it runs.
 *
 * 403 rather than 404: the endpoint exists, the caller is simply not where it has
 * to be, and pretending otherwise makes the operator's own misconfiguration
 * (VITE_SIGN_API_URL pointing at a second machine) unreadable. `onRefuse` is how
 * the server logs it without this module having to know what a log is.
 */
export function localOnly(handler, onRefuse) {
    return function guarded(req, res, ...rest) {
        if (!isLocalRequest(req)) {
            const socket = (req && (req.socket || req.connection)) || {};
            if (typeof onRefuse === 'function') {
                try {
                    onRefuse(canonicalAddress(socket.remoteAddress) || 'unknown');
                } catch { /* a log must not fail a refusal */ }
            }
            return res.status(403).json({ status: 'error', message: LOCAL_ONLY_MESSAGE });
        }
        return handler(req, res, ...rest);
    };
}

/** True if `action` is one of the animator flags the panel offers. */
export function isSafeAction(action) {
    return typeof action === 'string' && ACTIONS.has(action);
}

/**
 * `text` as a list of glosses, or null if any part of it is not one.
 *
 * Null rather than a filtered list on purpose: dropping the offending token would
 * run the utility on a word the operator did not ask for, which for `--unsfix` is
 * a destructive difference. All or nothing.
 */
export function safeWords(text, max = MAX_WORDS) {
    if (typeof text !== 'string') return null;
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > max) return null;
    for (const word of words) {
        if (word.length > MAX_WORD_LEN || !WORD.test(word)) return null;
    }
    return words;
}

/**
 * `value` back, or a throw if it holds anything a shell would act on.
 *
 * The last line of defence, called where a string meets a command line rather
 * than where it arrives. Everything reaching a command line has already been
 * through `safeWords` or `isSafeAction`; this is what makes that still true after
 * somebody widens one of them for a reason that has nothing to do with shells.
 */
export function assertShellSafe(value, what = 'value') {
    if (typeof value !== 'string' || !SHELL_SAFE.test(value)) {
        throw new Error(`refusing to build a command line with an unsafe ${what}`);
    }
    return value;
}

/** For tests that move the machine's interfaces underneath the guard. */
export function forgetOwnAddresses() {
    ownAddresses = null;
}
