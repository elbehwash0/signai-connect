import PageShell, { PageHeading } from '../components/ui/PageShell';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import { OpenInNew } from '../components/ui/icons';

/**
 * The five people who built SignAI.
 *
 * No photographs. The previous version attached stock portraits from
 * `lh3.googleusercontent.com` to real names — and reused the same three images
 * across five people, so two of them wore someone else's face. An initial in a
 * token-coloured medallion is honest and needs no network request. Real photos
 * can replace it whenever the five of them want to supply their own.
 *
 * Each card now *is* a link to that person's LinkedIn profile. The social icons
 * this page used to carry were `href="#"` — they looked like profile links and
 * went nowhere, which is why they were removed. These are real profiles, so the
 * whole card is the hit area and an external-link glyph says where it leads.
 *
 * The URLs are stored bare. They were supplied with `utm_source=share_via`
 * tracking parameters attached, which describe how the link was *shared* rather
 * than anything about the profile, and LinkedIn canonicalises to plain
 * `/in/<slug>` regardless.
 *
 * lucide 1.x dropped its brand icons, so there is no LinkedIn mark to use here;
 * `OpenInNew` is the generic "leaves this site" affordance the rest of the app
 * already uses.
 */
const TEAM = [
    {
        name: 'Amr Mohsen',
        role: 'Backend Engineer',
        desc: 'Builds and maintains the Django REST API behind user accounts, lessons and the community features, along with the token-based authentication that secures them.',
        linkedin: 'https://www.linkedin.com/in/amr-mohsen-676500318',
    },
    {
        name: 'Mohamed Hassanin',
        role: 'Backend & Sign Language Systems Engineer',
        desc: 'Develops the sign language service that processes parsed Arabic sentences and produces the ordered sign clips the animation player renders.',
        linkedin: 'https://www.linkedin.com/in/mohamed-hassanin-nassar',
    },
    {
        name: 'Ezz Muharam',
        role: 'Frontend Engineer',
        desc: 'Develops the user-facing application, including the translator, the dictionary and the skeleton player, together with the design system they share.',
        linkedin: 'https://www.linkedin.com/in/ezz-muharram-215365326',
    },
    {
        name: 'Abdallah Mohamed',
        role: 'Computer Vision Engineer',
        desc: 'Develops the camera-based sign recognition pipeline, from landmark extraction through the computer vision stages that turn visual movement into machine-readable data.',
        linkedin: 'https://www.linkedin.com/in/abdallah-mohamed-4a78122b9',
    },
    {
        name: 'Ali Emad',
        role: 'Machine Learning Data Engineer',
        desc: 'Builds and maintains the sign language corpus, collecting, cleaning and structuring vocabulary to broaden coverage across Arabic sign language dialects.',
        linkedin: 'https://www.linkedin.com/in/ali-emad-7259b8294',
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
        <PageShell contained>
            <PageHeading
                title="The team"
                subtitle="Five people in Cairo building a translator between Arabic and Arabic sign language. Each of us owns a piece you can point at."
            />

            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {TEAM.map(({ name, role, desc, linkedin }) => (
                    <li key={name}>
                        {/* The anchor carries `h-full` and the card's own radius so a
                            keyboard focus ring traces the card rather than a taller
                            rectangle behind it. `group` is here so the glyph below can
                            tint on hover of anywhere in the card. */}
                        <a
                            href={linkedin}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${name}, ${role} — LinkedIn profile`}
                            className="group block h-full rounded-2xl"
                        >
                            <Card interactive padding="md" className="h-full">
                                <div className="flex items-center gap-4">
                                    <span
                                        aria-hidden="true"
                                        className="grid size-12 shrink-0 place-items-center rounded-full border border-line bg-accent-soft text-body-lg font-semibold text-accent"
                                    >
                                        {name.charAt(0)}
                                    </span>
                                    {/* Wraps rather than truncates. The glyph to the
                                        right takes 32px off this row, which was enough
                                        to clip "Mohamed Hassanin" and "Abdallah Mohamed"
                                        in a three-column card — and a half-shown name on
                                        a page of names is worse than a second line. */}
                                    <h2 className="min-w-0 flex-1 text-body-lg font-semibold tracking-tight text-ink">
                                        {name}
                                    </h2>
                                    <OpenInNew
                                        aria-hidden="true"
                                        className="size-4 shrink-0 text-ink-faint transition-colors duration-200 group-hover:text-accent"
                                    />
                                </div>
                                {/* Own line, and allowed to wrap: Badge is nowrap by
                                    default, and the longest title here overflows a
                                    three-column card at the lg breakpoint. */}
                                <Badge tone="accent" wrap className="mt-3">
                                    {role}
                                </Badge>
                                <p className="mt-3 text-body-base leading-relaxed text-ink-3">{desc}</p>
                            </Card>
                        </a>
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
