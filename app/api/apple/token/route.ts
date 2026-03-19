import { NextResponse } from "next/server";
import { SignJWT, importPKCS8 } from "jose";

export async function GET() {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  const privateKey = process.env.APPLE_PRIVATE_KEY;

  if (!teamId || !keyId || !privateKey) {
    return NextResponse.json({ error: "Missing Apple Music credentials" }, { status: 500 });
  }

  try {
    // APPLE_PRIVATE_KEY can be base64-encoded or raw PEM
    let pem = privateKey;
    if (!pem.includes("-----BEGIN")) {
      pem = Buffer.from(pem, "base64").toString("utf-8");
    }

    const key = await importPKCS8(pem, "ES256");

    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .setIssuer(teamId)
      .setIssuedAt()
      .setExpirationTime("180d")
      .sign(key);

    return NextResponse.json({ token });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
