"use client";

import { useEffect, useId, useRef, useState } from "react";
import { galleryArtwork, type ListingImage } from "@/lib/listing-fields";
import type { Category, ReleaseData } from "@/lib/model";
import { AppDialog, Dropdown } from "./overlays";
import { DownloadStat, RatingStat, Status } from "./release-display";
import {
  DeclaredDependencies,
  ReleaseCategory,
  ReleaseChangelog,
  ReleaseCompatibility,
  ReleaseCompatibilitySummary,
  ReleaseHeading,
  ReleaseInstallation,
  ReleaseOverview,
  ReleaseScreenshots,
  ReleaseView,
} from "./release-view";

export type ListingPreviewData = {
  data: ReleaseData;
  category: Category;
  version: string | null;
  author: string;
  images: ListingImage[];
  iconSrc?: string | null;
  trust?: string;
  updated?: string;
  stats?: { downloads: number; rating: number | null; reviews: number };
  otherDownloads?: string[];
  downloadLabel?: string;
};
const tabs = {
  overview: "Overview",
  installation: "Installation",
  dependencies: "Dependencies",
  changelog: "Changelog",
  screenshots: "Screenshots",
} as const;
type Tab = keyof typeof tabs;

export function ListingPreviewButton({ listing }: { listing: ListingPreviewData }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="button quiet" onClick={() => setOpen(true)}>
        Preview listing
      </button>
      <ListingPreview listing={open ? listing : null} onClose={() => setOpen(false)} />
    </>
  );
}

export function ListingPreview({
  listing,
  onClose,
}: {
  listing: ListingPreviewData | null;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const id = useId();
  useEffect(() => {
    if (!listing || !dialog.current) return;
    setTab("overview");
    if (!dialog.current.open) dialog.current.showModal();
    if (content.current) content.current.scrollTop = 0;
  }, [listing]);
  const artwork = listing ? galleryArtwork(listing.images, listing.data) : undefined;
  return (
    <AppDialog
      ref={dialog}
      className="listing-preview-dialog"
      aria-label="Public listing preview"
      onClose={onClose}
    >
      <div className="listing-preview-toolbar">
        <strong>Public listing preview</strong>
        <button
          className="button quiet"
          type="button"
          autoFocus
          onClick={() => dialog.current?.close()}
        >
          Close preview
        </button>
      </div>
      <div className="listing-preview-content" ref={content}>
        {listing && (
          <div className="frame">
            <ReleaseView background={artwork?.background} appearance={listing.data.appearance}>
              <ReleaseCategory category={listing.category} />
              <ReleaseHeading
                data={listing.data}
                version={listing.version}
                author={listing.author}
                updated={listing.updated}
                trust={listing.trust}
                iconSrc={listing.iconSrc}
                fallback={artwork?.cover}
              >
                <button className="button primary" type="button" disabled>
                  <span className="action-glyph glyph-download" aria-hidden="true" />
                  {listing.category === "modpack"
                    ? "Export modpack"
                    : (listing.downloadLabel ?? "Download mod files")}
                </button>
                {Boolean(listing.otherDownloads?.length) && (
                  <Dropdown className="other-downloads" label="Other downloads">
                    <ul>
                      {listing.otherDownloads?.map((label) => (
                        <li key={label}>{label}</li>
                      ))}
                    </ul>
                  </Dropdown>
                )}
              </ReleaseHeading>
              <div className="row wrap detail-meta">
                <Status value={listing.trust ?? "unverified"} />
                <DownloadStat count={listing.stats?.downloads ?? 0} />
                {listing.stats?.rating != null && listing.stats.reviews > 0 ? (
                  <RatingStat rating={listing.stats.rating} reviewCount={listing.stats.reviews} />
                ) : (
                  <span>No ratings</span>
                )}
              </div>
              <ReleaseCompatibilitySummary data={listing.data} href={"#" + id} />
              <nav className="subnav preview-navigation" aria-label="Preview sections">
                {Object.entries(tabs).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-current={key === tab ? "page" : undefined}
                    onClick={() => setTab(key as Tab)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <div className="split">
                <section className="detail-main">
                  {tab === "overview" && (
                    <ReleaseOverview
                      data={listing.data}
                      category={listing.category}
                      cover={artwork?.cover}
                      showScreenshots={() => setTab("screenshots")}
                    />
                  )}
                  {tab === "installation" && <ReleaseInstallation data={listing.data} />}
                  {tab === "dependencies" && <DeclaredDependencies data={listing.data} />}
                  {tab === "changelog" && (
                    <ReleaseChangelog data={listing.data} version={listing.version} />
                  )}
                  {tab === "screenshots" && (
                    <ReleaseScreenshots data={listing.data} images={listing.images} preview />
                  )}
                </section>
                <aside className="stack">
                  <ReleaseCompatibility
                    data={listing.data}
                    id={id}
                    installation={
                      <button
                        className="button quiet"
                        type="button"
                        onClick={() => setTab("installation")}
                      >
                        Read installation instructions
                      </button>
                    }
                  />
                </aside>
              </div>
            </ReleaseView>
          </div>
        )}
      </div>
    </AppDialog>
  );
}
