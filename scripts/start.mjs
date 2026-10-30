/**
 * Starts the production server from the standalone build.
 *
 *   npm start
 *
 * Next's standalone server.js changes into its own directory before it runs,
 * so a relative DATABASE_PATH would resolve to .next/standalone/data/ — a
 * brand-new, empty database — rather than the real one. The container is
 * immune because its paths are absolute; this makes a local `npm start` the
 * same, anchoring both paths to the project root unless they are already set.
 */
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const server = path.join(root, ".next", "standalone", "server.js");

if (!fs.existsSync(server)) {
  console.error("No standalone build found. Run `npm run build` first.");
  process.exit(1);
}

const absolute = (value, fallback) =>
  path.isAbsolute(value ?? "") ? value : path.join(root, value || fallback);

// A demonstration copy keeps nothing: its database and uploads live in the
// scratch space, and it fills itself with the invented company on first use.
const demo = process.env.DEMO_MODE === "1";

process.env.DATABASE_PATH = demo
  ? process.env.DATABASE_PATH ?? "/tmp/avemel-demo/avemel.db"
  : absolute(process.env.DATABASE_PATH, "data/avemel.db");
process.env.UPLOAD_DIR = demo
  ? process.env.UPLOAD_DIR ?? "/tmp/avemel-demo/uploads"
  : absolute(process.env.UPLOAD_DIR, "data/uploads");
process.env.NODE_ENV ??= "production";

await import(pathToFileURL(server).href);
