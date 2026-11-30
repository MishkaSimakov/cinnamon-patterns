// The background models (other authors' books of an era) the site can compare with. Each is a release asset
// served next to the page (see .github/workflows/pages.yml); the gallery has one section per era.
export interface Background {
  id: "classic" | "mid";
  /** selector label in the analyzer */
  label: string;
  /** gallery tab / section title */
  title: string;
  /** model file next to index.html */
  file: string;
  /** one line describing the background */
  about: string;
}

export const BACKGROUNDS: Background[] = [
  {
    id: "classic",
    label: "Classic fiction (Gutenberg, authors born before ~1900)",
    title: "Classic",
    file: "background.bin.gz",
    about: "162 Project Gutenberg books by authors born before about 1900 (18.3 million tokens)",
  },
  {
    id: "mid",
    label: "Mid-century fiction (1925–1965)",
    title: "Mid-century",
    file: "background-mid.bin.gz",
    about: "526 magazine stories and novels from 1925–1965 by other authors; about two-thirds of the texts but a third of the words are science fiction (17.7 million tokens)",
  },
];

export const backgroundOf = (id: string | null | undefined): Background => BACKGROUNDS.find((b) => b.id === id) ?? BACKGROUNDS[0];

export const modelUrl = (id: string): string => new URL(`${import.meta.env.BASE_URL}${backgroundOf(id).file}`, location.href).href;
