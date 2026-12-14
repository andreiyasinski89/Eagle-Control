import NextAuth, { type Session } from "next-auth";
import { cookies } from "next/headers";
import Google from "next-auth/providers/google";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Provider } from "next-auth/providers";
import { db } from "@/server/db";
import { sendMail } from "@/server/mail";
import { MailError } from "@/server/mail/errors";
import { syncGrantedPlans } from "@/server/services/grants";
import { initAccessForNewUser } from "@/server/services/account-access";
import { applySignupIntent, intentLocale } from "@/server/services/signup";
import { confirmLink } from "./confirm-link";
import { noteSignInMailFailure } from "./mail-failures";
import { resilientSession } from "./resilient";
import { signInMail } from "./mail-texts";

const providers: Provider[] = [
  {
    id: "email",
    type: "email",
    name: "Email",
    maxAge: 15 * 60,
    from: process.env.MAIL_FROM,
    options: {},
    async sendVerificationRequest({ identifier, url }) {
      const link = confirmLink(url);
      // In the language the person was using on the page, when they said so while creating the account.
      const locale = await intentLocale(identifier).catch(() => "en" as const);
      try {
        await sendMail({ to: identifier, ...signInMail(locale, link) });
      } catch (e) {
        noteSignInMailFailure(identifier, e instanceof MailError ? e.info.kind : "unknown");
        throw e;
      }
    },
  },
];

if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      // Same email → same user: Google verifies addresses, so linking is safe here.
      allowDangerousEmailAccountLinking: true,
    }),
  );
}

const nextAuth = NextAuth({
  adapter: PrismaAdapter(db),
  session: { strategy: "database" },
  providers,
  // A used or expired link lands on our own sign-in page (with a plain explanation), not on Auth.js's bare error page.
  pages: { signIn: "/sign-in", verifyRequest: "/sign-in?sent=1", error: "/sign-in" },
  events: {
    // A brand-new account: give it the name and language typed on the sign-up form, and the sponsor's link it came through.
    async createUser({ user }) {
      if (!user.id || !user.email) return;
      try {
        await applySignupIntent({ id: user.id, email: user.email });
      } catch (e) {
        console.error("sign-up bookkeeping failed", e instanceof Error ? e.message : e);
      }
      // The 7-day trial starts now; a person who came through the platform owner's own link has free access instead.
      try {
        await initAccessForNewUser(user.id);
      } catch (e) {
        console.error("access bookkeeping failed", e instanceof Error ? e.message : e);
      }
    },
    // Signing in required agreeing to the terms (the form will not send without it), so this is the first agreement.
    async signIn({ user }) {
      if (!user.id) return;
      try {
        await db.user.updateMany({ where: { id: user.id, termsAcceptedAt: null }, data: { termsAcceptedAt: new Date() } });
        await syncGrantedPlans(user.id);
      } catch (e) {
        console.error("sign-in bookkeeping failed", e instanceof Error ? e.message : e);
      }
    },
  },
  callbacks: {
    // An account the platform owner has suspended cannot sign in (its open sessions are removed when it is suspended).
    async signIn({ user }) {
      if (!user.id) return true;
      const u = await db.user.findUnique({ where: { id: user.id }, select: { suspendedAt: true } });
      return !u?.suspendedAt;
    },
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
});

export const { handlers, signIn, signOut } = nextAuth;

/** Who is signed in. A failed lookup is not a sign-out: see `resilientSession`. */
export const auth = (): Promise<Session | null> =>
  resilientSession<Session>({
    read: () => nextAuth.auth(),
    token: async () => {
      const jar = await cookies();
      return jar.get("__Secure-authjs.session-token")?.value ?? jar.get("authjs.session-token")?.value ?? null;
    },
    valid: async (token) => {
      const row = await db.session.findUnique({ where: { sessionToken: token }, select: { expires: true } });
      return !!row && row.expires > new Date();
    },
  });
