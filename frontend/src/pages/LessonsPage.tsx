import { useEffect, useState } from 'react';
import PageShell, { PageHeading } from '../components/ui/PageShell';
import GlowCard from '../components/ui/GlowCard';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Button, { ButtonLink } from '../components/ui/Button';
import ProgressRing from '../components/ui/ProgressRing';
import { Lock, PlayArrow, Replay } from '../components/ui/icons';
import api from '../api';
import { readUnits, signsDone, unitsKey, type Unit } from '../lib/lessons';
import { writeSession } from '../lib/session';

/**
 * The curriculum: every unit, with how far into each one you are.
 *
 * The page used to carry its own sticky header and a 320px profile-editing
 * dropdown — a second place to rename yourself and change your avatar, on the
 * lessons page. Both now come from the shared header, so this file is the list
 * and nothing else.
 *
 * Progress here is `signsDone`, not `unit.progress`. The player only writes
 * `progress` when a whole unit finishes, so a bar driven by it sits at zero
 * through three of four signs and then jumps — which reads as a broken bar
 * rather than as honest reporting.
 */
export default function LessonsPage() {
    const myId = localStorage.getItem('user_id') || '';
    const [units, setUnits] = useState<Unit[]>(() => readUnits(myId));

    /* Re-read on focus: the player writes progress into the same keys, so
       coming back from a lesson should show what you just did. */
    useEffect(() => {
        const sync = () => setUnits(readUnits(myId));
        window.addEventListener('focus', sync);
        return () => window.removeEventListener('focus', sync);
    }, [myId]);

    useEffect(() => {
        if (myId) localStorage.setItem(unitsKey(myId), JSON.stringify(units));
    }, [units, myId]);

    /* The header shows your name and picture; keeping the fetch here means the
       copy in localStorage is fresh for it after a rename elsewhere. */
    useEffect(() => {
        if (!myId) return;
        api.get(`/users/${myId}/profile/`)
            .then((res) => {
                /* Unconditional, and via writeSession. The two `if` guards this
                   replaces meant an empty avatar — the server saying "no photo"
                   — was skipped rather than written, so a cached url outlived
                   the photo being removed. */
                writeSession({
                    user_name: res.data.userName,
                    profile_picture: res.data.userAvatar,
                });
            })
            .catch(() => {
                /* The header falls back to the stored copy. Not worth a banner. */
            });
    }, [myId]);

    const done = units.map((u) => signsDone(u, myId));
    const totalSigns = units.reduce((n, u) => n + u.totalLessons, 0);
    const signsFinished = done.reduce((n, d) => n + d, 0);
    const unitsFinished = units.filter((u) => u.isFinished).length;

    return (
        <PageShell contained>
            <PageHeading
                title="Curriculum"
                subtitle="Three units, twelve signs. Each one unlocks the next."
                action={
                    <ButtonLink to="/dashboard" variant="ghost">
                        Back to dashboard
                    </ButtonLink>
                }
            />

            <div className="space-y-4">
                {/* The one card on this page that gets the glow: it is the page's
                    answer to "how far along am I", and the unit rows below are a
                    list. Glowing the rows too would flatten that distinction. */}
                <div>
                    <GlowCard radius={16} inner="p-5 sm:p-6">
                        <div className="flex items-center gap-5">
                            <ProgressRing
                                value={signsFinished}
                                max={totalSigns}
                                label="whole course"
                                delay={0.15}
                            />
                            <div className="min-w-0">
                                <h2 className="text-body-lg font-semibold tracking-tight text-ink">
                                    {signsFinished === 0
                                        ? 'Nothing signed yet'
                                        : signsFinished === totalSigns
                                          ? 'Course complete'
                                          : `${signsFinished} of ${totalSigns} signs behind you`}
                                </h2>
                                <p className="mt-1 text-body-sm text-ink-3">
                                    {unitsFinished} of {units.length} units finished. Progress is
                                    kept on this device.
                                </p>
                            </div>
                        </div>
                    </GlowCard>
                </div>

                <ul className="space-y-4">
                    {units.map((unit, i) => (
                        <li key={unit.id}>
                            <UnitRow unit={unit} done={done[i]} />
                        </li>
                    ))}
                </ul>
            </div>
        </PageShell>
    );
}

function UnitRow({ unit, done }: { unit: Unit; done: number }) {
    const locked = unit.isLocked;

    return (
        <Card
            interactive={!locked}
            padding="md"
            className={locked ? 'opacity-60' : undefined}
        >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                <ProgressRing
                    value={done}
                    max={unit.totalLessons}
                    label={unit.title}
                    delay={0.2}
                />

                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-body-lg font-semibold tracking-tight text-ink">
                            {unit.title}
                        </h3>
                        {unit.isFinished && <Badge tone="success">Complete</Badge>}
                        {locked && <Badge>Locked</Badge>}
                    </div>
                    <p className="mt-1.5 text-body-base text-ink-3">{unit.description}</p>
                    {locked && (
                        <p className="mt-2 text-body-sm text-ink-faint">
                            Finish the unit above to open this one.
                        </p>
                    )}
                </div>

                <div className="shrink-0">
                    {locked ? (
                        <Button variant="subtle" disabled>
                            <Lock aria-hidden="true" className="size-4" />
                            Locked
                        </Button>
                    ) : (
                        <ButtonLink
                            to={`/lesson-play?unit=${unit.id}`}
                            /* The sweep on the one action the page is for, and only
                               there: "Review" drops to `subtle` because a finished
                               unit is not what the page is asking you to do next,
                               and `subtle` is where quiet lives now that `outline`
                               is a name for the swept pill. The locked branch above
                               is a disabled button that must not animate at all. */
                            variant={unit.isFinished ? 'subtle' : 'sweep'}
                        >
                            {unit.isFinished ? (
                                <>
                                    <Replay aria-hidden="true" className="size-4" />
                                    Review
                                </>
                            ) : (
                                <>
                                    <PlayArrow aria-hidden="true" className="size-4" />
                                    {done > 0 ? 'Continue' : 'Start'}
                                </>
                            )}
                        </ButtonLink>
                    )}
                </div>
            </div>
        </Card>
    );
}
