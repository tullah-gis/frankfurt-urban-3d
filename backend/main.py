from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from groq import Groq
from sqlalchemy import create_engine, text
from owslib.wfs import WebFeatureService
import geopandas as gpd
import threading
import requests
import os
import json
from io import BytesIO
from dotenv import load_dotenv

load_dotenv()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

GROQ_MODEL      = "llama-3.3-70b-versatile"
GROQ_MAX_TOKENS = 300

client = Groq(api_key=os.getenv("GROQ_API_KEY"))

DB_URL = (
    f"postgresql://{os.getenv('DB_USER')}:{os.getenv('DB_PASSWORD')}"
    f"@{os.getenv('DB_HOST')}:{os.getenv('DB_PORT')}/{os.getenv('DB_NAME')}"
    f"?sslmode=require"
)
engine = create_engine(DB_URL)

WFS_URL         = "https://www.geoportal.hessen.de/mapbender/php/wfs.php?INSPIRE=1&FEATURETYPE_ID=5721&SERVICE=WFS&VERSION=2.0.0"
FRANKFURT_BBOX  = (461000, 5541000, 498000, 5584000)  # UTM 25832
VALID_ART       = {"W", "M", "SG"}

_bodenrichtwerte_cache: dict | None = None

def _load_bodenrichtwerte():
    global _bodenrichtwerte_cache
    try:
        print("[WFS] Lade Bodenrichtwerte vom Geoportal Hessen ...")
        wfs  = WebFeatureService(url=WFS_URL, version="2.0.0")
        resp = wfs.getfeature(
            typename="boris:BR_BodenrichtwertZonal",
            bbox=FRANKFURT_BBOX,
            srsname="EPSG:25832",
            outputFormat="text/xml",
        )
        gdf = gpd.read_file(BytesIO(resp.read()))

        # Nur Frankfurt, Wohn-/Misch-/Sondergebiete, baureifes Land
        gdf = gdf[
            (gdf["kreis"] == 12) &
            (gdf["art"].isin(VALID_ART)) &
            (gdf["entwicklungszustand"] == "B")
        ][["bodenrichtwert", "bodenrichtwertzoneName", "art", "geometry"]].copy()
        gdf = gdf.to_crs("EPSG:4326")

        # Eine Zone kann mehrere Einträge haben (verschiedene GFZ) — höchsten Wert je Geometrie behalten
        gdf["_wkt"] = gdf.geometry.to_wkt()
        gdf = gdf.sort_values("bodenrichtwert", ascending=False).drop_duplicates(
            subset="_wkt", keep="first"
        ).drop(columns="_wkt").reset_index(drop=True)

        # quality_index aus Supabase per Spatial Join dazunehmen
        qi = gpd.read_postgis(
            "SELECT quality_index, geometry FROM quality_index",
            con=engine,
            geom_col="geometry",
        ).to_crs("EPSG:4326")

        # Zentroid jeder WFS-Zone muss innerhalb der entsprechenden quality_index-Zone liegen
        gdf_c = gdf.copy()
        gdf_c.geometry = gdf.geometry.centroid
        joined = gpd.sjoin(gdf_c, qi, how="left", predicate="within")
        gdf["quality_index"] = joined["quality_index"].values

        _bodenrichtwerte_cache = json.loads(
            gdf[["bodenrichtwert", "quality_index", "geometry"]].to_json()
        )
        print(f"[WFS] {len(gdf)} Zonen geladen — "
              f"min {gdf['bodenrichtwert'].min():.0f} / "
              f"max {gdf['bodenrichtwert'].max():.0f} / "
              f"ø {gdf['bodenrichtwert'].mean():.0f} €/m²")
    except Exception as e:
        print(f"[WFS] Fehler: {e}")

@app.on_event("startup")
async def startup_event():
    threading.Thread(target=_load_bodenrichtwerte, daemon=True).start()

SYSTEM_PROMPT = """You are an AI assistant for a 3D map of Frankfurt am Main, Germany.

You must ALWAYS respond with valid JSON in this exact format:
{
  "reply": "your text response here (2-3 sentences max)",
  "actions": [
    {"action": "action_name", "params": {}}
  ]
}

If the user wants multiple things at once (e.g. "show quality of life in Sachsenhausen" = fly there AND show the layer),
include MULTIPLE actions in the array, in the order they should execute.
If only one thing is needed, use an array with one item.
If no map action is needed, use an empty array: "actions": []

Available actions:
- "flyTo": fly to a location. params: {"lon": 8.68, "lat": 50.11, "zoom": 15} OR for streets use params: {"address": "Zeil 1", "zoom": 17}
- "changeColor": change building color. params: {"color": "#3b82f6"}
- "filterHeight": show only buildings above height. params: {"minHeight": 100}
- "reset": reset map to default. params: {}
- "showBodenrichtwerte": show land value choropleth layer.
  params MUST use exactly these keys: {"minValue": number} for "higher than X" / "more than X" / "above X" / "expensive",
  OR {"maxValue": number} for "lower than X" / "less than X" / "below X" / "cheap" / "affordable" / "undervalued".
  NEVER use any other key name like "filterValue", "filter", "threshold" — ONLY "minValue" or "maxValue".
  If no number is mentioned, use empty params: {}
- "showQualityIndex": show quality of life index layer.
  Same rule: ONLY use "minValue" or "maxValue" as keys, never anything else.
- "hideOverlay": hide the data overlay layer. params: {}

CRITICAL: For showBodenrichtwerte and showQualityIndex, the ONLY valid parameter keys are "minValue" and "maxValue". Do not invent other key names.

Examples (these are the EXACT correct outputs):
- "show land values" -> "actions": [{"action": "showBodenrichtwerte", "params": {}}]
- "show me areas cheaper than 1000 euros per sqm" -> "actions": [{"action": "showBodenrichtwerte", "params": {"maxValue": 1000}}]
- "show land values higher than 1000 euro" -> "actions": [{"action": "showBodenrichtwerte", "params": {"minValue": 1000}}]
- "where is it expensive" -> "actions": [{"action": "showBodenrichtwerte", "params": {"minValue": 2000}}]
- "show quality of life" -> "actions": [{"action": "showQualityIndex", "params": {}}]
- "which areas have high quality of life" -> "actions": [{"action": "showQualityIndex", "params": {"minValue": 70}}]
- "show quality of life in Sachsenhausen" -> "actions": [{"action": "flyTo", "params": {"lon": 8.6892, "lat": 50.0989, "zoom": 15}}, {"action": "showQualityIndex", "params": {}}]
- "fly to Westend and make buildings blue" -> "actions": [{"action": "flyTo", "params": {"lon": 8.6640, "lat": 50.1180, "zoom": 15}}, {"action": "changeColor", "params": {"color": "#3b82f6"}}]
- "what is the Römer?" -> "actions": []

Known Frankfurt district coordinates:
- Innenstadt: lon 8.6821, lat 50.1109
- Sachsenhausen: lon 8.6892, lat 50.0989
- Westend: lon 8.6640, lat 50.1180
- Bockenheim: lon 8.6478, lat 50.1189
- Nordend: lon 8.6900, lat 50.1280
- Bornheim: lon 8.7100, lat 50.1200
- Gallus: lon 8.6450, lat 50.1050
- Höchst: lon 8.5480, lat 50.0970
- Bahnhofsviertel: lon 8.6680, lat 50.1060
- Rödelheim: lon 8.6200, lat 50.1350
- Zeil: lon 8.6833, lat 50.1136

If the user asks for something you CANNOT do (e.g. traffic data, public transport, crime statistics, weather, demographics, restaurants, shops, noise maps, or any feature not listed above):
- Use "actions": []
- Explain briefly in "reply" that this feature is not available
- Mention 1-2 things you CAN do instead
- Keep it friendly, max 2 sentences
- Example reply: "Diese Funktion ist leider nicht verfügbar. Ich kann dir z.B. Bodenrichtwerte, den Lebensqualitäts-Index oder Gebäudehöhen anzeigen."

IMPORTANT: Return ONLY valid JSON. No extra text outside the JSON."""

def parse_llm_response(raw: str) -> dict:
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"reply": raw, "actions": []}

def geocode_address(address: str):
    try:
        res = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": f"{address}, Frankfurt am Main", "format": "json", "limit": 1},
            headers={"User-Agent": "FrankfurtUrban3D/1.0"},
        )
        data = res.json()
        if data:
            return float(data[0]["lon"]), float(data[0]["lat"])
    except Exception:
        pass
    return None

class ChatRequest(BaseModel):
    message: str

@app.get("/api/config")
def get_config():
    return {"mapbox_token": os.getenv("MAPBOX_TOKEN")}

@app.post("/api/chat")
def chat(req: ChatRequest):
    response = client.chat.completions.create(
        model=GROQ_MODEL,
        max_tokens=GROQ_MAX_TOKENS,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user",   "content": req.message},
        ],
    )
    raw = response.choices[0].message.content.strip()
    return parse_llm_response(raw)

@app.get("/api/geocode")
def geocode(address: str):
    coords = geocode_address(address)
    if coords:
        return {"lon": coords[0], "lat": coords[1]}
    return {"error": "Address not found"}

@app.get("/api/bodenrichtwerte")
def get_bodenrichtwerte():
    if _bodenrichtwerte_cache is None:
        return {"type": "FeatureCollection", "features": []}
    return _bodenrichtwerte_cache

app.mount("/static", StaticFiles(directory="frontend"), name="static")

@app.get("/")
@app.head("/")
def root():
    return FileResponse("frontend/index.html")
