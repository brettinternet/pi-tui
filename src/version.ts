declare const __PITUI_VERSION__: string | undefined;

export const VERSION: string =
  typeof __PITUI_VERSION__ === "string" && __PITUI_VERSION__.length > 0
    ? __PITUI_VERSION__
    : "0.3.0";
