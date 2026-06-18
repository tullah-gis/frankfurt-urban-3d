from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from groq import Groq
import requests
import os
import json
from dotenv import load_dotenv

load_dotenv()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = Groq(api_key=os.getenv("GROQ_API_KEY"))

SYSTEM_PROMPT = """You are an AI assistant for a 3D map of Frankfurt am Main, Germany.

You must ALWAYS respond with valid JSON in this exact format:
{
  "reply": "your text response here (2-3 sentences max)",
  "action": "action_name_or_null",
  "params": {}
}

Available actions:
- "flyTo": fly to a location. params: {"lon": 8.68, "lat": 50.11, "zoom": 15} OR for streets use params: {"address": "Zeil 1", "zoom": 17}
- "changeColor": change building color. params: {"color": "#3b82f6"}
- "filterHeight": show only buildings above height. params: {"minHeight": 100}
- "reset": reset map to default. params: {}
- null: no map action needed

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

IMPORTANT: Return ONLY valid JSON. No extra text outside the JSON."""

def geocode_address(address: str):
    try:
        res = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": f"{address}, Frankfurt am Main", "format": "json", "limit": 1},
            headers={"User-Agent": "FrankfurtUrban3D/1.0"}
        )
        data = res.json()
        if data:
            return float(data[0]["lon"]), float(data[0]["lat"])
    except:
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
        model="llama-3.3-70b-versatile",
        max_tokens=300,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": req.message}
        ]
    )
    raw = response.choices[0].message.content.strip()
    try:
        data = json.loads(raw)
    except:
        data = {"reply": raw, "action": None, "params": {}}
    return data

@app.get("/api/geocode")
def geocode(address: str):
    coords = geocode_address(address)
    if coords:
        return {"lon": coords[0], "lat": coords[1]}
    return {"error": "Address not found"}

app.mount("/static", StaticFiles(directory="frontend"), name="static")

@app.get("/")
@app.head("/")
def root():
    return FileResponse("frontend/index.html")
