# Hosting on a Windows PC

Have your own domain on Cloudflare? Use the [Cloudflare guide](cloudflare.md) instead.

This puts the site online from your own PC. It runs in Docker Desktop, and [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) gives it a public `https://...ts.net` address, so visitors only need a browser. It's separate from the local setup and starts out empty.

## What you need

- A Windows PC that still gets security updates.
- [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/), using Linux containers.
- [Tailscale](https://tailscale.com/docs/install/windows), signed in, with MagicDNS on. Your PC's name ends up in the public address, and a tailnet admin may have to approve Funnel.
- An SMTP account for sign-up and password reset emails: server, port (465 or 587), username, password or key, and a verified From address.

With Gmail, that's `smtp.gmail.com`, port `465`, your full address as both username and From, and an [app password](https://support.google.com/mail/answer/185833) typed without spaces. Not every account can do this, see [Google's SMTP notes](https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app).

## Setting it up

Get the source onto the PC, open Docker Desktop and Tailscale, and double-click `Start Public BEASTYARD.cmd`. Then go through the menu:

1. **Set up email and public address.** Enter your SMTP details. It picks up the Tailscale address by itself.
2. **Start or update the public stack.** The first run builds everything and downloads virus signatures, so give it a few minutes.
3. **Publish and open the public link.** It checks the site, scanner and email login first. If Tailscale opens a browser prompt, approve it and pick 3 again. If it complains about privileges, run the launcher as administrator.
4. **Make a verified profile an admin.** First open the public link from outside your tailnet, sign up, confirm your email and create a profile. Then enter your handle here.

If Windows blocks the script, right-click the ZIP you downloaded, open Properties, tick Unblock, and extract it again.

Your settings are saved in `deploy/windows/public.env`. It contains your email password and the database keys, so keep it to yourself.

## Closed beta

To keep the site private while people test it, pick **7**, choose a password of at least 10 characters, then pick **2**. Visitors see a sign-in page and nothing else until they enter it. Testers get a "Closed beta" bar at the top of every page, and their browser remembers the password for 30 days.

Anyone you give the password to can pass it on, so change it if it gets around. Changing it signs everyone out of the beta. While it's set, the GitHub Pages site sends visitors straight to the PC's sign-in page, as long as you've connected it with option **6**. To open the site, pick **7**, press Enter without typing anything, and pick **2**.

## Before announcing it

- From outside your own network, sign up with a second account and try a password reset.
- Take a harmless ZIP through upload, review, publishing, download and takedown.
- If you use GitHub Pages, check that signing in brings you back to the page you were on, including on a phone.
- Make a backup and try restoring it somewhere else.

## Connect GitHub Pages

This is optional. It serves the catalog from GitHub while your PC still does the real work.

1. Make a repository named `OWNER.github.io` (your user or organization name) and push the source to it.
2. Under Settings > Pages, set the source to GitHub Actions. Add an Actions variable called `PAGES_BACKEND_URL` with your `ts.net` address, no trailing slash. ([GitHub's guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site))
3. Run the "Publish BEASTYARD frontend" workflow from the Actions tab.
4. In the launcher, pick **6**, enter your `https://OWNER.github.io` address, then pick **2** to apply it.
5. Open the Pages site and try a listing, a download and signing in. If the sign-in window gets blocked, use **Use this tab instead**.

Browsing, downloads, sign-in, password changes and favorites work on the Pages site. Uploading, Creator Studio, reviews, discussions and moderation send you to the PC's address. The Pages tab only remembers your sign-in until you refresh it, or for an hour, so you may have to reconnect.

## Keeping it running

- The PC has to stay awake with Docker Desktop and Tailscale running. When it's offline, downloads and the catalog stop working, on GitHub Pages too.
- Everything goes over your home connection, within [Funnel's limits](https://tailscale.com/docs/features/tailscale-funnel#requirements-and-limitations).
- Pick **5** to take the site offline. Nothing is deleted, and **3** puts it back.
- To update, copy in the new source, keep your `public.env`, and pick **2**.
- Back up `public.env` and the `beastyard-public_pg-data` and `beastyard-public_storage-data` volumes together, somewhere other than this PC. Copying the project folder doesn't include the volumes. ([How to back up a Docker volume](https://docs.docker.com/engine/storage/volumes/#back-up-restore-or-migrate-data-volumes))
- If a bad release gets through, revoke it or hide the package. If the files have to disappear right away, delete them from delivery storage too.
