import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Honour PORT so a second dev server can run alongside one already holding
    // 5173. Unset in normal use, so the default is unchanged.
    port: Number(process.env.PORT) || 5173,
  },
})
