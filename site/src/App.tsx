import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { leaving, scrollAfter, trackScroll } from "./lib/history.ts";
import { parseRoute } from "./lib/routes.ts";
import { Analyze } from "./views/Analyze.tsx";
import { Author } from "./views/Author.tsx";
import { Gallery } from "./views/Gallery.tsx";
import { How } from "./views/How.tsx";

export const REPO = "https://github.com/MishkaSimakov/cinnamon-patterns";

/** The location hash; a new page starts at the top, except a list page returned to from one of its pattern pages. */
function useHash(): string {
  const [h, setH] = useState(location.hash);
  const scrollTo = useRef<number | null>(null);
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const untrack = trackScroll();
    const on = (e: HashChangeEvent) => {
      const from = new URL(e.oldURL).hash;
      leaving(from);
      scrollTo.current = scrollAfter(from, location.hash);
      setH(location.hash);
    };
    addEventListener("hashchange", on);
    return () => { removeEventListener("hashchange", on); untrack(); };
  }, []);
  useLayoutEffect(() => {
    if (scrollTo.current === null) return;
    window.scrollTo(0, scrollTo.current);
    scrollTo.current = null;
  }, [h]);
  return h;
}

function ThemeToggle() {
  const [theme, setTheme] = useState<string | undefined>(document.documentElement.dataset.theme);
  const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const flip = () => {
    const t = dark ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("theme", t); } catch { /* private mode */ }
    setTheme(t);
  };
  return (
    <button class="theme" onClick={flip} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} title={dark ? "Light theme" : "Dark theme"}>
      {dark ? "☀" : "☾"}
    </button>
  );
}

export function App() {
  const hash = useHash();
  const route = parseRoute(hash);
  let body;
  let current = "gallery";
  // a pattern page renders inside its list's view, so the list stays mounted (hidden) behind it
  if (route.view === "author") body = <Author slug={route.slug} />;
  else if (route.view === "pattern" && route.source === "gallery") body = <Author slug={route.slug} pattern={{ list: route.list, key: route.key }} />;
  else if (route.view === "pattern") { body = <Analyze pattern={{ list: route.list, key: route.key }} />; current = "analyze"; }
  else if (route.view === "analyze") { body = <Analyze />; current = "analyze"; }
  else if (route.view === "how") { body = <How />; current = "how"; }
  else body = <Gallery era={route.era} />;
  // author and pattern pages set their own titles
  const ownTitle = route.view === "author" || route.view === "pattern";
  useEffect(() => {
    if (ownTitle) return;
    document.title = current === "analyze" ? "Analyse your books · Cinnamon expressions" : current === "how" ? "How it works · Cinnamon expressions" : "Cinnamon expressions: the habits an author repeats in every book";
  }, [current, ownTitle]);
  return (
    <>
      <header class="top">
        <a class="brand" href="#/">Cinnamon <span>expressions</span></a>
        <nav>
          <a href="#/" aria-current={current === "gallery" ? "page" : undefined}>Gallery</a>
          <a href="#/analyze" aria-current={current === "analyze" ? "page" : undefined}>Your books</a>
          <a href="#/how" aria-current={current === "how" ? "page" : undefined}>How it works</a>
          <a href={REPO} class="ext">GitHub</a>
        </nav>
        <ThemeToggle />
      </header>
      <main>{body}</main>
      <footer class="foot">
        <p>
          Open source on <a href={REPO}>GitHub</a> (MIT). Books from Project Gutenberg. Word classes from <a href="https://wordnet.princeton.edu/">WordNet 3.0</a> (© 2006 Princeton University). No cookies, no analytics: your texts are analysed in your browser and never uploaded.
        </p>
      </footer>
    </>
  );
}
