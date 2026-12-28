// Тема и бренд витрины. Сама витрина всегда в бренде по умолчанию: выбранный бренд
// красит только образцы — <BrandScope>, иначе не сравнить бренды и не прочитать витрину в чужом шрифте.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DSProvider } from "@ds/ui";
import { illustrationsOf, resolved, snapshot } from "./data";

function store(key: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch { /* без хранилища — без запоминания */ }
  return null;
}

// Бренд может жить в одной теме — тогда образец всегда в ней
export const themeFor = (brand: string, theme: "light" | "dark") => { const t = resolved.brands[brand]?.themes ?? ["light", "dark"]; return t.includes(theme) ? theme : t[0]; };

type Scope = { theme: string; setTheme: (t: string) => void; brand: string; setBrand: (b: string) => void; resolvedTheme: "light" | "dark"; sampleTheme: "light" | "dark" };
const Ctx = createContext<Scope | null>(null);

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(() => store("docs.theme") ?? "dark");
  const [brand, setBrand] = useState(() => {
    const saved = store("docs.brand");
    return snapshot.brands.some((b) => b.id === saved) ? saved! : resolved.defaultBrand;
  });
  const [sys, setSys] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSys(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    if (theme === "system") el.removeAttribute("data-theme"); else el.dataset.theme = theme;
    store("docs.theme", theme);
  }, [theme]);
  useEffect(() => { document.documentElement.dataset.brand = resolved.defaultBrand; store("docs.brand", brand); }, [brand]);
  const resolvedTheme = theme === "system" ? (sys ? "dark" : "light") : (theme as "light" | "dark");
  return (
    <Ctx.Provider value={{ theme, setTheme, brand, setBrand, resolvedTheme, sampleTheme: themeFor(brand, resolvedTheme) }}>
      <BrandWords brand={brand}>{children}</BrandWords>
    </Ctx.Provider>
  );
}
const stringsOf = (brand: string) => snapshot.brands.find((b) => b.id === brand)?.strings.reduce<Record<string, string>>((a, s) => ({ ...a, [s.key]: s.value }), {}) ?? {};
function BrandWords({ brand, children }: { brand: string; children: ReactNode }) {
  return <DSProvider strings={stringsOf(brand)} illustrations={illustrationsOf(brand)}>{children}</DSProvider>;
}

// Кусок страницы, который живёт в бренде: его цвета, шрифт, размеры, слова и картинки
export function BrandScope({ brand, theme, className = "", children }: { brand?: string; theme?: "light" | "dark"; className?: string; children: ReactNode }) {
  const s = useScope();
  const id = brand ?? s.brand;
  return <div className={`ds-root ${className}`} data-brand={id} data-theme={themeFor(id, theme ?? s.resolvedTheme)}><BrandWords brand={id}>{children}</BrandWords></div>;
}
export function useScope(): Scope {
  const v = useContext(Ctx);
  if (!v) throw new Error("ScopeProvider missing");
  return v;
}
