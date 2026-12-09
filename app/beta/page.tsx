import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { betaCookie, betaUnlocked } from "@/lib/beta";
import { BetaForm } from "../ui/beta-form";

export const metadata = { title: "Closed beta" };

export default async function BetaDoor() {
  if (betaUnlocked((await cookies()).get(betaCookie)?.value)) redirect("/");
  return (
    <div className="hero">
      <div className="hero-copy">
        <h1>
          Closed <span>beta.</span>
        </h1>
        <p>
          The site is still being tested. If you were invited, enter the password you were sent.
        </p>
        <BetaForm />
      </div>
    </div>
  );
}
