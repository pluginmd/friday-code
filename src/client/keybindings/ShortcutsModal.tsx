import { useRef } from "react";
import { Icon } from "../icons.js";
import { useDismiss } from "../ui.js";
import { ShortcutList } from "./ShortcutList.js";

export default function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  return (
    <div className="overlay">
      <div className="modal shortcuts" ref={ref} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div className="pop-head">
          <h2>Keyboard shortcuts</h2>
          <button className="icon-btn tiny" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <ShortcutList />
      </div>
    </div>
  );
}
