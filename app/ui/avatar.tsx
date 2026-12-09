// The letter is drawn by CSS so it never becomes part of the name beside it.
export function Avatar({ src, name }: { src: string | null; name: string }) {
  return src ? (
    <img className="avatar" src={src} alt="" width={24} height={24} />
  ) : (
    <span className="avatar" data-initial={name.charAt(0).toUpperCase()} aria-hidden="true" />
  );
}
