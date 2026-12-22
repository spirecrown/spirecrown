/** The path a built page is served at: `/` for `index.html`, `/play` for `play.html`. */
export function pagePath(file: string): string {
  const name = file.replace(/\.html$/, "");
  return name === "index" ? "/" : `/${name}`;
}
