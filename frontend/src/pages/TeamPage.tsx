import PageShell, { PageHeading } from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';

/**
 * The five people who built SignAI.
 *
 * No photographs. The previous version attached stock portraits from
 * `lh3.googleusercontent.com` to real names — and reused the same three images
 * across five people, so two of them wore someone else's face. An initial in a
 * token-coloured medallion is honest and needs no network request. Real photos
 * can replace it whenever the five of them want to supply their own.
 *
 * There are no social icons either: the old ones were `href="#"`, which looks
 * like a profile link and goes nowhere.
 */
const TEAM = [
    {
        name: 'Amr Mohsen',
        role: 'Back end',
        desc: 'The Django API: accounts, lessons, the community feed, and the token auth that keeps them apart.',
    },
    {
        name: 'Mohamed Hassanin',
        role: 'Back end',
        desc: 'The sign service — turning a parsed Arabic sentence into an ordered set of clips the player can join.',
    },
    {
        name: 'Ezz Muharam',
        role: 'Front end',
        desc: 'The interface you are reading: the translator, the dictionary, the skeleton player and the design system behind them.',
    },
    {
        name: 'Abdallah Mohamed',
        role: 'AI',
        desc: 'Gesture recognition from the camera feed, and the landmark pipeline that turns video into something a model can read.',
    },
    {
        name: 'Ali Emad',
        role: 'AI',
        desc: 'The dataset: collecting and cleaning the sign vocabulary, and widening it beyond a single dialect.',
    },
] as const;

/* What the app is actually built with. MATLAB was on the old list and appears
   nowhere in this repository. */
const STACK = ['Python', 'Django', 'React', 'TypeScript', 'MediaPipe', 'Tailwind'];

/**
 * No reveal props anywhere below, and that is the point.
 *
 * This page used to drive its own two scroll reveals with `useReveal` + Motion
 * variants. `lib/routeReveal` now walks every page's DOM and reveals what it
 * finds — on arrival for what is above the fold, on scroll for what is not — so a
 * page that also animates its own blocks is a second driver on the same elements:
 * the grid's cards ended up owned by both, and anything Motion had already written
 * an inline `opacity` onto was skipped by the walk and so never got the blur.
 * One system, no per-page wiring, and the same effect on every page.
 */
export default function TeamPage() {
    return (
        <PageShell contained background={<AuroraBackground />}>
            <PageHeading
                title="The team"
                subtitle="Five people in Assiut building a translator between Arabic and Arabic sign language. Each of us owns a piece you can point at."
            />

            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {TEAM.map(({ name, role, desc }) => (
                    <li key={name}>
                        <Card interactive padding="md" className="h-full">
                            <div className="flex items-center gap-4">
                                <span
                                    aria-hidden="true"
                                    className="grid size-12 shrink-0 place-items-center rounded-full border border-line bg-accent-soft text-body-lg font-semibold text-accent"
                                >
                                    {name.charAt(0)}
                                </span>
                                <div className="min-w-0">
                                    <h2 className="truncate text-body-lg font-semibold tracking-tight text-ink">
                                        {name}
                                    </h2>
                                    <Badge tone="accent" className="mt-1.5">
                                        {role}
                                    </Badge>
                                </div>
                            </div>
                            <p className="mt-4 text-body-base leading-relaxed text-ink-3">{desc}</p>
                        </Card>
                    </li>
                ))}
            </ul>

            <section className="mt-14 border-t border-line pt-10">
                <h2 className="mb-5 text-micro font-semibold uppercase tracking-wider text-ink-faint">
                    Built with
                </h2>
                <ul className="flex flex-wrap gap-2">
                    {STACK.map((tech) => (
                        <li key={tech}>
                            <Badge>{tech}</Badge>
                        </li>
                    ))}
                </ul>
            </section>
        </PageShell>
    );
}
