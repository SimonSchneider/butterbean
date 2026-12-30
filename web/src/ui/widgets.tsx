import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { loginUrl } from "../api.ts";
import { useApp, useStore, type Toast } from "./context.tsx";
import { useDragToClose } from "./dismiss.ts";
import { goBack, Link, navigate } from "./router.tsx";
import { useWide } from "./wide.ts";

export function Screen(props: {
  title: string;
  back?: string;
  /** Back leads to where the user came from instead, if that's in the app. For screens that many others link to. */
  returns?: boolean;
  action?: ComponentChildren;
  children: ComponentChildren;
  footer?: ComponentChildren;
  /** In place of the title, which is then only read aloud. */
  heading?: ComponentChildren;
  /** A photo that fills the top of the screen. The screen's own h1 goes below it or on it. */
  hero?: ComponentChildren;
  /** With room for it, the screen takes the whole width instead of a column. */
  full?: boolean;
  /** Below the title, for screens that take the whole width. */
  subtitle?: string;
  /** In the middle of the header, for screens that take the whole width. */
  middle?: ComponentChildren;
  /** Without a header: the screen has its own title and way back. */
  bare?: boolean;
}) {
  const full = useWide() && props.full;
  useEffect(() => {
    document.title = `${props.title} · Butterbean`;
  }, [props.title]);
  const back = props.back && (
    <Link href={props.back} class="icon-button back" aria-label="Back" onFollow={props.returns ? (href) => goBack(href) : navigate}>
      <Icon name="back" />
    </Link>
  );
  if (props.bare) {
    return (
      <>
        <main class={full ? "full" : undefined}>
          <SyncBanner />
          {props.children}
        </main>
        {props.footer}
      </>
    );
  }
  if (props.hero) {
    return (
      <>
        <header class="top floating">
          {back}
          {props.action}
        </header>
        {props.hero}
        <main class="over-hero">
          <SyncBanner />
          {props.children}
        </main>
        {props.footer}
      </>
    );
  }
  return (
    <>
      <header class={full ? "top full" : "top"}>
        {back}
        <h1 class={props.heading && !full ? "unseen" : undefined}>
          {props.title}
          {full && props.subtitle && <small>{props.subtitle}</small>}
        </h1>
        {props.heading}
        {full && props.middle}
        {props.action}
      </header>
      <SyncBanner />
      <main class={full ? "full" : undefined}>{props.children}</main>
      {props.footer}
    </>
  );
}

function SyncBanner() {
  const { status } = useApp();
  const store = useStore();
  const waiting = store.unsyncedCount;
  if (store.saveFailed) {
    return (
      <p class="banner" role="alert">
        <span>Unsaved changes. Keep this tab open until they’re saved.</span>
        <button type="button" onClick={() => void store.retrySave()}>Retry</button>
      </p>
    );
  }
  if (status === "signedOut") {
    return (
      <p class="banner" role="status">
        <span>You’re signed out. Changes stay on this device until you sign in.</span>
        <a href={loginUrl()}>Sign in</a>
      </p>
    );
  }
  if (status === "offline") {
    return (
      <p class="banner" role="status">
        {waiting === 0 ? "Offline. You can keep going." : `Offline. ${count(waiting, "change")} will sync when you’re back.`}
      </p>
    );
  }
  return null;
}

/** A dialog that slides up from the bottom. Render it only while open. */
export function Sheet(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLDivElement>(null);
  useDragToClose(ref, props.onClose);
  useEffect(() => {
    // Opening focuses the first control, which should be one of the contents rather than the close button.
    head.current!.inert = true;
    ref.current!.showModal();
    head.current!.inert = false;
  }, []);
  return (
    <dialog
      ref={ref}
      class="sheet"
      aria-label={props.title}
      onClose={props.onClose}
      onClick={(e) => e.target === ref.current && props.onClose()}
    >
      <div class="sheet-body">
        <div ref={head} class="sheet-head">
          <h2>{props.title}</h2>
          <button type="button" class="icon-button quiet" aria-label="Close" onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}

export function Confirm(props: { title: string; text: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <p>{props.text}</p>
      <div class="buttons">
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
        <button type="button" class="danger" onClick={props.onConfirm}>
          {props.action}
        </button>
      </div>
    </Sheet>
  );
}

/** A link to pass on. */
export function CopyLink(props: { label: string; text: string; url: string; what?: string }) {
  const { toast } = useApp();
  const what = props.what ?? "link";
  return (
    <label class="field">
      <span>{props.text}</span>
      <input readOnly value={props.url} aria-label={props.label} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(props.url).then(
            () => toast({ text: `${what[0]!.toUpperCase()}${what.slice(1)} copied` }),
            () => toast({ text: `Couldn’t copy. Select the ${what} instead.` }),
          )
        }
      >
        Copy {what}
      </button>
    </label>
  );
}

/** A name field that saves when you leave it. */
export function NameField(props: { label: string; value: string; maxLength: number; disabled: boolean; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState<string | undefined>();
  const save = () => {
    const value = draft?.trim();
    if (value && value !== props.value) props.onSave(value);
    setDraft(undefined);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label class="field">
        <span>{props.label}</span>
        <input
          value={draft ?? props.value}
          maxLength={props.maxLength}
          disabled={props.disabled}
          enterKeyHint="done"
          onInput={(e) => setDraft(e.currentTarget.value)}
          onBlur={save}
        />
      </label>
    </form>
  );
}

export function ToastView(props: { toast: Toast; onClose: () => void }) {
  return (
    <div class="toast" role="status">
      <span>{props.toast.text}</span>
      {props.toast.action && (
        <button
          type="button"
          onClick={() => {
            props.toast.action!.run();
            props.onClose();
          }}
        >
          {props.toast.action.label}
        </button>
      )}
    </div>
  );
}

/** A field at the bottom of the screen for adding things one after another. */
export interface AddOption {
  key: string;
  name: string;
  detail: string;
  add: () => void;
}

export function AddBar(props: {
  label: string;
  maxLength: number;
  onAdd: (text: string) => void;
  /** What to choose from for a text. Enter takes the first, unless people move to another. */
  options?: (text: string) => AddOption[];
}) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const options = (text.trim() && props.options?.(text)) || [];
  const marked = Math.min(at, options.length - 1);
  const change = (text: string) => {
    setText(text);
    setAt(0);
  };
  return (
    <form
      class="add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        if (options[marked]) options[marked].add();
        else props.onAdd(text.trim());
        change("");
      }}
    >
      {options.length > 0 && (
        <div class="options" id={`${id}-options`} role="listbox" aria-label="What to add">
          {options.map((o, i) => (
            <button
              key={o.key}
              id={`${id}-${i}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === marked}
              // Keeps the keyboard open.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                o.add();
                change("");
              }}
            >
              <span>{o.name}</span>
              {o.detail && <small>{o.detail}</small>}
            </button>
          ))}
        </div>
      )}
      <input
        value={text}
        maxLength={props.maxLength}
        placeholder={props.label}
        aria-label={props.label}
        enterKeyHint="done"
        autocomplete="off"
        {...(props.options && {
          role: "combobox" as const,
          "aria-autocomplete": "list" as const,
          "aria-expanded": options.length > 0,
          "aria-controls": `${id}-options`,
          "aria-activedescendant": options.length > 0 ? `${id}-${marked}` : undefined,
        })}
        onKeyDown={(e) => {
          const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (!step || options.length === 0) return;
          e.preventDefault();
          setAt((marked + step + options.length) % options.length);
        }}
        onInput={(e) => change(e.currentTarget.value)}
      />
      <button type="submit" class="primary" aria-label="Add">
        <Icon name="plus" />
      </button>
    </form>
  );
}

const icons = {
  back: "M15 5l-7 7 7 7",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  people: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.500a3.5 3.5 0 010 6.500M18 14.500c2 .8 3.5 2.8 3.5 5.5",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  recipe: "M12 6.500C10 5 7 4.500 4 5v13.500c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500V5c-3-.5-6 0-8 1.500zM12 6.500V20",
  plan: "M4 6h16v14H4zM4 10.500h16M8 3.500V7M16 3.500V7",
  star: "M12 4l2.500 5.200 5.700.700-4.200 3.900 1.100 5.600L12 16.600l-5.100 2.800L8 13.800 3.800 9.900l5.700-.7z",
  edit: "M5 19l1-4L16 5l3 3L9 18z",
  eye: "M2.500 12c2-4 5.500-6.500 9.500-6.500s7.500 2.500 9.500 6.500c-2 4-5.500 6.500-9.500 6.500S4.500 16 2.500 12zM12 15a3 3 0 100-6 3 3 0 000 6z",
  hidden: "M4 4l16 16M9.500 6c.8-.3 1.600-.5 2.500-.5 4 0 7.500 2.500 9.500 6.500-.6 1.200-1.400 2.300-2.300 3.200M6.500 7.500C4.800 8.600 3.400 10.200 2.500 12c2 4 5.500 6.500 9.500 6.500 1.700 0 3.300-.5 4.700-1.200M10 10a3 3 0 004 4",
  minus: "M5 12h14",
  home: "M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z",
  account: "M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20.500c.5-4 3.5-6 7.5-6s7 2 7.5 6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  handle: "M5 9h14M5 15h14",
  next: "M9 5l7 7-7 7",
  pot: "M4 10h16v6a4 4 0 01-4 4H8a4 4 0 01-4-4zM2 10h20M9 3.500c-1 1 1 2 0 3.500M14 3.500c-1 1 1 2 0 3.500",
  timer: "M12 21a7.500 7.500 0 100-15 7.500 7.500 0 000 15zM12 9.500v4M9.500 2.500h5",
  up: "M5 15l7-7 7 7",
  down: "M5 9l7 7 7-7",
  store: "M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-5h4v5",
  undo: "M9 5L4 10l5 5M4 10h10a5.500 5.500 0 010 11h-3",
  restart: "M19.500 12a7.500 7.500 0 11-2.200-5.300L20 9.500M20 4.500v5h-5",
  sort: "M7.500 5v14M4 15.500L7.500 19l3.500-3.500M16.500 19V5M13 8.500L16.500 5 20 8.500",
  tag: "M4 4.500h7.500L20 13l-7 7-8.500-8.500zM8.500 8.500h.01",
  settings: "M4 8h8M18 8h2M4 16h2M12 16h8M15 5.500v5M9 13.500v5",
  check: "M5 12.500l4.5 4.500L19 7.5",
};

export function Icon(props: { name: keyof typeof icons }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={icons[props.name]} />
    </svg>
  );
}

/** A rating as stars, also with a part of one for an average. */
export function Stars(props: { value: number }) {
  return <span class="stars" role="img" aria-label={`Rated ${Number(props.value.toFixed(1))} of 5`} style={{ "--rated": `${props.value * 20}%` }} />;
}

export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** Primat's terms ask for this wherever its prices show. */
export function Credit() {
  return (
    <p class="hint credit">
      Prisdata från{" "}
      <a href="https://primat.nu" target="_blank" rel="noreferrer">
        primat.nu
      </a>
    </p>
  );
}
