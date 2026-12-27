// A panel over the page. Escape closes it.
import React, { useEffect, useRef } from "react";

const open = []; // Escape closes only the newest one

export default function Dialog({ title, onClose, children }) {
  const panel = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    const key = (e) => { if (e.key === "Escape" && open[open.length - 1] === key) { e.stopImmediatePropagation(); close.current(); } };
    open.push(key);
    document.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current.focus();
    return () => {
      open.splice(open.indexOf(key), 1);
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);
  return (
    <div className="veil">
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
        <h2 className="section">{title}</h2>
        {children}
      </div>
    </div>
  );
}
