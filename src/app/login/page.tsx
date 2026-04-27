import { signIn } from "@/lib/auth";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

// Only allow internal portal paths as redirect targets, so a malicious
// ?next=https://evil.example can't hijack the post-sign-in redirect.
function safeRedirect(next: string | undefined): string {
  if (!next) return "/portal";
  if (next.startsWith("/") && !next.startsWith("//")) return next;
  return "/portal";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; email?: string; next?: string }>;
}) {
  const session = await auth();
  const params = await searchParams;
  const redirectTo = safeRedirect(params.next);

  if (session) redirect(redirectTo);

  const { error, email: prefillEmail } = params;

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <p className="font-mono text-xs text-muted tracking-widest mb-8 uppercase">
          Equilance Portal
        </p>
        <h1 className="font-headline text-5xl text-fg mb-3">
          Sign in
        </h1>
        <p className="font-body text-muted text-sm mb-10">
          Enter your email and we&apos;ll send you a secure link — no password needed.
        </p>

        {error && (
          <p className="text-sm text-negative mb-6 font-mono">
            {error === "Verification" ? "Link expired or already used. Request a new one." : "Something went wrong. Try again."}
          </p>
        )}

        <form
          action={async (formData: FormData) => {
            "use server";
            await signIn("resend", {
              email: formData.get("email"),
              redirectTo: safeRedirect(String(formData.get("next") ?? "")),
            });
          }}
          className="space-y-4"
        >
          <input type="hidden" name="next" value={redirectTo} />
          <input
            type="email"
            name="email"
            defaultValue={prefillEmail ?? ""}
            placeholder="your@email.com"
            required
            className="w-full bg-surface border border-white/10 text-fg font-mono text-sm px-4 py-3 rounded focus:outline-none focus:border-accent placeholder:text-muted"
          />
          <button
            type="submit"
            className="w-full bg-accent text-bg font-headline text-xl py-3 rounded hover:opacity-90 transition-opacity"
          >
            Send Sign-In Link
          </button>
        </form>
      </div>
    </main>
  );
}
