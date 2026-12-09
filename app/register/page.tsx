import Link from "next/link";
import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
export const metadata = { title: "Create an account" };
export default function Register() {
  return (
    <div className="narrow">
      <Heading
        title="Create an account"
        detail="Publish mods, follow creators, and join package discussions."
      />
      <div className="panel">
        <AuthForm mode="signup" />
      </div>
      <p className="small">
        By making an account you agree to the <Link href="/rules">rules</Link>. The{" "}
        <Link href="/privacy">privacy page</Link> says what we store.
      </p>
      <p className="subnav">
        <Link href="/login">Sign in</Link>
      </p>
    </div>
  );
}
