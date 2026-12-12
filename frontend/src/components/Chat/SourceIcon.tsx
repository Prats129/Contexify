import { LuFileText, LuGlobe } from "react-icons/lu";

export function SourceIcon({ domain }: { domain?: string }) {
  return (
    <span
      aria-hidden="true"
      className="relative grid size-4 shrink-0 place-items-center overflow-hidden rounded-full bg-(--bg-card) text-(--text-muted)"
    >
      {domain ? (
        <>
          <LuGlobe size={12} />
          <img
            key={domain}
            src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
            alt=""
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full rounded-full object-contain"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        </>
      ) : (
        <LuFileText size={12} />
      )}
    </span>
  );
}
