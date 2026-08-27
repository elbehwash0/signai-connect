import { useState } from 'react';
import { motion } from 'framer-motion';
import Card from './ui/Card';
import Button from './ui/Button';
import Field, { Select } from './ui/Field';
import { Videocam, DeleteSweep, Build, MovieFilter, PlayArrow, Warning, Check } from './ui/icons';
import { SIGN_API_BASE } from '../lib/signApi';
import { useMotion } from '../lib/motion';

/**
 * Operator tools that run on the animation service's own machine.
 *
 * Every button here POSTs to the api-server on {@link SIGN_API_BASE} — it is not
 * the Django backend, so it does not go through `src/api.ts`. The old copy hard-
 * coded `http://localhost:3001` in the fetch and then said "port 3001" in its
 * error text, which is wrong the moment `VITE_SIGN_API_URL` points elsewhere;
 * both now read the same constant.
 *
 * These are not idempotent reads. Clearing a word's cache deletes rendered
 * frames, and three of the four spawn a process (a camera window, a recorder, a
 * CLI) on the machine running the service, not in the browser — so the panel says
 * so rather than implying something happens on this page.
 */
type Result = { ok: boolean; text: string } | null;

const ACTIONS = [
    { value: 'status', label: 'Status check' },
    { value: 'words', label: 'Animate words' },
    { value: 'fix', label: 'Fix word clip' },
    { value: 'unfix', label: 'Unfix word clip' },
    { value: 'sfix', label: 'Apply special fix' },
    { value: 'unsfix', label: 'Remove special fix' },
    { value: 'list-fixed', label: 'List fixed clips' },
];

function Tool({
    icon: Icon,
    title,
    body,
    children,
}: {
    icon: typeof Videocam;
    title: string;
    body: string;
    children: React.ReactNode;
}) {
    return (
        <Card className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
                <Icon aria-hidden="true" className="size-4 text-accent" />
                <h3 className="text-label-bold text-ink">{title}</h3>
            </div>
            <p className="flex-1 text-body-sm text-ink-3">{body}</p>
            {children}
        </Card>
    );
}
export default function AIToolsPanel() {
    const m = useMotion();
    const [cacheWord, setCacheWord] = useState('');
    const [sfixWord, setSfixWord] = useState('');
    const [action, setAction] = useState('status');
    const [actionWord, setActionWord] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [result, setResult] = useState<Result>(null);

    const call = async (endpoint: string, body?: unknown) => {
        setResult(null);
        setBusy(endpoint);
        try {
            const res = await fetch(`${SIGN_API_BASE}/api/${endpoint}`, {
                method: 'POST',
                headers: body ? { 'Content-Type': 'application/json' } : undefined,
                body: body ? JSON.stringify(body) : undefined,
            });
            const data = await res.json().catch(() => ({}));
            setResult({
                ok: res.ok,
                text: data.message || (res.ok ? 'Done.' : `The service refused (${res.status}).`),
            });
        } catch {
            /* Nothing answered, so no reply to report. Naming the address is what
               lets an operator check whether the service is running at all. */
            setResult({
                ok: false,
                text: `No answer from the animation service on ${SIGN_API_BASE}. Nothing was run.`,
            });
        } finally {
            setBusy(null);
        }
    };

    const needsWord = action !== 'list-fixed';

    return (
        <div className="flex flex-col gap-4">
            {/* Self-contained, and the only animation left in this panel: the
                result card is feedback for something that just happened, so it
                fades in on its own `initial`/`animate` rather than through a
                wrapper stagger. The wrapper stagger it used to inherit from ran on
                every mount of the panel and wrote an inline `opacity` onto both
                blocks, which is what stops `lib/routeReveal` from revealing them. */}
            {result && (
                <motion.div initial="hidden" animate="show" variants={m.fadeUp}>
                    <Card padding="sm">
                        <div className="flex items-start gap-3">
                            {result.ok ? (
                                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                            ) : (
                                <Warning
                                    aria-hidden="true"
                                    className="mt-0.5 size-4 shrink-0 text-warn"
                                />
                            )}
                            <div
                                role="status"
                                className="min-w-0 whitespace-pre-wrap text-body-sm text-ink-3"
                            >
                                {result.text}
                            </div>
                        </div>
                    </Card>
                </motion.div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
                <Tool
                    icon={Videocam}
                    title="Collect dataset clips"
                    body="Opens the data-collector camera window on the machine running the animation service, not in this browser."
                >
                    <Button
                        variant="outline"
                        disabled={busy === 'collect-data'}
                        onClick={() => call('collect-data')}
                    >
                        {busy === 'collect-data' ? 'Starting…' : 'Launch collector'}
                    </Button>
                </Tool>

                <Tool
                    icon={DeleteSweep}
                    title="Clear a word's cache"
                    body="Deletes the cached landmarks and rendered frames for one word, in both its Arabic and English forms. The next request re-renders it."
                >
                    <Field
                        label="Word"
                        value={cacheWord}
                        onChange={(e) => setCacheWord(e.target.value)}
                        placeholder="hello or مرحبا"
                    />
                    <Button
                        variant="danger"
                        disabled={!cacheWord.trim() || busy === 'clear-cache'}
                        onClick={() => {
                            if (!confirm(`Delete the cached clip for "${cacheWord.trim()}"?`)) return;
                            call('clear-cache', { word: cacheWord.trim() });
                        }}
                    >
                        Clear cache
                    </Button>
                </Tool>

                <Tool
                    icon={Build}
                    title="Animator utilities"
                    body="Runs the animator CLI on the service machine and reports back whatever it printed."
                >
                    <Select
                        label="Utility"
                        value={action}
                        onChange={(e) => setAction(e.target.value)}
                    >
                        {ACTIONS.map((a) => (
                            <option key={a.value} value={a.value}>
                                {a.label}
                            </option>
                        ))}
                    </Select>
                    <Field
                        label="Word or words"
                        value={actionWord}
                        onChange={(e) => setActionWord(e.target.value)}
                        disabled={!needsWord}
                        hint={
                            needsWord
                                ? 'Separate several with spaces.'
                                : 'This utility takes no word.'
                        }
                    />
                    <Button
                        variant="outline"
                        disabled={
                            busy === 'animator-utility' || (needsWord && !actionWord.trim())
                        }
                        onClick={() =>
                            call('animator-utility', { action, word: actionWord.trim() })
                        }
                    >
                        <PlayArrow aria-hidden="true" className="size-4" />
                        Run
                    </Button>
                </Tool>

                <Tool
                    icon={MovieFilter}
                    title="Record a special fix"
                    body="Opens the SFIX recorder on the service machine to capture a hand-made clip that overrides the generated one for a word."
                >
                    <Field
                        label="Word to record"
                        value={sfixWord}
                        onChange={(e) => setSfixWord(e.target.value)}
                    />
                    <Button
                        variant="outline"
                        disabled={!sfixWord.trim() || busy === 'sfix-record'}
                        onClick={() => call('sfix-record', { word: sfixWord.trim() })}
                    >
                        Launch recorder
                    </Button>
                </Tool>
            </div>
        </div>
    );
}
