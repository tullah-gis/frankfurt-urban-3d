// Basis-URL des Backends — automatisch die gleiche Domain wie das Frontend
const API_BASE = window.location.origin;

// Startposition der Karte: Frankfurt Innenstadt
const MAP_CENTER = [8.6821, 50.1109];
const MAP_ZOOM = 15;

// Namen der Mapbox-Layer — als Konstanten, damit sie überall gleich referenziert werden
const LAYERS = {
  BUILDINGS:  '3d-buildings',       // 3D-Gebäude-Layer (immer sichtbar)
  LAND_VALUE: 'bodenrichtwerte-layer', // Choropleth-Layer für Grundstückswerte
  QUALITY:    'quality-index-layer',   // Choropleth-Layer für Lebensqualität
};

// Name der gemeinsamen GeoJSON-Datenquelle für beide Overlay-Layer
const OVERLAY_SOURCE = 'bodenrichtwerte';

// Standardfarbe der Gebäude: interpoliert nach Höhe (hellgrau → violett)
const DEFAULT_BUILDING_COLOR = [
  'interpolate', ['linear'], ['get', 'height'],
  0,   '#cbd5e1',  // flache Gebäude: hellgrau
  50,  '#94a3b8',
  100, '#64748b',
  200, '#4f46e5',  // sehr hohe Gebäude: violett
];

let map;
let overlayLoaded = false;  // verhindert doppeltes Laden der GeoJSON-Daten
let activeOverlay = null;   // welcher Layer gerade sichtbar ist: 'bodenrichtwerte' | 'quality' | null


// ── Overlay-Layer ─────────────────────────────────────────────────────────────

async function loadOverlayLayers() {
  // Nur einmal laden — beim zweiten Aufruf sofort zurückkehren
  if (overlayLoaded) return;

  // GeoJSON mit Bodenrichtwerten + Quality-Index vom Backend holen
  const res  = await fetch(`${API_BASE}/api/bodenrichtwerte`);
  const data = await res.json();

  // Falls der WFS-Hintergrund-Thread noch lädt, sind keine Features vorhanden.
  // Beim nächsten Aufruf wird es erneut versucht.
  if (!data.features?.length) return;

  // GeoJSON als Datenquelle in Mapbox registrieren.
  // Beide Layer unten teilen diese eine Quelle.
  map.addSource(OVERLAY_SOURCE, { type: 'geojson', data });

  // Layer 1: Bodenrichtwert-Choropleth
  // Farbe interpoliert von grün (günstig) über gelb zu rot (teuer)
  map.addLayer({
    id:     LAYERS.LAND_VALUE,
    type:   'fill',
    source: OVERLAY_SOURCE,
    paint: {
      'fill-color': [
        'interpolate', ['linear'], ['get', 'bodenrichtwert'],
        0,     '#22c55e',  //      0 €/m² → grün
        1000,  '#84cc16',
        2500,  '#facc15',  //  2.500 €/m² → gelb
        5000,  '#f97316',
        10000, '#ef4444',  // 10.000 €/m² → rot
      ],
      'fill-opacity': 0.6,
    },
    layout: { visibility: 'none' }, // standardmäßig unsichtbar
  }, LAYERS.BUILDINGS); // Layer wird unter den Gebäuden eingefügt

  // Layer 2: Quality-Index-Choropleth
  // Farbe interpoliert von rot (niedrig) über gelb zu grün (hoch) — umgekehrt zum Bodenrichtwert
  map.addLayer({
    id:     LAYERS.QUALITY,
    type:   'fill',
    source: OVERLAY_SOURCE,
    paint: {
      'fill-color': [
        'interpolate', ['linear'], ['get', 'quality_index'],
        0,   '#ef4444',  //   0 → rot (schlechte Lebensqualität)
        50,  '#facc15',  //  50 → gelb
        100, '#22c55e',  // 100 → grün (sehr gute Lebensqualität)
      ],
      'fill-opacity': 0.6,
    },
    layout: { visibility: 'none' }, // standardmäßig unsichtbar
  }, LAYERS.BUILDINGS);

  overlayLoaded = true;
}

function switchOverlay(type) {
  // Immer genau einen Layer einblenden, den anderen ausblenden.
  // So teilen beide Layer die gleiche Datenquelle, aber nur einer ist sichtbar.
  map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', type === 'bodenrichtwerte' ? 'visible' : 'none');
  map.setLayoutProperty(LAYERS.QUALITY,    'visibility', type === 'quality'          ? 'visible' : 'none');
  activeOverlay = type;
}


// ── Popup ─────────────────────────────────────────────────────────────────────

// Erstellt den HTML-Inhalt des Popups das beim Klick auf einen Layer erscheint
function createPopupHTML(icon, label, value) {
  return `
    <div style="font-family:'Segoe UI',sans-serif;padding:2px;min-width:140px;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
        <span style="width:20px;height:20px;background:#4f46e5;color:#fff;border-radius:6px;
                     display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${icon}</span>
        <span style="font-size:10px;color:#94a3b8;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">${label}</span>
      </div>
      <div style="font-size:18px;color:#1e293b;font-weight:700;">${value}</div>
    </div>
  `;
}

// Bestimmt Icon, Label und formatierten Wert je nach aktivem Layer
function getPopupConfig(overlayType, props) {
  if (overlayType === 'bodenrichtwerte') {
    return {
      icon:  '€',
      label: 'Land Value',
      // Zahl mit deutschem Tausendertrennzeichen formatieren
      value: `${parseFloat(props.bodenrichtwert).toLocaleString('de-DE')} €/m²`,
    };
  }
  return {
    icon:  '✦',
    label: 'Quality of Life',
    value: `${props.quality_index} / 100`,
  };
}

function handleMapClick(e) {
  // Klick-Events nur verarbeiten wenn ein Overlay aktiv ist
  if (!activeOverlay) return;

  // Je nach aktivem Layer den richtigen Layer-Namen bestimmen
  const layerId  = activeOverlay === 'bodenrichtwerte' ? LAYERS.LAND_VALUE : LAYERS.QUALITY;

  // 10x10 Pixel Suchbereich um den Klickpunkt (für leichteres Treffen)
  const bbox     = [[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]];

  // Features im Suchbereich abfragen
  const features = map.queryRenderedFeatures(bbox, { layers: [layerId] });
  if (!features.length) return;

  // Popup mit den Daten des ersten gefundenen Features anzeigen
  const { icon, label, value } = getPopupConfig(activeOverlay, features[0].properties);
  new mapboxgl.Popup({ closeButton: true, className: 'frankfurt-popup' })
    .setLngLat(e.lngLat)
    .setHTML(createPopupHTML(icon, label, value))
    .addTo(map);
}


// ── Karten-Initialisierung ────────────────────────────────────────────────────

async function initMap() {
  try {
    // Mapbox-Token vom Backend holen — nicht im HTML hardcodiert
    const res    = await fetch(`${API_BASE}/api/config`);
    const config = await res.json();
    mapboxgl.accessToken = config.mapbox_token;

    // Mapbox-Karte initialisieren
    map = new mapboxgl.Map({
      container: 'map',
      style:     'mapbox://styles/mapbox/light-v11', // helles Basis-Kartenstil
      center:    MAP_CENTER,
      zoom:      MAP_ZOOM,
      pitch:     50,      // Kamera-Neigung für 3D-Ansicht (0=von oben, 60=sehr schräg)
      bearing:   -17.6,   // leichte Drehung der Karte
      antialias: true,    // glattere Kanten bei der 3D-Darstellung
    });

    map.addControl(new mapboxgl.NavigationControl()); // Zoom-Buttons oben rechts
    map.on('click', handleMapClick);                  // Klick-Handler für Popups
    map.on('style.load', add3dBuildingLayer);         // 3D-Gebäude erst wenn Karte bereit ist
  } catch (err) {
    console.error('Map initialisation failed:', err);
  }
}

function add3dBuildingLayer() {
  // Den untersten Text-Label-Layer finden, damit die Gebäude darunter eingefügt werden
  // (so bleiben Straßennamen sichtbar)
  const labelLayerId = map.getStyle().layers.find(
    l => l.type === 'symbol' && l.layout['text-field']
  )?.id;

  // 3D-Gebäude-Layer aus den Mapbox-Vektorkacheln (OpenStreetMap-Daten)
  map.addLayer({
    id:             LAYERS.BUILDINGS,
    source:         'composite',    // Mapbox-eigene Vektordaten
    'source-layer': 'building',
    filter:         ['==', 'extrude', 'true'], // nur Gebäude die extrudiert werden sollen
    type:           'fill-extrusion',          // 3D-Darstellung
    minzoom:        12,             // erst ab Zoom 12 anzeigen
    paint: {
      'fill-extrusion-color':   DEFAULT_BUILDING_COLOR,
      'fill-extrusion-height':  ['get', 'height'],     // echte Gebäudehöhe aus OSM
      'fill-extrusion-base':    ['get', 'min_height'], // Sockel-Höhe (für Arkaden etc.)
      'fill-extrusion-opacity': 0.85,
    },
  }, labelLayerId); // Gebäude-Layer unterhalb des Label-Layers einfügen
}


// ── Aktions-Handler ───────────────────────────────────────────────────────────
// Jede Funktion entspricht einer Aktion die das LLM im actions-Array zurückgeben kann.

async function handleFlyTo(params) {
  if (params.address) {
    // Wenn das LLM eine Adresse statt Koordinaten zurückgibt: erst geocodieren
    try {
      const res  = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(params.address + ', Frankfurt am Main')}&format=json&limit=1`,
        { headers: { 'User-Agent': 'FrankfurtUrban3D/1.0' } }
      );
      const data = await res.json();
      if (data.length > 0) {
        map.flyTo({ center: [parseFloat(data[0].lon), parseFloat(data[0].lat)], zoom: 17, pitch: 60, duration: 2000 });
      }
    } catch (e) {
      console.error('Geocoding failed:', e);
    }
  } else {
    // Direkt zu den übergebenen Koordinaten fliegen
    map.flyTo({ center: [params.lon, params.lat], zoom: params.zoom || MAP_ZOOM, pitch: 60, duration: 2000 });
  }
}

function handleChangeColor(params) {
  // Gebäudefarbe auf den vom LLM übergebenen Hex-Farbwert setzen
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', params.color);
}

function handleFilterHeight(params) {
  const minHeight = params.minHeight || 0;
  // Nur Gebäude ab minHeight Meter anzeigen
  map.setFilter(LAYERS.BUILDINGS, ['>=', ['get', 'height'], minHeight]);
  // Gleichzeitig Farbe anpassen: hohe Gebäude werden besonders hervorgehoben
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', [
    'interpolate', ['linear'], ['get', 'height'],
    minHeight, '#fbbf24', // unterste sichtbare Gebäude: gelb
    150,       '#f97316',
    200,       '#ef4444', // sehr hohe Gebäude: rot
  ]);
}

function handleReset() {
  // Kamera zurück zur Startposition
  map.flyTo({ center: MAP_CENTER, zoom: MAP_ZOOM, pitch: 50, bearing: -17.6, duration: 2000 });
  // Gebäudefilter entfernen (alle Gebäude wieder anzeigen)
  map.setFilter(LAYERS.BUILDINGS, null);
  // Standardfarbe wiederherstellen
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', DEFAULT_BUILDING_COLOR);
  // Beide Overlay-Layer ausblenden
  if (overlayLoaded) {
    map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', 'none');
    map.setLayoutProperty(LAYERS.QUALITY,    'visibility', 'none');
  }
  activeOverlay = null;
}

async function handleShowBodenrichtwerte(params) {
  // Sicherstellen dass die GeoJSON-Daten geladen sind
  await loadOverlayLayers();
  if (!overlayLoaded) {
    addMessage('Die Kartendaten werden noch geladen. Bitte in einem Moment erneut versuchen.', 'ai');
    return;
  }
  // Bodenrichtwert-Layer einblenden, Quality-Layer ausblenden
  switchOverlay('bodenrichtwerte');

  // Filter setzen falls das LLM einen Schwellenwert mitgegeben hat.
  // Nur "minValue" und "maxValue" sind gültige Parameternamen.
  // Jeder andere Name (z.B. "threshold") würde hier zu filter=null führen — kein Fehler, aber kein Filter.
  const filter = params.maxValue ? ['<=', ['get', 'bodenrichtwert'], params.maxValue]
               : params.minValue ? ['>=', ['get', 'bodenrichtwert'], params.minValue]
               : null; // kein Filter: alle Zonen anzeigen
  map.setFilter(LAYERS.LAND_VALUE, filter);
}

async function handleShowQualityIndex(params) {
  // Sicherstellen dass die GeoJSON-Daten geladen sind
  await loadOverlayLayers();
  if (!overlayLoaded) {
    addMessage('Die Kartendaten werden noch geladen. Bitte in einem Moment erneut versuchen.', 'ai');
    return;
  }
  // Quality-Layer einblenden, Bodenrichtwert-Layer ausblenden
  switchOverlay('quality');

  // Gleiche Filter-Logik wie bei Bodenrichtwerten, aber für quality_index
  const filter = params.maxValue ? ['<=', ['get', 'quality_index'], params.maxValue]
               : params.minValue ? ['>=', ['get', 'quality_index'], params.minValue]
               : null;
  map.setFilter(LAYERS.QUALITY, filter);
}

function handleHideOverlay() {
  // Beide Overlay-Layer ausblenden ohne die Karte zurückzusetzen
  if (!overlayLoaded) return;
  map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', 'none');
  map.setLayoutProperty(LAYERS.QUALITY,    'visibility', 'none');
  activeOverlay = null;
}

// Mapping von Aktionsnamen (wie das LLM sie zurückgibt) zu den Handler-Funktionen
const ACTION_HANDLERS = {
  flyTo:               handleFlyTo,
  changeColor:         handleChangeColor,
  filterHeight:        handleFilterHeight,
  reset:               handleReset,
  showBodenrichtwerte: handleShowBodenrichtwerte,
  showQualityIndex:    handleShowQualityIndex,
  hideOverlay:         handleHideOverlay,
};

async function executeAction(action, params) {
  const handler = ACTION_HANDLERS[action];
  if (handler) {
    await handler(params);
  } else {
    // Unbekannte Aktion — kein Fehler, aber Nutzer bekommt eine Rückmeldung
    addMessage('Diese Funktion ist leider nicht verfügbar. Ich kann Bodenrichtwerte, Lebensqualitäts-Index, Gebäudehöhen und Stadtteil-Navigation anzeigen.', 'ai');
  }
}


// ── Chat ──────────────────────────────────────────────────────────────────────

function addMessage(text, type) {
  // Erstellt eine neue Chat-Nachricht und hängt sie an den Chat-Bereich an.
  // type: 'user' (blau rechts) | 'ai' (grau links) | 'loading' (Lade-Indikator)
  const CLASS_MAP = { user: 'msg-user', loading: 'msg-loading', ai: 'msg-ai' };
  const div = document.createElement('div');
  div.className = CLASS_MAP[type] ?? 'msg-ai';
  div.textContent = text;
  if (type === 'loading') div.id = 'loading-msg'; // ID damit es später entfernt werden kann
  const messages = document.getElementById('chat-messages');
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight; // automatisch nach unten scrollen
  return div;
}

function quickSend(text) {
  // Schnellauswahl-Chips: Text ins Eingabefeld schreiben und direkt absenden
  document.getElementById('chat-input').value = text;
  sendMessage();
}

async function sendMessage() {
  const input = document.getElementById('chat-input');
  const btn   = document.getElementById('chat-send');
  const text  = input.value.trim();
  if (!text) return;

  // Nutzernachricht im Chat anzeigen und Eingabefeld leeren
  addMessage(text, 'user');
  input.value  = '';
  btn.disabled = true; // Button deaktivieren bis die Antwort da ist

  // Schnellauswahl-Chips nach der ersten Nachricht ausblenden
  const chips = document.getElementById('suggestion-chips');
  if (chips) chips.style.display = 'none';

  // Lade-Indikator anzeigen während auf die LLM-Antwort gewartet wird
  addMessage('...', 'loading');

  try {
    // Nachricht ans Backend schicken → Backend leitet sie ans LLM weiter
    const response = await fetch(`${API_BASE}/api/chat`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ message: text }),
    });
    const data = await response.json();

    // Lade-Indikator entfernen
    document.getElementById('loading-msg')?.remove();

    // Kartenaktionen aus der LLM-Antwort ausführen (nacheinander, nicht parallel)
    const actions = data.actions ?? (data.action ? [{ action: data.action, params: data.params ?? {} }] : []);
    for (const item of actions) {
      await executeAction(item.action, item.params ?? {});
    }

    // KI-Antworttext im Chat anzeigen
    addMessage(data.reply ?? 'Sorry, I could not process that.', 'ai');
  } catch (err) {
    // Netzwerk- oder Server-Fehler
    console.error('Chat request failed:', err);
    document.getElementById('loading-msg')?.remove();
    addMessage('Connection error. Please try again.', 'ai');
  }

  btn.disabled = false;
}


// ── Start ─────────────────────────────────────────────────────────────────────

// Karte initialisieren sobald das Script geladen ist
initMap();

// Enter-Taste im Eingabefeld löst Nachricht aus
document.getElementById('chat-input').addEventListener('keypress', e => {
  if (e.key === 'Enter') sendMessage();
});
