import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // The user guide and its screenshots live in ../docs, outside the front-end folder.
    fs: { allow: [".."] },
    proxy: { "/api": process.env.WAYFINDER_API ?? "http://localhost:8000" },
  },
});
