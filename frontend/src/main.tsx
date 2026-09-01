import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import App from './App'
import { GOOGLE_CLIENT_ID, GOOGLE_READY } from './lib/googleAuth'
import './index.css'

/**
 * The provider is what loads Google's `gsi/client` script, so it is only
 * mounted when there is a client id for that script to be used with — see
 * `lib/googleAuth`. Without one it would fetch a third-party script on every
 * page load to serve a button that cannot work, and `AuthPage` does not mount
 * anything that needs the context in that case.
 */
const tree = (
    <BrowserRouter>
        <App />
    </BrowserRouter>
)

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        {GOOGLE_READY ? (
            <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>{tree}</GoogleOAuthProvider>
        ) : (
            tree
        )}
    </React.StrictMode>,
)
