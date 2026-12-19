"use client";

import { useMemo } from "react";
import { buildQrSvgPath } from "@/lib/qr-svg";

export function QrCodeSvg({
  value,
  label = "Token tracking QR code",
  className = "h-40 w-40",
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const qr = useMemo(() => {
    try {
      return buildQrSvgPath(value, 2);
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) return null;

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
      shapeRendering="crispEdges"
      className={`rounded-md bg-white p-1 ring-1 ring-slate-300 ${className}`}
    >
      <rect width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#ffffff" />
      <path d={qr.path} fill="#000000" />
    </svg>
  );
}
