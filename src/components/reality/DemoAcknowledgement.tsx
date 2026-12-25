"use client";

import Link from "next/link";
import { DEMO_ACK_STATEMENT } from "@/lib/reality/demo-enforcement";

/**
 * Explicit, unchecked-by-default acknowledgement for demonstration entry points
 * (`/login`, `/book`, `/kiosk`).
 *
 * PRIVACY & LEGAL NOTE:
 * - Stores ZERO personal data or cookies (freshly unchecked per page load).
 * - NOT a legal waiver and NOT a substitute for server-side controls.
 */
export function DemoAcknowledgement({
  id,
  checked,
  onChange,
  compact = false,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border border-amber-300 bg-amber-50 text-amber-950 ${
        compact ? "p-2.5 text-[11px]" : "p-3 text-xs"
      }`}
    >
      <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5">
        <input
          id={id}
          name="demoAcknowledgement"
          type="checkbox"
          required
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-700 text-teal-700 focus:ring-2 focus:ring-teal-700"
        />
        <span className="leading-relaxed">
          {DEMO_ACK_STATEMENT}{" "}
          <Link href="/transparency" className="font-semibold underline underline-offset-2">
            Read Reality Ledger
          </Link>{" "}
          ·{" "}
          <Link href="/legal" className="font-semibold underline underline-offset-2">
            Legal Drafts
          </Link>
        </span>
      </label>
    </div>
  );
}
