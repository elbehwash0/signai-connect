export interface UserAvatarProps {
    url?: string | null;
    name: string;
    userId?: number | string;
    className?: string;
    onClick?: () => void;
    title?: string;
}

export default function UserAvatar({
    url,
    name,
    userId,
    className = "size-10",
    onClick,
    title
}: UserAvatarProps) {
    const isClickable = !!onClick;
    const clickClasses = isClickable ? "cursor-pointer transition-[transform,opacity] duration-200 motion-reduce:transform-none motion-reduce:transition-none active:scale-95 hover:opacity-90" : "";
    // A div with an onClick cannot be reached by Tab and does not fire on Enter.
    // Where the avatar is the control, make it behave like one.
    const a11y = isClickable
        ? {
            role: 'button' as const,
            tabIndex: 0,
            onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onClick?.();
                }
            },
        }
        : {};

    if (url) {
        return (
            <div
                onClick={onClick}
                title={title}
                aria-label={isClickable ? (title || name) : undefined}
                {...a11y}
                className={`${className} ${clickClasses} rounded-full bg-center bg-cover border border-line flex-shrink-0`}
                style={{ backgroundImage: `url(${url})` }}
            />
        );
    }

    // E-mail / Gmail style background colors
    const colors = [
        'bg-red-500 text-white',
        'bg-pink-500 text-white',
        'bg-purple-500 text-white',
        'bg-indigo-500 text-white',
        'bg-blue-500 text-white',
        'bg-teal-500 text-white',
        'bg-emerald-500 text-white',
        'bg-orange-500 text-white',
        'bg-amber-500 text-white',
        'bg-cyan-500 text-white'
    ];

    // Simple deterministic hash based on name or ID
    let hash = 0;
    const hashStr = String(name || userId || 'User');
    for (let i = 0; i < hashStr.length; i++) {
        hash = hashStr.charCodeAt(i) + ((hash << 5) - hash);
    }
    const colorClass = colors[Math.abs(hash) % colors.length];
    const letter = hashStr.charAt(0).toUpperCase();

    return (
        <div
            onClick={onClick}
            title={title}
            aria-label={isClickable ? (title || name) : undefined}
            {...a11y}
            className={`${className} ${clickClasses} rounded-full flex items-center justify-center font-bold text-center flex-shrink-0 border border-line ${colorClass}`}
        >
            {letter}
        </div>
    );
}
