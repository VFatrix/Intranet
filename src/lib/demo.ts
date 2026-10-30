/**
 * Demonstration mode: a throwaway copy of the app, filled with invented people
 * so it can be clicked through.
 *
 * It is not a way to run Avemel. The database lives in the platform's scratch
 * space, so every cold start begins again with the same fake company and
 * anything entered in between is lost.
 *
 * Kept in a module of its own, with no imports, so a page can ask whether it
 * is a demonstration without pulling the database driver in behind it.
 */
export const DEMO_MODE = process.env.DEMO_MODE === "1";
