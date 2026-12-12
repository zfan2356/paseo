# LaTeX rendering in Markdown

- Status: upstream renderer adopted, rich clipboard MathML retained
- Commits: `9f92a3fd1`, `bab467cbc`
- Ledger entry: "LaTeX rendering in Markdown"

## Original requirement

Assistant replies frequently contain math (`$...$`, `$$...$$`, `\(...\)`,
`\[...\]`). Upstream rendered these as raw source text, which makes
model-heavy technical conversations hard to read. The requirement: render
LaTeX formulas properly in chat on desktop and browser, without breaking
ordinary text ("$5 and $10" must not become a formula) and with correct
colors under the dark / Pure Black themes.

## Design

- Upstream's enriched Markdown renderer adapts dollar and bracket math across
  web, desktop, iOS and Android. Web and desktop render through KaTeX and inherit
  the current foreground color. Native uses RaTeX with source fallback where
  rendering is unavailable. See [Markdown renderer](../docs/markdown-renderer.md).
- The rich clipboard parser keeps `markdown-it-texmath` to produce
  self-contained MathML in `text/html`. The plain clipboard flavor keeps
  the LaTeX delimiters. When a selection includes a complete formula, both
  paths use its original TeX so Markdown escaping cannot change subscripts,
  inequalities or fractions.
- The upstream math tests exercise delimiter handling and preserve currency,
  code and links. `markdown-math-theme.spec.ts` checks the rendered KaTeX
  foreground in Pure Black. `math-parser.test.ts` checks rich clipboard MathML.
