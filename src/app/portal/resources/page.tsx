export const dynamic = "force-dynamic";

import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  getLeadByEmail,
  getPurchasesByLead,
  getAllBooks,
  type Book,
} from "@/lib/airtable";
import { PortalShell } from "@/components/PortalShell";
import { BookDownloadButton } from "@/components/BookDownloadButton";

function fmtPrice(cents: number | null): string {
  if (cents == null) return "";
  return "$" + (cents / 100).toFixed(2);
}

export default async function ResourcesPage() {
  const session = await auth();
  if (!session?.user?.email) redirect("/login");

  const lead = await getLeadByEmail(session.user.email);
  const [allBooks, purchases] = await Promise.all([
    getAllBooks(),
    lead ? getPurchasesByLead(lead.id) : Promise.resolve([]),
  ]);

  const ownedIds = new Set(purchases.flatMap((p) => p.bookIds));
  const owned = allBooks.filter((b) => ownedIds.has(b.id));
  const available = allBooks.filter((b) => !ownedIds.has(b.id));

  const clientName = lead?.leadName ?? session.user.email;

  return (
    <PortalShell clientName={clientName} clientEmail={session.user.email}>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <header className="mb-10">
          <p className="mb-2 font-mono text-xs tracking-[0.22em] text-[#c8f135] opacity-70">
            RESOURCES
          </p>
          <h1 className="font-[Bebas_Neue] text-4xl tracking-wide text-white">
            Your Library
          </h1>
          <p className="mt-2 max-w-prose text-sm text-neutral-400">
            Download what you own. Buy what's missing. Download links last one
            hour — re-open this page any time to get a fresh one.
          </p>
        </header>

        {allBooks.length === 0 ? (
          <EmptyCatalog />
        ) : (
          <>
            <Section title="Your Books" eyebrow="OWNED">
              {owned.length === 0 ? (
                <EmptyOwned />
              ) : (
                <Grid>
                  {owned.map((b) => <OwnedCard key={b.id} book={b} />)}
                </Grid>
              )}
            </Section>

            {available.length > 0 && (
              <Section title="Available" eyebrow="CATALOG">
                <Grid>
                  {available.map((b) => <AvailableCard key={b.id} book={b} />)}
                </Grid>
              </Section>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}

function Section({ title, eyebrow, children }: { title: string; eyebrow: string; children: React.ReactNode }) {
  return (
    <section className="mb-12">
      <div className="mb-4 flex items-baseline gap-3">
        <p className="font-mono text-[10px] tracking-[0.22em] text-[#c8f135] opacity-70 uppercase">
          {eyebrow}
        </p>
        <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-white">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
}

function CardShell({ children, dim }: { children: React.ReactNode; dim?: boolean }) {
  return (
    <article
      className={`flex flex-col gap-4 rounded-lg border p-5 transition-colors ${
        dim
          ? "border-white/5 bg-white/[0.015] hover:border-white/10"
          : "border-white/10 bg-white/[0.025] hover:border-white/20"
      }`}
    >
      {children}
    </article>
  );
}

function CardHeader({ book, priceLabel }: { book: Book; priceLabel?: string | null }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <h3 className="font-[Bebas_Neue] text-2xl leading-tight tracking-wide text-white">
          {book.title}
        </h3>
        <p className="mt-2 font-mono text-[10px] tracking-[0.18em] text-neutral-500 uppercase">
          PDF · Equilance Press{priceLabel ? ` · ${priceLabel}` : ""}
        </p>
      </div>
    </div>
  );
}

function OwnedCard({ book }: { book: Book }) {
  return (
    <CardShell>
      <CardHeader book={book} />
      <BookDownloadButton slug={book.slug} />
    </CardShell>
  );
}

function AvailableCard({ book }: { book: Book }) {
  const link = book.stripePaymentLink;
  return (
    <CardShell dim>
      <CardHeader book={book} priceLabel={fmtPrice(book.priceCents)} />
      {link ? (
        <a
          href={link}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center justify-center gap-2 rounded-md border border-[#c8f135]/40 bg-[#c8f135]/10 px-4 py-2 text-sm font-bold text-[#c8f135] transition-colors hover:border-[#c8f135]/60 hover:bg-[#c8f135]/15"
        >
          Buy {fmtPrice(book.priceCents)}
        </a>
      ) : (
        <button
          disabled
          className="inline-flex items-center justify-center gap-2 rounded-md border border-white/10 bg-white/[0.02] px-4 py-2 text-sm font-bold text-neutral-500"
        >
          Coming soon
        </button>
      )}
    </CardShell>
  );
}

function EmptyOwned() {
  return (
    <p className="font-mono text-xs tracking-[0.06em] text-neutral-500">
      You haven't purchased any books yet — pick one below.
    </p>
  );
}

function EmptyCatalog() {
  return (
    <div className="rounded-lg border border-dashed border-white/10 p-10 text-center">
      <p className="font-mono text-xs tracking-[0.2em] text-neutral-500 uppercase">
        Catalog coming soon
      </p>
      <p className="mt-3 text-sm text-neutral-400">
        Books and guides will appear here as they're released.
      </p>
    </div>
  );
}
