"use client";
import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { act, errorText } from "./forms";

export type CollectionEntry = { id: string; title: string; creator: string };
type CollectionData = { id: string; title: string; description: string; public: boolean };
export function CollectionEditor({
  initial,
  selected = [],
}: {
  initial?: CollectionData;
  selected?: CollectionEntry[];
}) {
  const router = useRouter();
  const [items, setItems] = useState(selected);
  const [matches, setMatches] = useState<CollectionEntry[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  function move(index: number, delta: number) {
    setItems((current) => {
      const next = [...current],
        target = index + delta;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  async function find() {
    setSearching(true);
    setSearchStatus("");
    try {
      const response = await fetch("/api/collection-search?q=" + encodeURIComponent(query));
      if (!response.ok) throw new Error("Could not search packages.");
      const list = (await response.json()) as CollectionEntry[];
      setMatches(list);
      if (!list.length) setSearchStatus("No packages match.");
    } catch (error) {
      setSearchStatus(errorText(error));
    } finally {
      setSearching(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatus("");
    try {
      const form = new FormData(event.currentTarget);
      const result = await act("collection", {
        id: initial?.id,
        title: form.get("title"),
        description: form.get("description"),
        public: form.has("public"),
        items: items.map((item) => item.id),
      });
      if (result.href) router.push(result.href);
      router.refresh();
    } catch (error) {
      setStatus(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="action-form" onSubmit={save}>
      <label>
        Collection title
        <input name="title" minLength={2} maxLength={100} required defaultValue={initial?.title} />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={2000}
          rows={3}
          defaultValue={initial?.description}
        />
      </label>
      <label className="check">
        <input type="checkbox" name="public" defaultChecked={initial?.public} />
        Anyone with the link can view this collection
      </label>
      <fieldset>
        <legend>Packages in order</legend>
        {items.length ? (
          <ol className="collection-order">
            {items.map((item, index) => (
              <li key={item.id}>
                <strong>{item.title}</strong>
                <div className="row wrap">
                  <button
                    type="button"
                    className="button quiet"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    aria-label={"Move " + item.title + " up"}
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    className="button quiet"
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                    aria-label={"Move " + item.title + " down"}
                  >
                    Move down
                  </button>
                  <button
                    type="button"
                    className="button quiet"
                    onClick={() => setItems((current) => current.filter((p) => p.id !== item.id))}
                    aria-label={"Remove " + item.title}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">Add packages using the search below.</p>
        )}
        <div className="row wrap">
          <label>
            Find a package
            <input
              type="search"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!searching) void find();
                }
              }}
            />
          </label>
          <button type="button" className="button quiet" disabled={searching} onClick={find}>
            {searching ? "Searching…" : "Find packages"}
          </button>
        </div>
        {searchStatus && (
          <p role="status" className="small">
            {searchStatus}
          </p>
        )}
        <ul className="plain-list">
          {matches.map((item) => (
            <li key={item.id}>
              {item.title} · {item.creator}
              <button
                type="button"
                className="button quiet"
                disabled={items.length >= 100 || items.some((p) => p.id === item.id)}
                onClick={() => setItems((current) => [...current, item])}
                aria-label={"Add " + item.title}
              >
                Add
              </button>
            </li>
          ))}
        </ul>
      </fieldset>
      <button className="button primary" disabled={busy}>
        {busy ? "Saving…" : "Save collection"}
      </button>
      {status && (
        <p className="form-error" role="alert">
          {status}
        </p>
      )}
    </form>
  );
}
