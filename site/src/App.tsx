import { useEffect, useState } from "preact/hooks";
import { Analyze } from "./views/Analyze.tsx";
import { Author } from "./views/Author.tsx";
import { Gallery } from "./views/Gallery.tsx";
import { How } from "./views/How.tsx";

export const REPO = "https://github.com/MishkaSimakov/cinnamon-patterns";

function useHash(): string {
  const [h, setH] = useState(location.hash);
  useEffect(() => {
    const on = () => {
      setH(location.hash);
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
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
  const path = hash.replace(/^#\/?/, "");
  const [view, arg] = path.split("/");
  let body;
  let current = "gallery";
  if (view === "author" && arg) body = <Author slug={decodeURIComponent(arg)} />;
  else if (view === "analyze") { body = <Analyze />; current = "analyze"; }
  else if (view === "how") { body = <How />; current = "how"; }
  else if (view === "mid") body = <Gallery era="mid" />;
  else body = <Gallery />;
  useEffect(() => {
    document.title = current === "analyze" ? "Analyse your books · Cinnamon expressions" : current === "how" ? "How it works · Cinnamon expressions" : "Cinnamon expressions: the habits an author repeats in every book";
  }, [current]);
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
