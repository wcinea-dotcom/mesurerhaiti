/* MESURER HAÏTI — carte administrative interactive (Leaflet, données CNIGS/HDX) */

const LEVELS = {
  1: { file: "data/haiti_departements.geojson",         nameKey: "departement_nom", label: "Départements" },
  2: { file: "data/haiti_communes.geojson",             nameKey: "commune_nom",     label: "Communes" },
  3: { file: "data/haiti_sections_communales.geojson",  nameKey: "section_nom",     label: "Sections communales" },
};

// Palette séquentielle (faible -> élevé) pour la superficie
const SEQ = ["#deebf7", "#c6dbef", "#9ecae1", "#6baed6", "#4292c6", "#2171b5", "#08519c", "#08306b"];
// Palette catégorielle pour les départements
const CAT = ["#e6194B","#3cb44b","#ffe119","#4363d8","#f58231","#911eb4","#42d4f4","#f032e6","#bfef45","#fabed4"];

const map = L.map("map", { preferCanvas: true, zoomControl: true }).setView([18.9, -72.8], 8);
L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
  attribution: '&copy; OpenStreetMap, &copy; CARTO', maxZoom: 18,
}).addTo(map);

let currentLevel = 1;
let currentMetric = "superficie_km2";
let layer = null;
let features = [];
let breaks = [];
let deptColors = {};

const $ = (id) => document.getElementById(id);
const loader = $("loader");

function fmt(n) {
  if (n == null || n === "") return "—";
  if (typeof n === "number") return n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  return n;
}
function nameOf(p) {
  return p[LEVELS[currentLevel].nameKey] || p.departement_nom || "(sans nom)";
}

/* Quantile breaks (7 classes) sur la superficie */
function computeBreaks(values) {
  const v = values.filter((x) => typeof x === "number").sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < SEQ.length; i++) out.push(v[Math.floor((i / SEQ.length) * v.length)]);
  return out;
}
function seqColor(val) {
  if (typeof val !== "number") return "#cccccc";
  let i = 0;
  while (i < breaks.length && val > breaks[i]) i++;
  return SEQ[i];
}
function colorFor(p) {
  if (currentMetric === "departement_nom") {
    const d = p.departement_nom || "";
    return deptColors[d] || "#999";
  }
  return seqColor(p[currentMetric]);
}
function styleFor(feature) {
  return {
    fillColor: colorFor(feature.properties), fillOpacity: 0.72,
    color: "#ffffff", weight: currentLevel === 1 ? 1.4 : 0.5,
  };
}

function showInfo(p) {
  const rows = [];
  const order = [
    ["section_nom", "Section"], ["section_pcode", "Code section"],
    ["commune_nom", "Commune"], ["commune_pcode", "Code commune"],
    ["departement_nom", "Département"], ["departement_pcode", "Code dépt"],
    ["superficie_km2", "Superficie", " km²"], ["nom_creole", "Nom créole"],
    ["centre_lat", "Latitude"], ["centre_lon", "Longitude"],
  ];
  for (const [k, lab, suf] of order) {
    if (p[k] != null && p[k] !== "") rows.push(`<tr><td>${lab}</td><td>${fmt(p[k])}${suf || ""}</td></tr>`);
  }
  $("info").innerHTML = `<h3>${nameOf(p)}</h3><table>${rows.join("")}</table>`;
}

function onEachFeature(feature, lyr) {
  const p = feature.properties;
  lyr.bindTooltip(`${nameOf(p)}<br><b>${fmt(p.superficie_km2)}</b> km²`, { sticky: true });
  lyr.on({
    mouseover: (e) => e.target.setStyle({ weight: 2.5, color: "#08306b" }),
    mouseout:  (e) => layer.resetStyle(e.target),
    click:     (e) => { showInfo(p); map.fitBounds(e.target.getBounds(), { maxZoom: 11, padding: [20, 20] }); },
  });
}

function updateLegend() {
  const el = $("legend");
  if (currentMetric === "departement_nom") {
    const items = Object.keys(deptColors).sort()
      .map((d) => `<div class="row"><span class="swatch" style="background:${deptColors[d]}"></span>${d}</div>`).join("");
    el.innerHTML = `<div class="title">Département</div>${items}`;
    return;
  }
  const labs = [];
  let prev = 0;
  for (let i = 0; i < SEQ.length; i++) {
    const hi = i < breaks.length ? breaks[i] : null;
    const range = hi == null ? `> ${fmt(prev)}` : `${fmt(prev)} – ${fmt(hi)}`;
    labs.push(`<div class="row"><span class="swatch" style="background:${SEQ[i]}"></span>${range}</div>`);
    if (hi != null) prev = hi;
  }
  el.innerHTML = `<div class="title">Superficie (km²)</div>${labs.join("")}`;
}

function updateRanking() {
  const sorted = [...features].sort(
    (a, b) => (b.properties.superficie_km2 || 0) - (a.properties.superficie_km2 || 0)
  ).slice(0, 15);
  $("rankList").innerHTML = sorted.map((f) => {
    const p = f.properties;
    return `<li data-pcode="${p[LEVELS[currentLevel].nameKey === "section_nom" ? "section_pcode" : currentLevel === 2 ? "commune_pcode" : "departement_pcode"]}">${nameOf(p)} <span class="val">${fmt(p.superficie_km2)} km²</span></li>`;
  }).join("");
  document.querySelectorAll("#rankList li").forEach((li) => {
    li.onclick = () => {
      const f = features.find((ft) => Object.values(ft.properties).includes(li.dataset.pcode));
      if (f) focusFeature(f);
    };
  });
}

function focusFeature(f) {
  showInfo(f.properties);
  let target = null;
  layer.eachLayer((l) => { if (l.feature === f) target = l; });
  if (target) { map.fitBounds(target.getBounds(), { maxZoom: 11, padding: [20, 20] }); target.openTooltip(); }
}

/* Cadrage robuste : invalide la taille du conteneur avant fitBounds,
   plafonne le zoom (sinon un conteneur 0×0 calcule zoom max et affiche du gris),
   et reprogramme un recadrage différé pour les cas où la mise en page n'est pas
   encore stabilisée (iframe, chargement lent, 100vh non résolu). */
function fitToLayer() {
  if (!layer) return;
  const b = layer.getBounds();
  if (!b.isValid()) return;
  map.invalidateSize(false);
  map.fitBounds(b, { padding: [12, 12], maxZoom: 10 });
  // recadrage différé une fois la taille réelle connue
  requestAnimationFrame(() => {
    map.invalidateSize(false);
    if (map.getSize().x > 0 && map.getSize().y > 0) {
      map.fitBounds(b, { padding: [12, 12], maxZoom: 10 });
    }
  });
}

// Si le conteneur change de taille (chargement, rotation, redimensionnement),
// on réinvalide et on recadre sur la couche courante.
window.addEventListener("resize", () => { if (layer) fitToLayer(); });
window.addEventListener("load", () => { if (layer) fitToLayer(); });
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => { if (layer) { map.invalidateSize(false); } });
  ro.observe(document.getElementById("map"));
}

async function loadLevel(lvl) {
  currentLevel = lvl;
  loader.classList.add("show");
  try {
    const res = await fetch(LEVELS[lvl].file);
    const gj = await res.json();
    features = gj.features;

    // couleurs département (stable)
    const depts = [...new Set(features.map((f) => f.properties.departement_nom))].sort();
    deptColors = {};
    depts.forEach((d, i) => (deptColors[d] = CAT[i % CAT.length]));

    breaks = computeBreaks(features.map((f) => f.properties.superficie_km2));

    if (layer) map.removeLayer(layer);
    layer = L.geoJSON(gj, { style: styleFor, onEachFeature }).addTo(map);
    fitToLayer();

    updateLegend();
    updateRanking();
    $("info").innerHTML = `<em>${features.length} ${LEVELS[lvl].label.toLowerCase()}. Survole ou clique une zone.</em>`;
  } catch (e) {
    $("info").innerHTML = `<em style="color:#ff9">Erreur de chargement : ${e.message}</em>`;
  } finally {
    loader.classList.remove("show");
  }
}

function restyle() {
  if (!layer) return;
  layer.setStyle(styleFor);
  updateLegend();
}

/* UI events */
$("levelButtons").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  document.querySelectorAll("#levelButtons button").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  loadLevel(Number(btn.dataset.level));
});

$("metric").addEventListener("change", (e) => { currentMetric = e.target.value; restyle(); });

$("search").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  const box = $("searchResults");
  if (q.length < 2) { box.innerHTML = ""; return; }
  const hits = features.filter((f) => nameOf(f.properties).toLowerCase().includes(q)).slice(0, 8);
  box.innerHTML = hits.map((f, i) => `<div data-i="${features.indexOf(f)}">${nameOf(f.properties)}</div>`).join("");
  box.querySelectorAll("div").forEach((d) => (d.onclick = () => focusFeature(features[Number(d.dataset.i)])));
});

loadLevel(1);
