export function secureCookies(
  env: { NODE_ENV?: string; ALLOW_INSECURE_COOKIES?: string } = process.env,
): boolean {
  const production = env.NODE_ENV === "production";

  if (production && env.ALLOW_INSECURE_COOKIES && env.ALLOW_INSECURE_COOKIES !== "false") {
    throw new Error("Production requires secure cookies. Remove ALLOW_INSECURE_COOKIES or set it to false.");
  }

  return production;
}
