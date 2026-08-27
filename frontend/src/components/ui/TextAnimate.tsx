import { memo } from 'react';
import { motion, type Variants } from 'framer-motion';
import { directional, listStagger, useMotion, useReveal } from '../../lib/motion';

export type TextAnimation = 'fadeIn' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight';
export type TextSplit = 'text' | 'word' | 'character' | 'line';

interface TextAnimateProps {
    children: string;
    /** Split only short display copy; paragraphs should remain still and readable. */
    by?: TextSplit;
    animation?: TextAnimation;
    delay?: number;
    startOnView?: boolean;
    once?: boolean;
    /** Keep the visible segments decorative and expose one stable accessible name. */
    accessible?: boolean;
    className?: string;
}

const splitText = (text: string, by: TextSplit): string[] => {
    switch (by) {
        case 'word':
            return text.split(/(\s+)/);
        case 'character':
            return Array.from(text);
        case 'line':
            return text.split('\n');
        case 'text':
        default:
            return [text];
    }
};

function animationVariants(animation: TextAnimation, reduced: boolean): Variants {
    if (reduced || animation === 'fadeIn') {
        return {
            hidden: { opacity: 0 },
            show: { opacity: 1 },
        };
    }

    const axis = animation.replace('slide', '').toLowerCase() as 'up' | 'down' | 'left' | 'right';
    return directional(axis, { distance: 16, tier: 'gentle' });
}

function TextAnimateBase({
    children,
    by = 'word',
    animation = 'slideUp',
    delay = 0,
    startOnView = true,
    once = true,
    accessible = true,
    className = '',
}: TextAnimateProps) {
    const m = useMotion();
    const reveal = useReveal<HTMLSpanElement>({ once, amount: 0.25 });
    const segments = splitText(children, by);
    const itemVariants = animationVariants(animation, m.reduced);
    const containerVariants = listStagger('tight', { delayChildren: delay });

    return (
        <motion.span
            ref={reveal.ref}
            initial="hidden"
            animate={startOnView ? reveal.animate : 'show'}
            variants={containerVariants}
            aria-label={accessible ? children : undefined}
            className={`inline ${className}`}
        >
            {accessible && <span className="sr-only">{children}</span>}
            {segments.map((segment, index) => (
                <motion.span
                    key={`${by}-${index}-${segment}`}
                    variants={itemVariants}
                    aria-hidden={accessible ? true : undefined}
                    className={`${by === 'line' ? 'block' : 'inline-block whitespace-pre'} ${by === 'character' ? 'will-change-transform' : ''}`}
                >
                    {segment}
                </motion.span>
            ))}
        </motion.span>
    );
}

export const TextAnimate = memo(TextAnimateBase);
