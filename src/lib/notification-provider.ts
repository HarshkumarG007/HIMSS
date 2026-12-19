/**
 * Asynchronous Notification Provider Abstraction (ADR-030 / Slice D).
 * Decoupled from transactional queue writes: delivery failures NEVER roll back
 * a committed booking, token issuance, or queue transition.
 */

export interface NotificationMessage {
  channel: "SMS" | "WHATSAPP" | "IN_APP";
  recipientMasked: string;
  template: "BOOKING_CONFIRMED" | "TOKEN_CALLED" | "BOOKING_CANCELLED" | "WAITLIST_OFFER";
  tokenDisplay: string;
  facilityCode: string;
  idempotencyKey?: string;
}

export interface NotificationResult {
  queued: boolean;
  provider: string;
  isDemoStub: boolean;
}

export interface NotificationProvider {
  readonly name: string;
  readonly isDemoStub: boolean;
  enqueue(msg: NotificationMessage): Promise<NotificationResult>;
}

export class DemoNoOpNotificationProvider implements NotificationProvider {
  public readonly name = "DEMO_NOOP_NOTIFIER";
  public readonly isDemoStub = true;

  public async enqueue(msg: NotificationMessage): Promise<NotificationResult> {
    void msg;
    return { queued: false, provider: this.name, isDemoStub: true };
  }
}

export function getNotificationProvider(): NotificationProvider {
  return new DemoNoOpNotificationProvider();
}
