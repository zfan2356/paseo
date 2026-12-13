import type { TerminalViewProps } from "@getpaseo/plugin/client/ui";

// ShellOS kitty/current-theme.conf, with Paseo's font and size scaling fallback.
export const terminalFont =
  "'Maple Mono NF CN', 'Maple Mono NF', 'JetBrains Mono', 'Symbols Nerd Font', Menlo, monospace";
export const palette = {
  foreground: "#bcbec4",
  background: "#1e1f22",
  cursor: "#bcbec4",
  cursorAccent: "#1e1f22",
  selectionForeground: "#dfe1e5",
  selectionBackground: "#214283",
  black: "#4b5059",
  red: "#f75464",
  green: "#6aab73",
  yellow: "#d5b778",
  blue: "#56a8f5",
  magenta: "#c77dbb",
  cyan: "#2aacb8",
  white: "#bcbec4",
  brightBlack: "#6f737a",
  brightRed: "#e37774",
  brightGreen: "#89cc8e",
  brightYellow: "#f2c55c",
  brightBlue: "#6b9bfa",
  brightMagenta: "#d4b8f9",
  brightCyan: "#60c0b5",
  brightWhite: "#dfe1e5",
} satisfies TerminalViewProps["palette"];
