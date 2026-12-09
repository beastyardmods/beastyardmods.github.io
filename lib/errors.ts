import { ZodError } from "zod";
import type { ExternalRequirement } from "./pack-solver";

export class Problem extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly externalDependency?: ExternalRequirement,
  ) {
    super(message);
  }
}
export function required<T>(
  value: T | null | undefined,
  message = "This item could not be found.",
): T {
  if (value == null) throw new Problem(404, message);
  return value;
}
export function invariant(value: unknown, message: string, status = 409): asserts value {
  if (!value) throw new Problem(status, message);
}
export function responseError(error: unknown) {
  if (error instanceof Problem)
    return Response.json(
      { error: error.message, externalDependency: error.externalDependency },
      { status: error.status },
    );
  if (error instanceof ZodError) {
    return Response.json(
      {
        error: error.issues
          .map((i) => (i.path.length ? i.path.join(".") + ": " : "") + i.message)
          .slice(0, 4)
          .join(" "),
      },
      { status: 400 },
    );
  }
  if (typeof error === "object" && error && "code" in error && error.code === "23505") {
    return Response.json(
      { error: "That value is already in use or the action was already completed." },
      { status: 409 },
    );
  }
  console.error("Request failed", error instanceof Error ? error.name : typeof error);
  return Response.json(
    { error: "The server could not finish that request. Please try again." },
    { status: 500 },
  );
}
