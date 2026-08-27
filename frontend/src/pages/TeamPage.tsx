import PageShell, { PageHeading } from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import { motion } from 'framer-motion';
import { useMotion, useReveal } from '../lib/motion';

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

export default function TeamPage() {
    const { fadeUp, stagger } = useMotion();
    // The grid sits high on the page (reveals on load); "Built with" is below the
    // fold, so each arrives as it scrolls into view rather than firing unseen on
    // mount. useReveal supplies the scroll trigger; the variants stay reduced-aware.
    const grid = useReveal<HTMLUListElement>();
    const built = useReveal<HTMLElement>();

    return (
        <PageShell contained background={<AuroraBackground />}>
            <PageHeading
                title="The team"
                subtitle="Five people in Assiut building a translator between Arabic and Arabic sign language. Each of us owns a piece you can point at."
            />

            <motion.ul
                ref={grid.ref}
                initial={grid.initial}
                animate={grid.animate}
                variants={stagger}
                className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
            >
                {TEAM.map(({ name, role, desc }) => (
                    <motion.li key={name} variants={fadeUp}>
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
                    </motion.li>
                ))}
            </motion.ul>

            <motion.section
                ref={built.ref}
                initial={built.initial}
                animate={built.animate}
                variants={fadeUp}
                className="mt-14 border-t border-line pt-10"
            >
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
            </motion.section>
        </PageShell>
    );
}
