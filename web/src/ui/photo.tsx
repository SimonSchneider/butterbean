import { useEffect, useRef, useState } from "preact/hooks";
import { useApp } from "./context.tsx";
import { Icon } from "./widgets.tsx";

/** Shows a photo once it's on the screen and on the device. Until then, a blank box. */
export function Photo(props: { id: string; class: string; alt?: string }) {
  const { photos } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState<{ id: string; url: string }>();
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "300px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let current = true;
    const load = () => void photos.url(props.id).then((url) => current && url && setLoaded({ id: props.id, url }), () => {});
    load();
    const unsubscribe = photos.subscribe(load);
    return () => {
      current = false;
      unsubscribe();
    };
  }, [visible, props.id, photos]);
  return (
    <div ref={ref} class={props.class}>
      {loaded?.id === props.id && <img src={loaded.url} alt={props.alt ?? ""} />}
    </div>
  );
}

/** A small photo of a recipe, or a quiet picture in its place. */
export function Thumbnail(props: { recipe: { photo: string } | undefined }) {
  const photo = props.recipe?.photo;
  if (photo) return <Photo id={photo} class="thumbnail" />;
  return (
    <div class="thumbnail none">
      <Icon name="recipe" />
    </div>
  );
}

/** In place of a large photo: the name on green, with beans. The name is read aloud from below it. */
export function BeanTile(props: { title: string }) {
  return (
    <div class="tile beans" aria-hidden="true">
      {props.title}
    </div>
  );
}

/** How many photos this device still has to fetch or send. */
export function useWaitingPhotos(): number {
  const { photos } = useApp();
  const [waiting, setWaiting] = useState(photos.waiting);
  useEffect(() => {
    setWaiting(photos.waiting);
    return photos.subscribe(() => setWaiting(photos.waiting));
  }, [photos]);
  return waiting;
}
