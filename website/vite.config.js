import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' keeps every asset path relative, so the built site works on any host or sub-path.
export default defineConfig({ plugins: [react()], base: './' });
