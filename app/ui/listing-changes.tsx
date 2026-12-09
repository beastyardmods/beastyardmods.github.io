import {
  changedListingFields,
  listingLabels,
  screenshotLabel,
  type ListingDetails,
} from "@/lib/listing-fields";
import { coverStyles, dependencyText } from "@/lib/model";
import { appearanceLabels, appearanceThemes, type AppearanceField } from "@/lib/release-appearance";

export function ListingChanges({
  before,
  proposed,
}: {
  before: ListingDetails;
  proposed: ListingDetails;
}) {
  return (
    <div className="stack listing-changes">
      {changedListingFields(before, proposed).map((field) => (
        <section key={field}>
          <h3>{listingLabels[field]}</h3>
          <div className="two-fields">
            <div>
              <strong>Before edit</strong>
              <ListingValue field={field} data={before} />
            </div>
            <div>
              <strong>Proposed</strong>
              <ListingValue field={field} data={proposed} />
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

function ListingValue({ field, data }: { field: keyof ListingDetails; data: ListingDetails }) {
  if (field === "gallery")
    return data.gallery?.length ? (
      <ol className="listing-gallery">
        {data.gallery.map((image) => (
          <li className="listing-media-row" key={image.id}>
            <a href={"/api/media/" + image.id} target="_blank" rel="noreferrer">
              <img
                src={"/api/media/" + image.id}
                alt={image.caption ? "Open image: " + image.caption : "Open gallery image"}
                loading="lazy"
              />
            </a>
            <span>{image.caption || "No description"}</span>
          </li>
        ))}
      </ol>
    ) : (
      <p>No gallery images.</p>
    );
  if (field === "icon")
    return data.icon && data.icon !== "current" ? (
      <p>
        <img className="studio-icon" src={"/api/media/" + data.icon} alt="Replacement icon" />
      </p>
    ) : (
      <p>{data.icon ? "Published icon" : "No icon"}</p>
    );
  if (field === "coverStyle") return <p>{coverStyles[data.coverStyle ?? "inline"]}</p>;
  if (field === "appearance")
    return (
      <ul className="appearance-snapshot">
        {(Object.keys(appearanceLabels) as AppearanceField[]).map((key) => {
          const colors = [
            ["Shared", data.appearance?.[key]],
            ...appearanceThemes.map((theme) => [
              theme === "dark" ? "Dark" : "Light",
              data.appearance?.[theme]?.[key],
            ]),
          ] as const;
          return (
            <li key={key}>
              <strong>{appearanceLabels[key]}</strong>
              <div className="appearance-snapshot-colors">
                {colors.map(
                  ([label, color]) =>
                    (color || label === "Shared") && (
                      <span key={label}>
                        {label}{" "}
                        {color ? (
                          <>
                            <span
                              className="appearance-swatch"
                              style={{ backgroundColor: color }}
                              aria-hidden="true"
                            />{" "}
                            <code>{color}</code>
                          </>
                        ) : (
                          "default"
                        )}
                      </span>
                    ),
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  if (field === "coverImageId" || field === "backgroundImageId") {
    const index = data.gallery?.findIndex((image) => image.id === data[field]) ?? -1;
    return (
      <p>
        {data.gallery && index >= 0
          ? screenshotLabel(data.gallery[index].caption, index)
          : field === "coverImageId"
            ? "First image"
            : "Use cover image"}
      </p>
    );
  }
  const value = field === "dependencies" ? dependencyText(data.dependencies) : data[field];
  return <pre tabIndex={0}>{(Array.isArray(value) ? value.join(", ") : value) || "Empty"}</pre>;
}
