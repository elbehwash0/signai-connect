import axios from 'axios';
import { clearSession, isPublicPath } from './lib/session';
import { DJANGO_API_BASE } from './lib/serviceOrigin';

const api = axios.create({
    // `http://localhost:8000/api` when the page is served locally, which is what
    // this line used to say outright. See lib/serviceOrigin.ts. This is also what
    // finally makes `VITE_API_BASE_URL` in .env do something — it was read by
    // nothing before, so setting it silently had no effect.
    baseURL: DJANGO_API_BASE,
});

// Request interceptor: attach JWT token to every request
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('access_token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Response interceptor: handle 401 errors
api.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401) {
            // Clear the whole key set — this used to leave `user_id` behind.
            clearSession();

            // Only bounce to the sign-in form from a page that actually needs a
            // session. This redirect used to fire from anywhere, so an expired
            // token turned every visit to `/` into a visit to `/login`. On a
            // public page the `signai:sessionchange` event that clearSession
            // dispatches is enough: the header re-renders as signed out and the
            // page stays where it is.
            if (!isPublicPath(window.location.pathname)) {
                window.location.href = '/login';
            }
        }
        return Promise.reject(error);
    }
);

export default api;
