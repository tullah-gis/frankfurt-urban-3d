---
title: Frankfurt Urban 3D
emoji: 🏙️
colorFrom: blue
colorTo: purple
sdk: docker
pinned: false
---

# Frankfurt Urban Intelligence 3D

Eine KI-gesteuerte interaktive 3D-Stadtkarte von Frankfurt am Main.

![Frankfurt Urban 3D](urban3d.png)

---

## Was wurde hier gebaut?

Eine vollständige Webanwendung, die eine dreidimensionale Karte von Frankfurt mit einem KI-Chatbot kombiniert. Der Nutzer kann in natürlicher Sprache mit der Karte interagieren – z. B. zu einem Stadtteil fliegen, Gebäude nach Höhe filtern oder die Gebäudefarben ändern.

---

## Funktionen

- **3D-Gebäudevisualisierung** – Alle Frankfurter Gebäude werden als 3D-Körper dargestellt, eingefärbt nach Höhe (grau → lila bei Hochhäusern)
- **KI-Chatassistent** – Powered by Groq (LLaMA 3.3 70B): versteht natürliche Anfragen und steuert die Karte
- **Fly-To** – „Flieg zum Westend" oder „Zeig mir den Bahnhof" – die Karte fliegt automatisch zur Adresse
- **Höhenfilter** – „Zeig nur Gebäude über 100m" filtert und hebt Hochhäuser hervor
- **Farbwechsel** – Gebäudefarben lassen sich per Chat anpassen
- **Reset** – Karte auf Standardansicht zurücksetzen
- **Adress-Geocoding** – Über OpenStreetMap Nominatim werden Adressen in Koordinaten aufgelöst

---

## Technologie-Stack

| Schicht | Technologie |
|---|---|
| Frontend | HTML/CSS/JavaScript, Mapbox GL JS v3.3 |
| Backend | Python, FastAPI |
| KI-Modell | Groq API – LLaMA 3.3 70B Versatile |
| Geocoding | OpenStreetMap Nominatim |
| Kartenstil | Mapbox (Light v11 + 3D Building Layer) |

---

## Projektstruktur

```
frankfurt-urban-3d/
├── backend/
│   └── main.py          # FastAPI-Server: /api/chat, /api/config, /api/geocode
├── frontend/
│   └── index.html       # Karte + Chat-UI (Single Page App)
├── .env                 # API-Keys (nicht im Git)
└── urban3d.png          # Screenshot der Anwendung
```

---

## Setup & Starten

### Voraussetzungen

- Python 3.10+
- Mapbox-Account (kostenloser Token reicht)
- Groq-Account (kostenloser API-Key)

### Installation

```bash
# Abhängigkeiten installieren
pip install fastapi uvicorn groq requests python-dotenv

# .env Datei anlegen
cp .env.example .env
# MAPBOX_TOKEN und GROQ_API_KEY eintragen
```

### Server starten

```bash
cd backend
uvicorn main:app --reload
```

Anwendung öffnen unter: `http://localhost:8000`

---

## Beispiel-Anfragen an den Chatbot

- *„Flieg nach Sachsenhausen"*
- *„Zeige alle Gebäude über 50 Meter"*
- *„Ändere die Farbe der Gebäude auf Blau"*
- *„Was ist der Westend bekannt für?"*
- *„Zeig mir die Zeil"*
- *„Reset"*

---

## Umgebungsvariablen

| Variable | Beschreibung |
|---|---|
| `MAPBOX_TOKEN` | Mapbox GL JS Access Token |
| `GROQ_API_KEY` | Groq API Key für LLaMA-Modell |
