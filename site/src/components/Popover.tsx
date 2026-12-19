import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";

// GAP and LEFT match .tip's top and left in styles.css
const OPEN_DELAY = 1000, CLOSE_DELAY = 200, GAP = 12, LEFT = -6, MARGIN = 8;

/**
 * A button that opens a dark popover over the content: on hover after a second, at once on tap,
 * click or keyboard focus. It stays open while the pointer is on the button or the popover (an
 * invisible bridge covers the gap) and closes 200 ms after leaving both, on blur, Escape or a tap
 * outside. Placed below the button if it fits, else above, else on the roomier side shifted into
 * the viewport; never scrolls. The arrow points at the button's first element (the ×N badge).
 */
export function Popover({ trigger, children, class: cls, wrapClass, label, popClass }: {
  trigger: ComponentChildren;
  children: ComponentChildren;
  /** class of the button */
  class: string;
  wrapClass?: string;
  popClass?: string;
  label?: string;
}) {
  const [open, setOpenState] = useState(false);
  const [pos, setPos] = useState<{ dx: number; dy: number; above: boolean; arrow: number | null } | null>(null);
  const openRef = useRef(false);
  const wrap = useRef<HTMLSpanElement>(null), btn = useRef<HTMLButtonElement>(null), tip = useRef<HTMLDivElement>(null);
  const tOpen = useRef<number>(0), tClose = useRef<number>(0), fromPointer = useRef(false);
  const id = useId();
  const setOpen = (v: boolean) => { openRef.current = v; setOpenState(v); if (!v) setPos(null); };
  const clear = () => { clearTimeout(tOpen.current); clearTimeout(tClose.current); };
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clear();
    tClose.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { clear(); if (openRef.current) setOpen(false); } };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); clear(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) { clear(); setOpen(false); } };
    const resize = () => setOpen(false);
    document.addEventListener("pointerdown", down);
    window.addEventListener("resize", resize);
    return () => { document.removeEventListener("pointerdown", down); window.removeEventListener("resize", resize); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || pos || !tip.current || !btn.current || !wrap.current) return;
    // Measured while parked at the viewport's left edge (fixed, hidden): where it would hang, it
    // could stick out to the right, and a phone browser would zoom out and change the viewport.
    const t = tip.current.getBoundingClientRect(), w = wrap.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const left = w.left + LEFT;
    const dx = Math.max(MARGIN, Math.min(left, vw - MARGIN - t.width)) - left;
    // it hangs GAP px off the wrapper (the button may overhang the wrapper by a negative margin)
    const below = vh - MARGIN - (w.bottom + GAP), over = w.top - GAP - MARGIN;
    const above = t.height > below && (t.height <= over || over > below);
    // neither side fits: keep the roomier side, but slide the popover into the viewport
    const room = above ? over : below;
    const dy = t.height <= room ? 0 : above ? t.height - room : room - t.height;
    const anchor = (btn.current.firstElementChild ?? btn.current).getBoundingClientRect();
    const arrow = dy ? null : Math.min(Math.max(anchor.left + anchor.width / 2 - (left + dx), 16), t.width - 16);
    setPos({ dx, dy, above, arrow });
  }, [open, pos]);
  return (
    <span class={wrapClass ? `popwrap ${wrapClass}` : "popwrap"} ref={wrap}>
      <button
        type="button" class={cls} ref={btn} aria-label={label} aria-expanded={open} aria-controls={id} aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          clearTimeout(tClose.current);
          if (!openRef.current) { clearTimeout(tOpen.current); tOpen.current = window.setTimeout(() => setOpen(true), OPEN_DELAY); }
        }}
        onPointerLeave={leave}
        onPointerDown={() => { fromPointer.current = true; }}
        onFocus={() => { if (fromPointer.current) { fromPointer.current = false; return; } clear(); setOpen(true); }}
        onBlur={() => { fromPointer.current = false; if (!wrap.current?.matches(":hover")) setOpen(false); }}
        onClick={() => { clear(); fromPointer.current = false; setOpen(!openRef.current); }}
      >
        {trigger}
      </button>
      {open && (
        <div
          class={["tip", popClass, pos?.above && "above", pos && pos.arrow === null && "noarrow"].filter(Boolean).join(" ")}
          id={id} role="tooltip" ref={tip}
          style={pos
            ? { transform: `translate(${pos.dx}px, ${pos.dy}px)`, "--arrow": `${pos.arrow ?? 24}px` }
            : { position: "fixed", left: `${MARGIN}px`, top: "0px", visibility: "hidden" }}
          onPointerEnter={() => clearTimeout(tClose.current)}
          onPointerLeave={leave}
        >
          {children}
        </div>
      )}
    </span>
  );
}

/** Give a truncated name its full text as a native title on hover, and only when it is truncated. */
export function titleIfTruncated(e: PointerEvent, full: string) {
  const el = e.currentTarget as HTMLElement;
  if (el.scrollWidth > el.clientWidth + 0.5) el.title = full;
  else el.removeAttribute("title");
}
