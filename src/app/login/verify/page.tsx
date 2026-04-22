export default function VerifyPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm text-center">
        <p className="font-mono text-xs text-muted tracking-widest mb-8 uppercase">
          Equilance Portal
        </p>
        <h1 className="font-headline text-5xl text-fg mb-4">Check your email</h1>
        <p className="font-body text-muted text-sm">
          A sign-in link was sent to your email address. Click it to access your portal.
          The link expires in 24 hours.
        </p>
      </div>
    </main>
  );
}
