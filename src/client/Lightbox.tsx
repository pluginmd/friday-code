import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ActionNote } from "./ui.js";
import "./pictures.css";

/**
 * `alt`: what it is called; `file`: where it is, when that isn't its name (a step's screenshot, called by the step); `path`: where it
 * is on the agent's computer, for Copy path and Show in Finder (taken from `file` or `alt` when one of them is a whole path).
 */
export type LightboxPicture = { src: string; alt: string; file?: string; path?: string };

/** "Image copied", or what went wrong, said beside what was pressed for a moment (ui.tsx ActionNote), then gone. */
export function useNote(): [(text: string) => void, ReactNode] {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = (t: string) => {
    clearTimeout(timer.current);
    setText(t);
    timer.current = window.setTimeout(() => setText(null), Math.min(5000, 1400 + t.length * 30));
  };
  return [say, <ActionNote key="note" text={text} />];
}

// The viewer itself (zoom, pan, its bar) loads the first time a picture is opened, never with the app (client-bundle.test.ts).
const View = lazy(() => import("./LightboxView.js"));

/** A picture, large, in front of everything (LightboxView). */
export function Lightbox(props: { src?: string; alt?: string; path?: string; onClose: () => void; items?: readonly LightboxPicture[]; start?: number }) {
  return (
    <Suspense fallback={null}>
      <View {...props} />
    </Suspense>
  );
}
