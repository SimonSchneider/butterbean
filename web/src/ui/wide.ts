import { useEffect, useState } from "preact/hooks";

// The same width as in style.css, where the layout for computers starts.
const query = matchMedia("(min-width: 60rem)");

/** Whether there's room for the layout for computers. Smaller screens get the one for phones. */
export function useWide(): boolean {
  const [wide, setWide] = useState(query.matches);
  useEffect(() => {
    const update = () => setWide(query.matches);
    update(); // it may have changed since the first render
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}
