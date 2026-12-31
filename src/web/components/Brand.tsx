import { useEffect } from "react";
import type { Branding } from "../../shared/api";

/** Applique les couleurs de l'établissement à toute la page, y compris aux panneaux et à la barre du navigateur. */
export function useBranding(branding: Branding | undefined) {
  const brand = branding?.brandColor;
  const accent = branding?.accentColor;
  useEffect(() => {
    if (!brand) return;
    const { style } = document.documentElement;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const previous = meta?.content;
    style.setProperty("--brand", brand);
    if (accent) style.setProperty("--accent", accent);
    if (meta) meta.content = brand;
    return () => {
      style.removeProperty("--brand");
      style.removeProperty("--accent");
      if (meta && previous) meta.content = previous;
    };
  }, [brand, accent]);
}

/** Décoratif : le nom de l'établissement est toujours écrit à côté. */
export const Logo = ({ branding }: { branding: Branding }) =>
  branding.logoPath ? <img className="logo" src={branding.logoPath} alt="" width={60} height={48} /> : null;
