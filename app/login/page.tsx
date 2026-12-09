import Link from "next/link";
import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
export const metadata = { title: "Sign in" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ verified?: string; reset?: string; error?: string }>;
}) {
  const query = await searchParams;
  return (
    <div className="narrow">
      <Heading title="Sign in" />
      <div className="panel">
        {query.verified && !query.error && (
          <p className="form-success">Email verified. You can sign in.</p>
        )}
        {query.error && (
          <p className="form-error">
            That verification link could not be used. Request another one.
          </p>
        )}
        {query.reset && (
          <p className="form-success">Password changed. Sign in with the new password.</p>
        )}
        <AuthForm mode="login" />
      </div>
      <nav className="subnav" aria-label="Account help">
        <Link href="/register">Create account</Link>
        <Link href="/recover">Forgot password?</Link>
        <Link href="/verify">Resend verification</Link>
      </nav>
    </div>
  );
}
