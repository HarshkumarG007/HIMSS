"use client";

import { useRef, useState } from "react";

/**
 * Zero-network HTML5 canvas signature pad capturing a SHA-256 digest of stroke bytes.
 * Explicitly stamped DEMO — NOT legally binding e-sign under IT Act 2000 / eSign.
 */
export function ConsentSignaturePad() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [sha256, setSha256] = useState<string | null>(null);

  function getPos(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function startDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    drawingRef.current = true;
    const p = getPos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  }

  function moveDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const p = getPos(e);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#0f172a";
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  function endDraw() {
    drawingRef.current = false;
  }

  async function captureHash() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    const enc = new TextEncoder().encode(dataUrl);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", enc);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    setSha256(hex);
  }

  function clearPad() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSha256(null);
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/40 p-4 text-xs">
      <p className="font-bold text-amber-950">
        Patient Consent Signature Capture (DEMO ONLY — NOT legally binding Aadhaar/DSC e-Sign)
      </p>
      <canvas
        ref={canvasRef}
        width={420}
        height={120}
        onPointerDown={startDraw}
        onPointerMove={moveDraw}
        onPointerUp={endDraw}
        onPointerLeave={endDraw}
        aria-label="Signature drawing canvas (demo only)"
        className="max-w-full cursor-crosshair rounded border border-slate-400 bg-white touch-none"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void captureHash()} className="rounded bg-teal-700 px-3 py-1 font-semibold text-white">Compute SHA-256</button>
        <button type="button" onClick={clearPad} className="rounded border border-slate-300 bg-white px-3 py-1">Clear</button>
      </div>
      {sha256 && <p className="break-all font-mono text-[11px] text-slate-800">SHA-256: {sha256}</p>}
    </div>
  );
}
