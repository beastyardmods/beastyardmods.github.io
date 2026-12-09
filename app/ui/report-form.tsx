"use client";

import { useId, useRef } from "react";
import { reportCategories } from "@/lib/model";
import { ActionForm } from "./forms";
import { AppDialog } from "./overlays";

export function ReportForm({ id, kind }: { id: string; kind: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <div className="report-flag">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={"Report " + kind}
        title={"Report " + kind}
        onClick={() => dialog.current?.showModal()}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3.5 14.5v-12h9l-2.5 3.25 2.5 3.25h-9" />
        </svg>
      </button>
      <AppDialog ref={dialog} className="lightbox submission-dialog" aria-labelledby={titleId}>
        <div className="row apart">
          <h2 id={titleId}>Report {kind}</h2>
          <button type="button" className="button quiet" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <ActionForm
          action="report"
          fields={{ id, kind }}
          label="Send report"
          success="Report sent to moderators."
          reset
        >
          <label>
            Reason
            <select name="category">
              {reportCategories.map((category) => (
                <option key={category}>{category}</option>
              ))}
            </select>
          </label>
          <label>
            What happened?
            <textarea name="evidence" required minLength={5} maxLength={8000} rows={4} />
          </label>
        </ActionForm>
      </AppDialog>
    </div>
  );
}
