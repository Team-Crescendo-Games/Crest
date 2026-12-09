"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

// next-themes injects an inline <script> to set the theme before paint. React 19.2 warns about
// scripts rendered on the client, so mark it inert there; the server-rendered copy still runs.
const scriptProps = typeof window === "undefined" ? undefined : ({ type: "application/json" } as const);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="data-theme" defaultTheme="dark" enableSystem scriptProps={scriptProps}>
      {children}
    </NextThemesProvider>
  );
}
