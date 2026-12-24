import { APP_BRAND_NAME, APP_VERSION, NON_AFFILIATION_NOTICE } from "@/lib/reality/demo-enforcement";
import { PRINT_SPECIMEN_STAMPS, type PrintDocKind } from "@/lib/reality/warning-registry";

export function PrintSpecimenStamp({
  docType,
  generatedAt,
  position,
}: {
  docType: PrintDocKind;
  generatedAt: Date;
  position: "top" | "bottom";
}) {
  const info = PRINT_SPECIMEN_STAMPS[docType];
  return (
    <aside
      role="note"
      aria-label={info.stamp}
      className={`print-specimen-stamp rounded-md px-3 py-2 text-xs ${
        position === "top" ? "mb-4" : "mt-5"
      }`}
    >
      <p className="font-extrabold uppercase tracking-wide">{info.stamp}</p>
      <p className="mt-0.5">
        {info.summary} <strong>Consequence:</strong> {info.consequence}
      </p>
      <p className="mt-1 font-mono text-[10px]">
        Source: {APP_BRAND_NAME} ({APP_VERSION}) · Synthetic-data prototype · Generated:{" "}
        {generatedAt.toISOString()} · {NON_AFFILIATION_NOTICE}
      </p>
    </aside>
  );
}
