import { GetObjectCommand } from "@aws-sdk/client-s3";
import { delivery, storage } from "./storage";

export async function serveWebp(key: string) {
  const object = await storage().send(new GetObjectCommand({ Bucket: delivery(), Key: key }));
  return new Response(object.Body?.transformToWebStream(), {
    headers: {
      "Content-Type": key.endsWith(".png") ? "image/png" : "image/webp",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
