import Link from "next/link";
import { notFound } from "next/navigation";
import { env, viewer } from "@/lib/auth";
import { pagesOrigin, pagesRequest } from "@/lib/pages-access";
import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
import { CancelConnect, ConnectForm } from "./connect-form";

export const metadata = {
  title: "Connect to BEASTYARD",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PagesConnect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const input = await searchParams;
  const frontend = pagesOrigin();
  const query = pagesRequest.safeParse(input);
  if (!frontend || !query.success) notFound();
  const fields = query.data;
  const url = "/pages-connect?" + new URLSearchParams(fields);
  const { session, profile } = await viewer();
  const register = !session && input.screen === "register" && fields.mode === "login";
  return (
    <div className="narrow">
      <Heading
        title={
          register
            ? "Create your BEASTYARD account"
            : fields.mode === "password"
              ? "Change your BEASTYARD password"
              : "Sign in to BEASTYARD"
        }
      />
      <div className="panel stack">
        <p>
          You’re on <strong>{new URL(env("BETTER_AUTH_URL")).host}</strong>. When you finish, you’ll
          return to <strong>{new URL(frontend).host}</strong>.
        </p>
        {session?.user.emailVerified ? (
          <>
            <p>
              Signed in as <strong>{profile?.handle ?? session.user.name}</strong>.
            </p>
            <ConnectForm fields={fields} frontend={frontend} />
          </>
        ) : (
          <AuthForm mode={register ? "signup" : "login"} afterLogin={url} />
        )}
      </div>
      {!session?.user.emailVerified && (
        <nav className="subnav" aria-label="Account help">
          <Link href={register ? url : url + "&screen=register"}>
            {register ? "Back to sign in" : "Create account"}
          </Link>
          <Link href="/recover" target="_blank" rel="noopener">
            Forgot password?
          </Link>
          <Link href="/verify" target="_blank" rel="noopener">
            Resend verification
          </Link>
        </nav>
      )}
      <p>
        <CancelConnect frontend={frontend} />
      </p>
    </div>
  );
}
