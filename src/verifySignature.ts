import * as ed from "@noble/ed25519";

// HighLevel signs Conversation Provider "Delivery URL" webhook calls with
// Ed25519 and sends the signature in the `X-GHL-Signature` header.
// GHL_WEBHOOK_PUBLIC_KEY must be set to the public key HighLevel publishes
// for this — plug in the real value from HighLevel's docs once the
// Marketplace app is created; this function refuses to "pass" a request if
// that env var is missing, rather than silently trusting unverified input.
export async function verifyGhlSignature(rawBody: string, signatureHeader?: string) {
  const publicKeyHex = process.env.GHL_WEBHOOK_PUBLIC_KEY;
  if (!publicKeyHex) {
    throw new Error(
      "GHL_WEBHOOK_PUBLIC_KEY is not set — cannot verify webhook authenticity"
    );
  }
  if (!signatureHeader) return false;

  const message = new TextEncoder().encode(rawBody);
  const signature = Buffer.from(signatureHeader, "base64");
  const publicKey = Buffer.from(publicKeyHex, "hex");

  return ed.verify(signature, message, publicKey);
}
