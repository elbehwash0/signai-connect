/**
 * Where the three back-end services are, as seen from the browser.
 *
 * The site talks to three separate processes: Django on 8000 (accounts, posts,
 * community, admin), the api-server on 3001 (the sign animator), and
 * `ws_server.py` on 8002 (the recogniser). Their addresses used to be written
 * into the call sites as `http://localhost:3001` and friends, which is right
 * only while the page and the services sit on the same machine. Open the site
 * from anywhere else — a Codespace, a phone on the same wifi — and those URLs
 * name *the visitor's own* machine, so the page loads perfectly and every sign
 * feature fails.
 *
 * The rule below: when the page came from loopback, use the direct addresses —
 * byte for byte what the call sites hardcoded, so nothing about running this
 * locally changes. Otherwise use a relative path and let the dev server proxy it
 * (see `vite.config.ts`), so every request arrives over the one origin the
 * visitor already reached. That means one forwarded port instead of four, and no
 * CORS to configure, because nothing is cross-origin any more.
 *
 * An explicit `VITE_*` value always wins, for a deployment where the services
 * live on named hosts.
 */

/** Hostnames that mean "this same machine". `[::1]` is how a browser spells IPv6 loopback. */
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]', '::1'];

/**
 * Whether the page was served from this machine, so the services are reachable
 * on localhost. A LAN address (`192.168.x.x`) deliberately does *not* count: the
 * visitor is somewhere else, so it takes the proxy path too.
 */
export const servedLocally: boolean =
    typeof window === 'undefined' || LOOPBACK.includes(window.location.hostname);

const env: Record<string, string | undefined> = (import.meta as any).env ?? {};

/** Django, including the `/api` prefix the axios client has always carried. */
export const DJANGO_API_BASE: string =
    env.VITE_API_BASE_URL || (servedLocally ? 'http://localhost:8000/api' : '/api');

/**
 * The api-server, with no path: callers append their own `/api/…`, and
 * `absoluteSignUrl` appends `/animations/…` for rendered sprite frames. The
 * proxy prefix is `/sign-api` and not `/api` because Django already owns `/api`
 * on this origin.
 */
export const SIGN_HTTP_BASE: string =
    env.VITE_SIGN_API_URL || (servedLocally ? 'http://localhost:3001' : '/sign-api');

/**
 * The recogniser socket. Proxied, it has to follow the page's own scheme: a
 * `ws://` socket opened from an `https://` page is refused as mixed content,
 * which is every hosted case. No path rewrite is needed at the far end —
 * `ws_server.py`'s `router` treats any path it does not recognise as
 * sign-to-text, which is the only thing the UI opens this socket for.
 */
export const SIGN_WS_URL: string =
    env.VITE_SIGN_WS_URL ||
    (servedLocally
        ? 'ws://localhost:8002'
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/sign-ws`);
