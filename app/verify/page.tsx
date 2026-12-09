import { AuthForm } from "../ui/forms";
import { Heading } from "../ui/present";
export default function Verify() {
  return (
    <div className="narrow">
      <Heading title="Resend verification" />
      <div className="panel">
        <AuthForm mode="resend" />
      </div>
    </div>
  );
}
