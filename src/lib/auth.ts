import NextAuth from "next-auth";
import Resend from "next-auth/providers/resend";
import { UpstashRedisAdapter } from "@auth/upstash-redis-adapter";
import { Redis } from "@upstash/redis";

function getRedis() {
  return new Redis({
    url: process.env.KV_REST_API_URL!,
    token: process.env.KV_REST_API_TOKEN!,
  });
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: UpstashRedisAdapter(getRedis()),
  providers: [
    Resend({
      apiKey: process.env.AUTH_RESEND_KEY,
      from: process.env.EMAIL_FROM ?? "Equilance <no-reply@equilance.co>",
      sendVerificationRequest: async ({ identifier, url, provider }) => {
        const { Resend: ResendClient } = await import("resend");
        const client = new ResendClient(provider.apiKey);
        await client.emails.send({
          from: provider.from as string,
          to: identifier,
          subject: "Sign in to Equilance Portal",
          html: `
            <div style="background:#0a0a0a;color:#ededed;font-family:sans-serif;padding:40px;max-width:480px;margin:0 auto;border-radius:8px;">
              <p style="font-size:13px;color:#8a8a8a;margin:0 0 24px;letter-spacing:2px;">EQUILANCE PORTAL</p>
              <h1 style="font-size:28px;margin:0 0 16px;color:#ededed;font-weight:700;">Your sign-in link</h1>
              <p style="color:#8a8a8a;margin:0 0 32px;font-size:15px;">Click below to access your credit report portal. Link expires in 24 hours.</p>
              <a href="${url}" style="display:inline-block;background:#c8f135;color:#0a0a0a;font-weight:700;padding:14px 28px;border-radius:4px;text-decoration:none;font-size:15px;">Access My Portal</a>
              <p style="color:#8a8a8a;font-size:12px;margin:32px 0 0;">If you didn't request this, ignore this email.</p>
            </div>
          `,
        });
      },
    }),
  ],
  session: { strategy: "database" },
  pages: {
    signIn: "/login",
    verifyRequest: "/login/verify",
    error: "/login",
  },
  callbacks: {
    session({ session, user }) {
      if (user?.id) session.user.id = user.id;
      const admins = (process.env.ADMIN_EMAILS ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const email = (user?.email ?? session.user?.email ?? "").toLowerCase();
      session.user.role = email && admins.includes(email) ? "admin" : "client";
      return session;
    },
  },
});
