/**
 * The lesson catalogue and the localStorage reads that go with it.
 *
 * The units were declared three times — the player owned the words, the lessons
 * index owned the titles, and the dashboard hardcoded a fourth set that agreed
 * with neither ("Unit 3: Emotions", "15 minutes remaining"). Anything the
 * dashboard says about progress has to come from the same numbers the player
 * writes, or it is decoration that happens to look like data.
 */

export interface LessonWord {
    word: string;
    english: string;
}

export interface Unit {
    id: number;
    title: string;
    description: string;
    /** Lessons completed. The player only writes this when a unit finishes. */
    progress: number;
    totalLessons: number;
    isFinished: boolean;
    isLocked: boolean;
}

/** The signs taught in each unit, in the order the player walks through them. */
export const UNIT_WORDS: Record<number, LessonWord[]> = {
    1: [
        { word: 'مرحباً', english: 'Hello' },
        { word: 'شكراً', english: 'Thank You' },
        { word: 'نعم', english: 'Yes' },
        { word: 'الوداع', english: 'Bye' },
    ],
    2: [
        { word: 'طعام', english: 'Food' },
        { word: 'ماء', english: 'Water' },
        { word: 'مدرسة', english: 'School' },
        { word: 'بنك', english: 'Bank' },
    ],
    3: [
        { word: 'سعيد', english: 'Happy' },
        { word: 'حزين', english: 'Sad' },
        { word: 'غاضب', english: 'Angry' },
        { word: 'مدهش', english: 'Amazing' },
    ],
};

/* `totalLessons` is the length of the word list above rather than a typed
   number, so a unit cannot claim four signs while teaching three. */
export const DEFAULT_UNITS: Unit[] = [
    {
        id: 1,
        title: 'Unit 1: Greetings & Basics',
        description: 'Master greetings, yes/no responses, and introductions.',
        progress: 0,
        totalLessons: UNIT_WORDS[1].length,
        isFinished: false,
        isLocked: false,
    },
    {
        id: 2,
        title: 'Unit 2: Common Phrases & Needs',
        description: 'Learn daily common phrases, asking directions, food/water.',
        progress: 0,
        totalLessons: UNIT_WORDS[2].length,
        isFinished: false,
        isLocked: true,
    },
    {
        id: 3,
        title: 'Unit 3: Expressing Emotions',
        description: 'Sign feelings like happy, sad, angry, and surprise.',
        progress: 0,
        totalLessons: UNIT_WORDS[3].length,
        isFinished: false,
        isLocked: true,
    },
];

export const unitsKey = (myId: string) => (myId ? `signai_units_user_${myId}` : 'signai_units');

export const unlockedKey = (unitId: number, myId: string) =>
    myId ? `signai_unlocked_unit_${unitId}_user_${myId}` : `signai_unlocked_unit_${unitId}`;

/** Saved units, or the catalogue's starting state for someone who has none. */
export function readUnits(myId: string): Unit[] {
    try {
        const stored = localStorage.getItem(unitsKey(myId));
        if (!stored) return DEFAULT_UNITS;
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) && parsed.length > 0 ? (parsed as Unit[]) : DEFAULT_UNITS;
    } catch {
        return DEFAULT_UNITS;
    }
}

/**
 * Signs in a unit that are actually behind you.
 *
 * The player stores the furthest *unlocked index*, so index 0 means the first
 * sign is open and none are done — which is why a unit nobody has touched
 * returns 0 here rather than 1. A locked unit is 0 by definition.
 */
export function signsDone(unit: Unit, myId: string): number {
    if (unit.isFinished) return unit.totalLessons;
    if (unit.isLocked) return 0;
    const stored = localStorage.getItem(unlockedKey(unit.id, myId));
    const idx = stored ? parseInt(stored, 10) : 0;
    if (!Number.isFinite(idx)) return 0;
    return Math.min(unit.totalLessons, Math.max(0, idx));
}

/**
 * Which sign you are standing on, counting from 1.
 *
 * One past the last one finished — the position a "Sign 3 of 4" label names,
 * as opposed to `signsDone`, which is what a progress bar should fill to.
 */
export function signsReached(unit: Unit, myId: string): number {
    if (unit.isFinished) return unit.totalLessons;
    return Math.min(unit.totalLessons, signsDone(unit, myId) + 1);
}

/** The unit a "Continue" button should open: the first one open and unfinished. */
export function nextUnit(units: Unit[]): Unit | undefined {
    return units.find((u) => !u.isFinished && !u.isLocked);
}
