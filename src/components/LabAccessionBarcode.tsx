import { computeCode39Bars } from "@/lib/barcode-code39";

/**
 * CSP-safe pure JSX Code 39 (ISO/IEC 16388) accession barcode for printed lab sheets.
 * Uses zero inline `style={{}}` and zero `dangerouslySetInnerHTML`.
 */
export function LabAccessionBarcode({
  accessionNumber,
  height = 44,
}: {
  accessionNumber: string;
  height?: number;
}) {
  let spec;
  try {
    spec = computeCode39Bars(accessionNumber, height);
  } catch {
    return (
      <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
        Barcode omitted: accession identifier is not valid ISO/IEC 16388 Code 39 text.
      </div>
    );
  }

  return (
    <figure className="inline-flex flex-col items-center rounded border border-slate-300 bg-white px-3 py-2">
      <svg
        role="img"
        aria-label={`${spec.standard} barcode for accession ${spec.value}`}
        viewBox={`0 0 ${spec.totalWidth} ${spec.height}`}
        shapeRendering="crispEdges"
        className="h-12 w-full max-w-[320px] bg-white"
        preserveAspectRatio="xMidYMid meet"
      >
        <rect x={0} y={0} width={spec.totalWidth} height={spec.height} fill="#ffffff" />
        {spec.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={0}
            width={bar.width}
            height={spec.height}
            fill="#000000"
          />
        ))}
      </svg>
      <figcaption className="mt-1 font-mono text-[11px] font-semibold tracking-widest text-slate-900">
        {spec.encodedValue}
      </figcaption>
      <p className="mt-0.5 text-[9px] text-slate-500">
        {spec.standard} accession ID only — not diagnostic or chain-of-custody validation.
      </p>
    </figure>
  );
}
