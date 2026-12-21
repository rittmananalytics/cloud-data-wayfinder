import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const api = process.env.WAYFINDER_API ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  server: {
    // The user guide and its screenshots live in ../docs, outside the front-end folder.
    fs: { allow: [".."] },
    // The API, the MCP server for AI assistants and its sign-in.
    proxy: Object.fromEntries(["/api", "/mcp", "/oauth", "/.well-known"].map((p) => [p, api])),
  },
});
