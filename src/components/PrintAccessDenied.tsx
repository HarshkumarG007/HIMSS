import Link from "next/link";

export function PrintAccessDenied({ message }: { message: string }) {
  return (
    <section
      role="alert"
      className="mx-auto max-w-2xl rounded-lg border border-red-300 bg-white p-6 text-slate-900 shadow-sm"
    >
      <h1 className="text-lg font-bold text-red-800">Access Denied</h1>
      <p className="mt-2 text-sm text-slate-700">{message}</p>
      <Link
        href="/dashboard"
        className="mt-4 inline-block rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        Return to Dashboard
      </Link>
    </section>
  );
}
