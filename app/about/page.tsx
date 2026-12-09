import Link from "next/link";
import { Heading, Section } from "../ui/present";
export const metadata = { title: "About" };
export default function About() {
  return (
    <article className="reading">
      <Heading
        title="About BEASTYARD"
        detail="A dedicated space to share and upload Gang Beasts mods and maps"
      />
      <Section title="Why?">
        <p>
          There has been a severe influx of low-quality mods on the Gang Beasts Thunderstore page
          lately. Multiple people, including myself, have grown tired of the sad dumpster fire that
          is the official Thunderstore page. So, I decided to spend some time creating an
          alternative where we, the Gang Beasts Modding Community, can moderate and choose what
          stays and what doesn't.
        </p>
      </Section>
      <Section title="AI labels">
        <p>
          To be clear, <em>AI generated mods aren't banned here</em>. Every release uploaded{" "}
          <i>must</i> disclose how much of the mod was AI generated, ranging from none to entirely.
          You are able to see it on the mod's respective page.
        </p>
        <p>
          To skip the generated ones, simply check the "Hide AI-generated" box on the{" "}
          <Link href="/browse">Mods page</Link>. The label is the creator’s own answer, so if you
          have reason to suspect that a mod has an inaccurate AI disclosure, feel free to submit a
          report.
        </p>
      </Section>
      <Section title="Before a mod goes up">
        <p>
          Uploads get a virus scan, and a moderator looks over each release before it’s published.
          Releases marked Verified have also been tested by staff. However, mods are not 100%
          guaranteed to work on all setups, so if you have any issues, contact the creator if
          possible.
        </p>
      </Section>
      <Section title="Not official">
        <p>
          This is a fan project. It isn’t affiliated with Boneloaf, who make Gang Beasts, or with
          Thunderstore, where{" "}
          <a href="https://thunderstore.io/c/gang-beasts/">most existing Gang Beasts mods</a> are.
        </p>
        <p>
          If you have a question or an idea, <Link href="/contact">get in touch</Link>.
        </p>
      </Section>
    </article>
  );
}
