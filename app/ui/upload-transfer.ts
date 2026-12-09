import { uploadPartSize } from "@/lib/model";
import { act } from "./forms";

export class UploadTransferError extends Error {
  constructor(
    message: string,
    public readonly intent: string,
  ) {
    super(message);
  }
}

export async function recoverUpload(id: string) {
  const result = await act("retry-upload-transfer", { id });
  return result.href ? id : undefined;
}

function send(method: string, url: string, body: Blob | null, sent?: (bytes: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const fail = (message: string) => reject(new Error(message));
    const request = new XMLHttpRequest();
    request.open(method, url);
    request.timeout = 10 * 60 * 1000;
    if (body) request.setRequestHeader("Content-Type", "application/octet-stream");
    if (sent) request.upload.onprogress = (event) => sent(event.loaded);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) return resolve(request.responseText);
      let message = "Upload failed. Try again.";
      try {
        message = JSON.parse(request.responseText).error || message;
      } catch {}
      fail(message);
    };
    request.onerror = () => fail("The connection closed before the upload finished.");
    request.ontimeout = () => fail("The upload took too long. Try again.");
    request.send(body);
  });
}

async function sendInPieces(href: string, file: File, sent: (bytes: number) => void) {
  for (let start = 0, part = 1; start < file.size; start += uploadPartSize, part++) {
    const piece = file.slice(start, start + uploadPartSize);
    for (let attempt = 1; ; attempt++) {
      try {
        await send("PUT", href + "&part=" + part, piece, (bytes) => sent(start + bytes));
        break;
      } catch (error) {
        if (attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }
  return send("POST", href, null);
}

export async function uploadFile(
  file: File,
  details: {
    id?: string;
    kind: string;
    caption?: string;
    zipFormat?: FormDataEntryValue;
    staged?: boolean;
  },
  progress: (percent: number) => void,
) {
  const { href } = await act("upload", { ...details, size: file.size });
  if (!href) throw new Error("The upload could not be started.");
  const sent = (bytes: number) => progress(Math.min(100, Math.floor((100 * bytes) / file.size)));
  try {
    const reply =
      file.size > uploadPartSize
        ? await sendInPieces(href, file, sent)
        : await send("PUT", href, file, sent);
    let uploadId: unknown;
    try {
      uploadId = JSON.parse(reply).uploadId;
    } catch {}
    if (typeof uploadId !== "string")
      throw new Error("The server did not return an upload receipt.");
    return uploadId;
  } catch (error) {
    const intent = href.split("?")[0].split("/").at(-1)!;
    throw new UploadTransferError((error as Error).message, intent);
  }
}
