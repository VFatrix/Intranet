/** Creates a gate cookie value without sending the passcode to the browser. */
export async function demoGateToken(passcode: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passcode),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("avemel-demo-gate-v1"));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function acceptsDemoPasscode(configured: string | undefined, given: string): boolean {
  return Boolean(configured) && given === configured;
}
