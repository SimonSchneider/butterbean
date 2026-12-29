import { useState } from "preact/hooks";

/**
 * A small picture of what's on offer, from the store's own website. It's only
 * there to recognize things by, so without one, or offline, the box stays blank.
 */
export function OfferPicture({ image }: { image: string | undefined }) {
  const [failed, setFailed] = useState<string>();
  return (
    <div class={image && image !== failed ? "offer-picture" : "offer-picture none"} aria-hidden="true">
      {image && image !== failed && <img src={image} alt="" loading="lazy" decoding="async" onError={() => setFailed(image)} />}
    </div>
  );
}
