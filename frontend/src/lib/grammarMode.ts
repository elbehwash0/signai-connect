/**
 * The translator's grammar mode: which grammar the sentence is signed in.
 *
 * `english` signs the sentence in natural English word order; `asl` signs it in
 * ASL structure. It is a per-request option end to end — the server picks one
 * system prompt from it and never generates the other representation — so the
 * mode is not a display filter over one answer. Switching it re-runs the
 * translation.
 *
 * Its own module, not a constant inside the page, for two reasons: `signApi.ts`
 * needs the type without importing a page, and the remembered-choice reading is
 * the part that can go wrong (a hand-edited or stale localStorage value) and is
 * worth testing on its own. Nothing here touches React or the DOM beyond
 * localStorage, which is why `grammarMode.test.mjs` can run it under plain node.
 */

export type GrammarMode = 'english' | 'asl';

/** In the order the switch shows them, which is also the order of preference. */
export const GRAMMAR_MODES: readonly GrammarMode[] = ['english', 'asl'];

/**
 * The page opens in English Grammar. A hearing user typing English is the common
 * first visit, and seeing their own sentence signed in their own word order is
 * the readable starting point; ASL Grammar is one visible press away.
 */
export const DEFAULT_GRAMMAR_MODE: GrammarMode = 'english';

/** Switch labels. The user's words, not "en"/"asl". */
export const GRAMMAR_LABELS: Record<GrammarMode, string> = {
    english: 'English Grammar',
    asl: 'ASL Grammar',
};

/** One line explaining what the selected mode did, for the stage caption. */
export const GRAMMAR_HINTS: Record<GrammarMode, string> = {
    english: 'Signed in English word order',
    asl: 'Signed in ASL structure',
};

export function isGrammarMode(value: unknown): value is GrammarMode {
    return value === 'english' || value === 'asl';
}

/** The mode a toggle would land on. */
export function otherGrammarMode(mode: GrammarMode): GrammarMode {
    return mode === 'english' ? 'asl' : 'english';
}

// Namespaced, unlike the older session keys, so it cannot collide with anything
// the auth code owns.
const STORAGE_KEY = 'signai.grammar_mode';

/**
 * The remembered choice, or the default.
 *
 * Validated rather than cast: the stored string is outside this code's control,
 * and a value that is not a mode has to become the default instead of being
 * handed to the server, which would resolve it leniently to `asl` and quietly
 * contradict the switch on screen.
 */
export function readGrammarMode(): GrammarMode {
    let stored: string | null = null;
    try {
        stored = localStorage.getItem(STORAGE_KEY);
    } catch {
        // Private mode, or storage disabled. The default is a working answer.
        return DEFAULT_GRAMMAR_MODE;
    }
    return isGrammarMode(stored) ? stored : DEFAULT_GRAMMAR_MODE;
}

/** Remember a choice. Returns what was stored, so callers can chain on it. */
export function writeGrammarMode(mode: GrammarMode): GrammarMode {
    const next = isGrammarMode(mode) ? mode : DEFAULT_GRAMMAR_MODE;
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        /* Not remembering it is a smaller problem than failing to translate. */
    }
    return next;
}
