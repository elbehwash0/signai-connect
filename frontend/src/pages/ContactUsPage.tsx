import PageShell, { PageHeading } from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Card from '../components/ui/Card';
import GlowCard from '../components/ui/GlowCard';
import { ButtonLink } from '../components/ui/Button';
import { Mail, LocationOn, Schedule } from '../components/ui/icons';
import type { LucideIcon } from '../components/ui/icons';
import { motion } from 'framer-motion';
import { useMotion, useReveal } from '../lib/motion';

/**
 * Contact details, not a contact form.
 *
 * The page used to be the same three details behind a "Get in Touch" headline
 * that promised a "global team" would "respond swiftly" — for a project run out
 * of Assiut with one mailbox. There is no form because there is no endpoint to
 * receive one: a Send button that silently opened the visitor's mail client
 * would be a worse experience than an address they can see and copy.
 */
const DETAILS: { icon: LucideIcon; label: string; value: string; href?: string }[] = [
    {
        icon: Mail,
        label: 'Email',
        value: 'ArabicSignAI@gmail.com',
        href: 'mailto:ArabicSignAI@gmail.com',
    },
    { icon: LocationOn, label: 'Where we are', value: 'Assiut, Egypt' },
    { icon: Schedule, label: 'When we read it', value: 'Sunday to Thursday, 9:00–18:00 EET' },
];

export default function ContactUsPage() {
    const { fadeUp, stagger } = useMotion();
    const details = useReveal<HTMLDivElement>();
    const reporting = useReveal<HTMLDivElement>();

    return (
        <PageShell contained background={<AuroraBackground />}>
            <PageHeading
                title="Contact us"
                subtitle="One mailbox, read by the people who build SignAI. Tell us what you were doing and what went wrong, and you will get a reply from someone who can fix it."
            />

            <motion.div
                {...details}
                variants={stagger}
                className="grid max-w-3xl gap-4 sm:grid-cols-2"
            >
                {DETAILS.map(({ icon: Icon, label, value, href }, i) => (
                    <motion.div
                        key={label}
                        variants={fadeUp}
                        className={i === 0 ? 'sm:col-span-2' : undefined}
                    >
                        <Card padding="md">
                            <div className="flex items-start gap-4">
                                <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface text-accent">
                                    <Icon aria-hidden="true" className="size-5" />
                                </span>
                                <div className="min-w-0">
                                    <h2 className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                                        {label}
                                    </h2>
                                    {href ? (
                                        <a
                                            href={href}
                                            className="mt-1 block break-words text-body-lg font-medium text-accent transition-colors duration-200 hover:text-accent-hover"
                                        >
                                            {value}
                                        </a>
                                    ) : (
                                        <p className="mt-1 text-body-lg text-ink">{value}</p>
                                    )}
                                </div>
                            </div>
                        </Card>
                    </motion.div>
                ))}
            </motion.div>

            <motion.div
                {...reporting}
                variants={fadeUp}
                className="mt-10 max-w-3xl"
            >
                {/* The glow goes on the panel that asks for something, not on the
                    four contact-detail cards above it — those are reference, and
                    lighting all five would leave the page with no focal point. */}
                <GlowCard radius={16} inner="p-6 sm:p-8">
                    <h2 className="text-headline-section font-semibold tracking-tight text-ink">
                        Reporting a bad translation
                    </h2>
                    <p className="mt-3 text-body-base leading-relaxed text-ink-3">
                        The most useful message you can send is a sentence that came out wrong.
                        Include the Arabic you typed and what the signs showed instead — that pair is
                        what lets a word be corrected in the dictionary rather than guessed at.
                    </p>
                    <div className="mt-5 flex flex-wrap gap-3">
                        <ButtonLink to="/dictionary" variant="outline">
                            Check the dictionary first
                        </ButtonLink>
                        <ButtonLink to="/accessibility" variant="ghost">
                            Accessibility problems
                        </ButtonLink>
                    </div>
                </GlowCard>
            </motion.div>
        </PageShell>
    );
}
