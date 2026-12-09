import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
export const metadata = { title: "Recover your account" };
export default function Recover() {
  return (
    <div className="narrow">
      <Heading title="Recover your account" />
      <div className="panel">
        <AuthForm mode="recover" />
      </div>
    </div>
  );
}
