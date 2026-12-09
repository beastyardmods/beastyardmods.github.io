import { readFile } from "node:fs/promises";
import { join } from "node:path";

const messages = {
  verify: {
    subject: "Verify your BEASTYARD email",
    heading: "Verify your email",
    body: "Confirm this address to finish setting up your BEASTYARD account.",
    button: "Verify email",
    ignore: "If you didn’t make an account, you can ignore this email.",
  },
  reset: {
    subject: "Reset your BEASTYARD password",
    heading: "Reset your password",
    body: "Someone asked to reset the password on your BEASTYARD account.",
    button: "Choose a new password",
    ignore: "If that wasn’t you, ignore this email and your password stays the same.",
  },
};
export type AccountEmail = keyof typeof messages;

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Email apps ignore stylesheets and custom properties, so the layout is tables and inline styles.
// The colors match the site theme in app/style.css.
export async function accountEmail(kind: AccountEmail, url: string) {
  const { subject, heading, body, button, ignore } = messages[kind];
  const expiry = "This link works for one hour.";
  const link = escape(url);
  const font = "font-family:Helvetica,Arial,sans-serif";
  const small = font + ";font-size:13px;line-height:20px;color:#4c5058";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#ececee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ececee">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fafafb;border-radius:8px;overflow:hidden">
<tr><td style="background:#25272d;border-top:4px solid #ffda4d;padding:16px 24px">
<img src="cid:logo@beastyard" width="44" height="44" alt="" style="vertical-align:middle;margin-right:8px">
<span style="font-family:'Lilita One','Arial Black',Arial,sans-serif;font-size:26px;vertical-align:middle;color:#f5f6f8">BEAST<span style="color:#ffda4d">YARD</span></span>
</td></tr>
<tr><td style="padding:28px 24px">
<h1 style="margin:0 0 12px;${font};font-size:22px;color:#1b1c20">${heading}</h1>
<p style="margin:0 0 22px;${font};font-size:16px;line-height:24px;color:#1b1c20">${body}</p>
<a href="${link}" style="display:inline-block;background:#ffda4d;color:#1b1c20;${font};font-size:16px;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:5px">${button}</a>
<p style="margin:22px 0 0;${small}">${expiry} ${ignore}</p>
<p style="margin:16px 0 0;${small};word-break:break-all">Button not working? Paste this into your browser:<br><a href="${link}" style="color:#164d81">${link}</a></p>
</td></tr>
</table>
<p style="margin:16px 0 0;${small}">BEASTYARD is an independent Gang Beasts modding community.</p>
</td></tr>
</table>
</body>
</html>`;
  return {
    subject,
    html,
    text: [heading, body, url, expiry + " " + ignore].join("\n\n"),
    // Sent with the message: a linked image would be blocked or unreachable.
    attachments: [
      {
        filename: "beastyard.png",
        content: await readFile(join(process.cwd(), "public", "logo-email.png")),
        cid: "logo@beastyard",
        contentDisposition: "inline" as const,
      },
    ],
  };
}
