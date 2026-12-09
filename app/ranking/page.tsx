import { Heading, Section } from "../ui/present";
export const metadata = { title: "Catalog ranking" };
export default function Ranking() {
  return (
    <article className="reading">
      <Heading title="How the catalog ranks mods" />
      <Section title="Search and sorting">
        <p>
          When you search, name matches come first, then similar words and spellings from the
          listing. Ties go to the higher score. With nothing typed in, the list is sorted by that
          score.
        </p>
        <p>
          The score goes up for verified or community tested releases, downloads this week,
          favorites, good ratings and an update in the last 90 days. It goes down for releases
          marked needs attention, broken, outdated or deprecated. Every mod starts with five
          imaginary three-star reviews, so a single five-star review can’t shoot it to the top.
        </p>
      </Section>
      <Section title="Download counts">
        <p>
          One download per person, per release, per day (UTC). If you’re not signed in, we tell
          people apart with a browser token or their connection. The count means a download was
          asked for, not that it finished.
        </p>
      </Section>
      <Section title="Verification">
        <p>
          Verified means staff tested that exact release and wrote down the setup, date, steps and
          result. It goes out of date after 180 days, or when the game build they tested is no
          longer supported. The virus scan is separate and says nothing about whether a mod works.
        </p>
      </Section>
    </article>
  );
}
