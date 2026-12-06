declare const __PI_TUI_VERSION__: string | undefined;

export const VERSION: string =
  typeof __PI_TUI_VERSION__ === "string" && __PI_TUI_VERSION__.length > 0
    ? __PI_TUI_VERSION__
    : "0.1.0";
