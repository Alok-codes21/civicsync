import { useEffect, useState } from "react";

const read = (key, fallback) => {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
};
const save = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

// Theme and language are both remembered across visits, so a reload keeps what the
// visitor picked instead of snapping back to the default.
export function useTheme() {
  const [theme, setTheme] = useState(() => read("civicsync.theme", "light"));
  useEffect(() => { document.documentElement.dataset.theme = theme; save("civicsync.theme", theme); }, [theme]);
  return [theme, () => setTheme((current) => (current === "light" ? "dark" : "light"))];
}

export function useLanguage() {
  const [lang, setLang] = useState(() => read("civicsync.lang", "en"));
  useEffect(() => {
    save("civicsync.lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return [lang, () => setLang((current) => (current === "en" ? "hi" : "en")), setLang];
}
