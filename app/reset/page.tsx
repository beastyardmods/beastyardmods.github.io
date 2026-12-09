import Link from "next/link";
import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
export default async function Reset({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <div className="narrow">
      <Heading title="Reset your password" />
      <div className="panel">
        {token ? (
          <AuthForm mode="reset" token={token} />
        ) : (
          <Link href="/recover">Request a new reset link</Link>
        )}
      </div>
    </div>
  );
}
