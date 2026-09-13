import crypto from "node:crypto";

// HighLevel signs Conversation Provider "Delivery URL" webhook calls with
// Ed25519 and sends the signature (base64) in the X-GHL-Signature header.
// This is HighLevel's own published public key from their Webhook
// Integration Guide — it's the same key for every marketplace app, not
// something generated per-app, so there's nothing to configure per install.
const GHL_WEBHOOK_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=
-----END PUBLIC KEY-----`;

export async function verifyGhlSignature(rawBody: string, signatureHeader?: string) {
  if (!signatureHeader) return false;

  try {
    const payload = Buffer.from(rawBody, "utf8");
    const signature = Buffer.from(signatureHeader, "base64");
    return crypto.verify(null, payload, GHL_WEBHOOK_PUBLIC_KEY_PEM, signature);
  } catch {
    return false;
  }
}
