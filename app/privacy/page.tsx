import { contactEmail } from "@/lib/model";
import { Heading, Section } from "../ui/present";
export const metadata = { title: "Privacy" };
// Keep this true to the code: change it when what the site stores or loads changes.
export default function Privacy() {
  return (
    <article className="reading">
      <Heading
        title="Privacy"
        detail="What BEASTYARD stores about you. There are no ads and no analytics."
      />
      <Section title="If you only browse">
        <p>
          You don’t need an account to look around or download. So that a download counts once a day
          per person, we save a one-way code made from your IP address (or your account, if you’re
          signed in) and the date.
        </p>
      </Section>
      <Section title="If you make an account">
        <ul>
          <li>
            Your email address and a scrambled (hashed) copy of your password. We only email you to
            verify the address or reset the password.
          </li>
          <li>Your display name, handle, and any bio, website or picture you add.</li>
          <li>
            Your favorites, follows, collections, notifications and last 20 searches. You can clear
            the searches in Settings.
          </li>
        </ul>
        <p>
          We don’t save your IP address or browser with your account. To slow down password
          guessing, we keep a one-way code made from your IP address for about two days.
        </p>
      </Section>
      <Section title="What other people see">
        <p>
          Your profile, mods, reviews, issues, discussions, replies and public collections are
          public, including anything you put in an issue’s diagnostics box. Reports and appeals go
          to moderators. Your email address isn’t shown to other users.
        </p>
      </Section>
      <Section title="Cookies">
        <p>
          One keeps you signed in. The others remember your theme, which editor you use and which
          announcement you closed. During a closed beta, one also remembers that you entered the
          tester password.
        </p>
      </Section>
      <Section title="Other services">
        <p>
          Some pages load content straight from other sites, which then see your IP address: videos
          from YouTube or Vimeo, and mod icons from Thunderstore in dependency lists. Our email and
          hosting providers also handle the data needed to send you mail and serve the site.
        </p>
      </Section>
      <Section title="Deleting your account">
        <p>
          You can delete it in Settings. That removes your email and password, clears your bio,
          website and picture from your profile, and deletes your favorites, follows, private
          collections, notifications and search history. Published mods, reviews, posts, public
          collections and moderation records stay up under your name.
        </p>
        <p>
          For questions, or to ask for something else to be removed, email{" "}
          <a href={"mailto:" + contactEmail}>{contactEmail}</a>.
        </p>
      </Section>
    </article>
  );
}
