import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: "/",
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("jspdf") || id.includes("html2canvas-pro")) return "pdf-export";
            if (id.includes("chart.js") || id.includes("react-chartjs-2")) return "charts";
            if (id.includes("framer-motion")) return "motion";
          }
        },
      },
    },
  },
  server: {
    allowedHosts: ['sti-gorms.online', 'https://sti-record-management-system.vercel.app'],
    host: true,
    proxy: {
       
    },
  },
})
