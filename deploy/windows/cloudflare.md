# Hosting on a Windows PC with Cloudflare

No domain? Use the [Tailscale guide](README.md) instead.

This puts the site on your own domain, served from your PC through a Cloudflare Tunnel, with no port forwarding. It works on Cloudflare's free plan.

## Check the terms first

Cloudflare's [CDN terms](https://www.cloudflare.com/service-specific-terms-application-services/) say free, Pro and Business sites need one of its paid services to serve video "and other large files", and that it can limit or switch off ones that don't. Mod downloads are large files. Read the current wording and decide whether you're all right with that before you depend on this setup.

## What you need

- A Windows PC that still gets security updates.
- [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/), using Linux containers.
- A domain that's been added to your Cloudflare account.
- An SMTP account for sign-up and password reset emails: server, port (465 or 587), username, password or key, and a verified From address.

With Gmail, that's `smtp.gmail.com`, port `465`, your full address as both username and From, and an [app password](https://support.google.com/mail/answer/185833) typed without spaces. Not every account can do this, see [Google's SMTP notes](https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app).

## Make the tunnel

1. In the Cloudflare dashboard, open Networking > Tunnels and create a tunnel. Pick Docker and copy the token, the long value starting with `eyJ`. Don't run the command it shows, the launcher does that part.
2. Add a published application route to the tunnel. Use the address you want, such as `mods.example.com`, and set the service URL to `http://proxy:80`.
3. In your domain's SSL/TLS settings, turn on Always Use HTTPS.

Cloudflare's [tunnel setup page](https://developers.cloudflare.com/tunnel/setup/) has the current screens.

## Setting it up

Get the source onto the PC, open Docker Desktop, and double-click `Start BEASTYARD on Cloudflare.cmd`. Then go through the menu:

1. **Set up email, domain and tunnel.** Enter the address from step 2 above, the token and your SMTP details.
2. **Start or update the public stack.** The first run builds everything and downloads virus signatures, so give it a few minutes. The site isn't online yet.
3. **Publish and open the public link.** It checks the site, scanner and email login, then starts the tunnel.
4. **Make a verified profile an admin.** First sign up on the public site, confirm your email and create a profile. Then enter your handle here.

If Windows blocks the script, right-click the ZIP you downloaded, open Properties, tick Unblock, and extract it again.

Your settings are saved in `deploy/windows/public.env`. It contains the tunnel token, your email password and the database keys, so keep it to yourself.

## Large uploads

Cloudflare rejects any single request over 100 MB, so the site sends ZIPs bigger than 50 MiB in pieces and joins them on your PC. The 250 MiB limit still applies, and people download one ordinary ZIP. There's nothing to set up.

## Closed beta

Option **7** puts a password in front of the site, the same as [in the Tailscale setup](README.md#closed-beta).

## Before announcing it

Go through [the same checks](README.md#before-announcing-it) as the Tailscale setup, and make one of your test ZIPs bigger than 100 MB.

## GitHub Pages

Follow [Connect GitHub Pages](README.md#connect-github-pages), with your domain as `PAGES_BACKEND_URL` (for example `https://mods.example.com`) and the Cloudflare launcher for options 6 and 2.

## Keeping it running

- The PC has to stay awake with Docker Desktop running.
- Pick **5** to take the site offline. Nothing is deleted, and **3** puts it back.
- To update, copy in the new source, keep your `public.env`, and pick **2**.
- Back up the same things as in [the Tailscale guide](README.md#keeping-it-running).
- Both launchers use the same accounts and files. To move over from Tailscale, turn the public link off there (option 5), then run options 1 to 3 here.
