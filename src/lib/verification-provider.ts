import { createHash, timingSafeEqual } from "node:crypto";

export interface VerificationChallengeResult {
  challengeId: string;
  provider: string;
  isDemoStub: boolean;
  expiresAt: Date;
  demoCodeHint?: string;
}

export interface VerificationCheckResult {
  verified: boolean;
  provider: string;
  isDemoStub: boolean;
}

export interface VerificationProvider {
  readonly name: string;
  readonly isDemoStub: boolean;
  sendChallenge(phone: string): Promise<VerificationChallengeResult>;
  verifyChallenge(phone: string, code: string): Promise<VerificationCheckResult>;
}

const DEMO_STUB_CODE = "000000";

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Clearly labeled non-production verification stub (ADR-030).
 * No paid SMS/TRAI-DLT gateway is wired yet; unverified phone numbers NEVER authorize
 * access to existing clinical records. Production remote guest booking must swap in a
 * licensed OTP provider before real patient rollout.
 */
export class DemoStubVerificationProvider implements VerificationProvider {
  public readonly name = "NON_PRODUCTION_DEMO_STUB";
  public readonly isDemoStub = true;

  public async sendChallenge(phone: string): Promise<VerificationChallengeResult> {
    const enabled =
      process.env.NODE_ENV !== "production" ||
      process.env.ENABLE_DEMO_VERIFICATION === "true";
    if (!enabled) {
      throw new Error(
        "Demo OTP verification stub is disabled in production without ENABLE_DEMO_VERIFICATION=true"
      );
    }
    const digest = createHash("sha256").update(phone.trim(), "utf8").digest("hex").slice(0, 12);
    return {
      challengeId: `demo-stub-${digest}`,
      provider: this.name,
      isDemoStub: true,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      demoCodeHint: DEMO_STUB_CODE,
    };
  }

  public async verifyChallenge(_phone: string, code: string): Promise<VerificationCheckResult> {
    const enabled =
      process.env.NODE_ENV !== "production" ||
      process.env.ENABLE_DEMO_VERIFICATION === "true";
    if (!enabled) {
      return { verified: false, provider: this.name, isDemoStub: true };
    }
    return {
      verified: safeCompare(code.trim(), DEMO_STUB_CODE),
      provider: this.name,
      isDemoStub: true,
    };
  }
}

export function getVerificationProvider(): VerificationProvider {
  return new DemoStubVerificationProvider();
}
