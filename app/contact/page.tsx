import { contactEmail } from "@/lib/model";
import { Heading, Section } from "../ui/present";
export const metadata = { title: "Contact" };
export default function Contact() {
  return (
    <article className="reading">
      <Heading title="Contact" />
      <p>
        Email <a href={"mailto:" + contactEmail}>{contactEmail}</a>.
      </p>
      <Section title="A problem with a mod">
        <p>
          If something is broken, stolen or shouldn’t be up, use the flag on the mod’s page. You
          need to be signed in, and it goes to the moderators. You can also email a link to it.
        </p>
      </Section>
      <Section title="A moderation decision">
        <p>To appeal one, sign in and choose My appeals in the account menu.</p>
      </Section>
      <Section title="Security problems">
        <p>If you find a security hole in the site, email it rather than posting it publicly.</p>
      </Section>
    </article>
  );
}
