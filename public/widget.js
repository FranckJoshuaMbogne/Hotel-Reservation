/*
 * Module de réservation à coller sur le site d'un établissement :
 *   <a href="https://ADRESSE/r/nom" data-reservation="nom">Réserver une chambre</a>
 *   <script async src="https://ADRESSE/widget.js"></script>
 * Le lien devient une carte avec les dates. Si le script est bloqué, le lien fonctionne quand même.
 * La réservation s'ouvre dans un nouvel onglet : le client paie toujours sur notre adresse.
 */
(() => {
  const base = new URL(document.currentScript.src).origin;
  const nextDay = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const css = `
    :host { display: block; max-width: 420px; }
    form { box-sizing: border-box; display: grid; gap: 12px; padding: 16px; border-radius: 14px; border-top: 6px solid var(--accent);
      background: #fff; color: #12292b; box-shadow: 0 2px 16px rgb(0 0 0 / .14); font: 16px/1.4 system-ui, sans-serif; text-align: left; }
    strong { font-size: 1.15rem; }
    div { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; }
    label { display: grid; gap: 4px; min-width: 0; font-size: .9rem; font-weight: 600; }
    input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 46px; padding: 0 10px; border: 1px solid #8ea19f; border-radius: 8px; background: #fff; color: inherit; font: inherit; }
    button { min-height: 50px; border: 0; border-radius: 8px; background: var(--brand); color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    :focus-visible { outline: 3px solid #d97a1c; outline-offset: 2px; }`;

  const element = (name, properties = {}, children = []) => {
    const node = Object.assign(document.createElement(name), properties);
    node.append(...children);
    return node;
  };

  async function enhance(link) {
    const slug = link.dataset.reservation;
    link.removeAttribute("data-reservation");
    const response = await fetch(`${base}/api/public/properties/${encodeURIComponent(slug)}`);
    if (!response.ok) return;
    const property = await response.json();
    if (!property.bookable) return;
    const arrival = element("input", { type: "date", name: "arrivee", required: true, value: property.today, min: property.today });
    const departure = element("input", { type: "date", name: "depart", required: true, value: nextDay(property.today), min: nextDay(property.today) });
    arrival.addEventListener("change", () => {
      if (!arrival.value) return;
      departure.min = nextDay(arrival.value);
      if (departure.value < departure.min) departure.value = departure.min;
    });
    const form = element("form", { action: `${base}/r/${property.slug}`, target: "_blank" }, [
      element("strong", { textContent: property.name }),
      element("div", {}, [element("label", {}, ["Arrivée", arrival]), element("label", {}, ["Départ", departure])]),
      element("button", { textContent: "Voir les chambres libres" }),
    ]);
    form.style.setProperty("--brand", property.brandColor || "#103b3f");
    form.style.setProperty("--accent", property.accentColor || property.brandColor || "#103b3f");
    const host = element("section");
    host.setAttribute("aria-label", `Réserver, ${property.name}`);
    host.attachShadow({ mode: "open" }).append(element("style", { textContent: css }), form);
    link.replaceWith(host);
  }

  const start = () => document.querySelectorAll("a[data-reservation]").forEach((link) => enhance(link).catch(() => {}));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
