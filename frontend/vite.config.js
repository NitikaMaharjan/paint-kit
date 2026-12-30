import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      // the images behind the doodle color palettes are outside the frontend folder
      allow: ['.', '../doodle-classifier/255x255/colorpalettes'],
    },
  },
})
