import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server bundle, so the container carries only what it
  // needs rather than the whole node_modules tree. Vercel builds its own
  // serverless bundle and does not want this, so it is left off there.
  output: process.env.VERCEL ? undefined : "standalone",
  serverExternalPackages: ["better-sqlite3"],
  // The schema is read from disk at runtime, so it has to survive the trace
  // that decides which files ship with the server.
  outputFileTracingIncludes: {
    "/**": ["./src/lib/schema.sql", "./demo/avemel-demo.db"],
  },
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
