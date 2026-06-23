const API_BASE = window.location.origin;
const MAP_CENTER = [8.6821, 50.1109];
const MAP_ZOOM = 15;

const LAYERS = {
  BUILDINGS:  '3d-buildings',
  LAND_VALUE: 'bodenrichtwerte-layer',
  QUALITY:    'quality-index-layer',
};

const OVERLAY_SOURCE = 'bodenrichtwerte';

const DEFAULT_BUILDING_COLOR = [
  'interpolate', ['linear'], ['get', 'height'],
  0,   '#cbd5e1',
  50,  '#94a3b8',
  100, '#64748b',
  200, '#4f46e5',
];

let map;
let overlayLoaded = false;
let activeOverlay = null; // 'bodenrichtwerte' | 'quality' | null

// ── Overlay layers ────────────────────────────────────────────────────────────

async function loadOverlayLayers() {
  if (overlayLoaded) return;

  const res  = await fetch(`${API_BASE}/api/bodenrichtwerte`);
  const data = await res.json();

  if (!data.features?.length) return; // WFS noch nicht geladen — beim nächsten Aufruf erneut versuchen

  map.addSource(OVERLAY_SOURCE, { type: 'geojson', data });

  map.addLayer({
    id:     LAYERS.LAND_VALUE,
    type:   'fill',
    source: OVERLAY_SOURCE,
    paint: {
      'fill-color': [
        'interpolate', ['linear'], ['get', 'bodenrichtwert'],
        0,     '#22c55e',
        1000,  '#84cc16',
        2500,  '#facc15',
        5000,  '#f97316',
        10000, '#ef4444',
      ],
      'fill-opacity': 0.6,
    },
    layout: { visibility: 'none' },
  }, LAYERS.BUILDINGS);

  map.addLayer({
    id:     LAYERS.QUALITY,
    type:   'fill',
    source: OVERLAY_SOURCE,
    paint: {
      'fill-color': [
        'interpolate', ['linear'], ['get', 'quality_index'],
        0,   '#ef4444',
        50,  '#facc15',
        100, '#22c55e',
      ],
      'fill-opacity': 0.6,
    },
    layout: { visibility: 'none' },
  }, LAYERS.BUILDINGS);

  overlayLoaded = true;
}

function switchOverlay(type) {
  map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', type === 'bodenrichtwerte' ? 'visible' : 'none');
  map.setLayoutProperty(LAYERS.QUALITY,    'visibility', type === 'quality'          ? 'visible' : 'none');
  activeOverlay = type;
}

// ── Popup ─────────────────────────────────────────────────────────────────────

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

function getPopupConfig(overlayType, props) {
  if (overlayType === 'bodenrichtwerte') {
    return {
      icon:  '€',
      label: 'Land Value',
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
  if (!activeOverlay) return;
  const layerId  = activeOverlay === 'bodenrichtwerte' ? LAYERS.LAND_VALUE : LAYERS.QUALITY;
  const bbox     = [[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]];
  const features = map.queryRenderedFeatures(bbox, { layers: [layerId] });
  if (!features.length) return;

  const { icon, label, value } = getPopupConfig(activeOverlay, features[0].properties);
  new mapboxgl.Popup({ closeButton: true, className: 'frankfurt-popup' })
    .setLngLat(e.lngLat)
    .setHTML(createPopupHTML(icon, label, value))
    .addTo(map);
}

// ── Map setup ─────────────────────────────────────────────────────────────────

async function initMap() {
  try {
    const res    = await fetch(`${API_BASE}/api/config`);
    const config = await res.json();
    mapboxgl.accessToken = config.mapbox_token;

    map = new mapboxgl.Map({
      container: 'map',
      style:     'mapbox://styles/mapbox/light-v11',
      center:    MAP_CENTER,
      zoom:      MAP_ZOOM,
      pitch:     50,
      bearing:   -17.6,
      antialias: true,
    });

    map.addControl(new mapboxgl.NavigationControl());
    map.on('click', handleMapClick);
    map.on('style.load', add3dBuildingLayer);
  } catch (err) {
    console.error('Map initialisation failed:', err);
  }
}

function add3dBuildingLayer() {
  const labelLayerId = map.getStyle().layers.find(
    l => l.type === 'symbol' && l.layout['text-field']
  )?.id;

  map.addLayer({
    id:           LAYERS.BUILDINGS,
    source:       'composite',
    'source-layer': 'building',
    filter:       ['==', 'extrude', 'true'],
    type:         'fill-extrusion',
    minzoom:      12,
    paint: {
      'fill-extrusion-color':   DEFAULT_BUILDING_COLOR,
      'fill-extrusion-height':  ['get', 'height'],
      'fill-extrusion-base':    ['get', 'min_height'],
      'fill-extrusion-opacity': 0.85,
    },
  }, labelLayerId);
}

// ── Action handlers ───────────────────────────────────────────────────────────

async function handleFlyTo(params) {
  if (params.address) {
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
    map.flyTo({ center: [params.lon, params.lat], zoom: params.zoom || MAP_ZOOM, pitch: 60, duration: 2000 });
  }
}

function handleChangeColor(params) {
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', params.color);
}

function handleFilterHeight(params) {
  const minHeight = params.minHeight || 0;
  map.setFilter(LAYERS.BUILDINGS, ['>=', ['get', 'height'], minHeight]);
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', [
    'interpolate', ['linear'], ['get', 'height'],
    minHeight, '#fbbf24',
    150,       '#f97316',
    200,       '#ef4444',
  ]);
}

function handleReset() {
  map.flyTo({ center: MAP_CENTER, zoom: MAP_ZOOM, pitch: 50, bearing: -17.6, duration: 2000 });
  map.setFilter(LAYERS.BUILDINGS, null);
  map.setPaintProperty(LAYERS.BUILDINGS, 'fill-extrusion-color', DEFAULT_BUILDING_COLOR);
  if (overlayLoaded) {
    map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', 'none');
    map.setLayoutProperty(LAYERS.QUALITY,    'visibility', 'none');
  }
  activeOverlay = null;
}

async function handleShowBodenrichtwerte(params) {
  await loadOverlayLayers();
  if (!overlayLoaded) {
    addMessage('Die Kartendaten werden noch geladen. Bitte in einem Moment erneut versuchen.', 'ai');
    return;
  }
  switchOverlay('bodenrichtwerte');
  const filter = params.maxValue ? ['<=', ['get', 'bodenrichtwert'], params.maxValue]
               : params.minValue ? ['>=', ['get', 'bodenrichtwert'], params.minValue]
               : null;
  map.setFilter(LAYERS.LAND_VALUE, filter);
}

async function handleShowQualityIndex(params) {
  await loadOverlayLayers();
  if (!overlayLoaded) {
    addMessage('Die Kartendaten werden noch geladen. Bitte in einem Moment erneut versuchen.', 'ai');
    return;
  }
  switchOverlay('quality');
  const filter = params.maxValue ? ['<=', ['get', 'quality_index'], params.maxValue]
               : params.minValue ? ['>=', ['get', 'quality_index'], params.minValue]
               : null;
  map.setFilter(LAYERS.QUALITY, filter);
}

function handleHideOverlay() {
  if (!overlayLoaded) return;
  map.setLayoutProperty(LAYERS.LAND_VALUE, 'visibility', 'none');
  map.setLayoutProperty(LAYERS.QUALITY,    'visibility', 'none');
  activeOverlay = null;
}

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
    addMessage('Diese Funktion ist leider nicht verfügbar. Ich kann Bodenrichtwerte, Lebensqualitäts-Index, Gebäudehöhen und Stadtteil-Navigation anzeigen.', 'ai');
  }
}

// ── Chat ──────────────────────────────────────────────────────────────────────

function addMessage(text, type) {
  const CLASS_MAP = { user: 'msg-user', loading: 'msg-loading', ai: 'msg-ai' };
  const div = document.createElement('div');
  div.className = CLASS_MAP[type] ?? 'msg-ai';
  div.textContent = text;
  if (type === 'loading') div.id = 'loading-msg';
  const messages = document.getElementById('chat-messages');
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  return div;
}

function quickSend(text) {
  document.getElementById('chat-input').value = text;
  sendMessage();
}

async function sendMessage() {
  const input = document.getElementById('chat-input');
  const btn   = document.getElementById('chat-send');
  const text  = input.value.trim();
  if (!text) return;

  addMessage(text, 'user');
  input.value  = '';
  btn.disabled = true;

  const chips = document.getElementById('suggestion-chips');
  if (chips) chips.style.display = 'none';
  addMessage('...', 'loading');

  try {
    const response = await fetch(`${API_BASE}/api/chat`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ message: text }),
    });
    const data = await response.json();
    document.getElementById('loading-msg')?.remove();

    const actions = data.actions ?? (data.action ? [{ action: data.action, params: data.params ?? {} }] : []);
    for (const item of actions) {
      await executeAction(item.action, item.params ?? {});
    }
    addMessage(data.reply ?? 'Sorry, I could not process that.', 'ai');
  } catch (err) {
    console.error('Chat request failed:', err);
    document.getElementById('loading-msg')?.remove();
    addMessage('Connection error. Please try again.', 'ai');
  }

  btn.disabled = false;
}

// ── Boot ──────────────────────────────────────────────────────────────────────

initMap();
document.getElementById('chat-input').addEventListener('keypress', e => {
  if (e.key === 'Enter') sendMessage();
});
