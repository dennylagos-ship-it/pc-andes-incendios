from __future__ import annotations

import csv
import io
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "docs"

# Bounding box de la Zona Andina de Venezuela (Táchira, Mérida, Trujillo y piedemonte)
ANDES_BBOX = {
    "west": -72.55,
    "south": 7.35,
    "east": -70.00,
    "north": 9.95,
}

# Área aproximada de un píxel VIIRS (375m x 375m ≈ 14.0625 hectáreas)
VIIRS_PIXEL_HECTARES = 14.06

# Estaciones de referencia meteorológica en los Andes venezolanos
REFERENCE_STATIONS = [
    {"id": "merida", "name": "Mérida (Sierra Nevada)", "state": "Mérida", "lat": 8.5897, "lon": -71.1561},
    {"id": "san_cristobal", "name": "San Cristóbal", "state": "Táchira", "lat": 7.7669, "lon": -72.2250},
    {"id": "valera", "name": "Valera / Trujillo", "state": "Trujillo", "lat": 9.3178, "lon": -70.6036},
    {"id": "el_vigia", "name": "El Vigía (Piedemonte)", "state": "Mérida", "lat": 8.6137, "lon": -71.6528},
    {"id": "bocono", "name": "Boconó (Guaramacal)", "state": "Trujillo", "lat": 9.2533, "lon": -70.2519},
]

# Zonas protegidas / áreas sensibles de referencia
PROTECTED_AREAS = [
    {"name": "P.N. Sierra Nevada", "state": "Mérida / Barinas", "lat": 8.55, "lon": -71.03, "radius_km": 22},
    {"name": "P.N. Sierra de La Culata", "state": "Mérida / Trujillo", "lat": 8.83, "lon": -71.13, "radius_km": 20},
    {"name": "P.N. Chorro El Indio", "state": "Táchira", "lat": 7.75, "lon": -72.12, "radius_km": 12},
    {"name": "P.N. El Tamá", "state": "Táchira", "lat": 7.45, "lon": -72.35, "radius_km": 18},
    {"name": "P.N. Guaramacal", "state": "Trujillo / Portuguesa", "lat": 9.22, "lon": -70.18, "radius_km": 14},
]

# Focos simulados realistas para demostración cuando no hay FIRMS_MAP_KEY o no hay focos activos
SIMULATED_HOTSPOTS = [
    {
        "id": "sim-1",
        "lat": 8.482,
        "lon": -71.215,
        "state": "Mérida",
        "zone": "Vertiente Sur — Ejido / Las González",
        "brightness": 348.5,
        "frp": 42.8,
        "confidence": "high",
        "satellite": "VIIRS NOAA-20 (Simulación)",
        "acq_datetime": "2026-12-21 12:15 UTC",
        "cluster_pixels": 4,
    },
    {
        "id": "sim-2",
        "lat": 7.815,
        "lon": -72.142,
        "state": "Táchira",
        "zone": "Cercanías P.N. Chorro El Indio",
        "brightness": 362.1,
        "frp": 68.4,
        "confidence": "high",
        "satellite": "VIIRS SNPP (Simulación)",
        "acq_datetime": "2026-12-21 12:10 UTC",
        "cluster_pixels": 6,
    },
    {
        "id": "sim-3",
        "lat": 9.195,
        "lon": -70.310,
        "state": "Trujillo",
        "zone": "Sector Boconó / Loma de San Miguel",
        "brightness": 329.0,
        "frp": 19.3,
        "confidence": "nominal",
        "satellite": "VIIRS NOAA-21 (Simulación)",
        "acq_datetime": "2026-12-21 11:55 UTC",
        "cluster_pixels": 2,
    },
    {
        "id": "sim-4",
        "lat": 8.695,
        "lon": -71.560,
        "state": "Mérida",
        "zone": "Piedemonte El Vigía — Caño Tigre",
        "brightness": 341.2,
        "frp": 31.5,
        "confidence": "nominal",
        "satellite": "VIIRS NOAA-20 (Simulación)",
        "acq_datetime": "2026-12-21 12:05 UTC",
        "cluster_pixels": 3,
    },
    {
        "id": "sim-5",
        "lat": 7.580,
        "lon": -72.285,
        "state": "Táchira",
        "zone": "Rubio — Zona Alta Junín",
        "brightness": 318.7,
        "frp": 12.1,
        "confidence": "low",
        "satellite": "VIIRS SNPP (Simulación)",
        "acq_datetime": "2026-12-21 11:40 UTC",
        "cluster_pixels": 1,
    },
]

app = FastAPI(
    title="Monitor de Riesgo de Incendios — Andes de Venezuela",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def infer_andean_state(lat: float, lon: float) -> str:
    """Asigna aproximadamente el estado andino venezolano según coordenadas."""
    if lat < 8.15 or lon < -71.90:
        return "Táchira"
    if lat > 8.95 and lon > -70.95:
        return "Trujillo"
    return "Mérida"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def nearest_protected_area(lat: float, lon: float) -> dict[str, Any]:
    closest = min(
        PROTECTED_AREAS,
        key=lambda area: haversine_km(lat, lon, area["lat"], area["lon"]),
    )
    dist = round(haversine_km(lat, lon, closest["lat"], closest["lon"]), 1)
    return {"name": closest["name"], "distance_km": dist}


def wind_cardinal(degrees: float) -> str:
    dirs = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"]
    idx = round(degrees / 45) % 8
    return dirs[idx]


def compute_fire_risk(temp_c: float, humidity_pct: float, wind_kmh: float, frp: float) -> dict[str, Any]:
    """
    Calcula nivel de riesgo combinando la regla 30-30-30 (Temp > 30, Humedad < 30, Viento > 30)
    con la potencia radiativa del fuego (FRP).
    """
    score = 0
    if temp_c >= 30:
        score += 30
    elif temp_c >= 24:
        score += 18
    else:
        score += 8

    if humidity_pct <= 30:
        score += 35
    elif humidity_pct <= 50:
        score += 20
    else:
        score += 5

    if wind_kmh >= 30:
        score += 25
    elif wind_kmh >= 15:
        score += 15
    else:
        score += 5

    if frp >= 50:
        score += 15
    elif frp >= 20:
        score += 8

    if score >= 75:
        level = "Extremo"
    elif score >= 55:
        level = "Alto"
    elif score >= 35:
        level = "Moderado"
    else:
        level = "Bajo"

    return {"score": min(score, 100), "level": level}


def offline_weather_fallback(lat: float) -> dict[str, Any]:
    """Valores climáticos de respaldo si no hay salida a internet."""
    # Ajuste simple por latitud/altitud estimada en zona andina
    base_temp = 26.5 if lat > 8.6 else 24.0
    return {
        "temperature_c": base_temp,
        "humidity_pct": 44,
        "wind_speed_kmh": 18.5,
        "wind_from_deg": 65,
        "wind_to_deg": 245,
        "wind_from_cardinal": "ENE",
        "wind_to_cardinal": "OSO",
        "weather_source": "Respaldo offline",
    }


async def fetch_open_meteo(client: httpx.AsyncClient, lat: float, lon: float) -> dict[str, Any]:
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": lat,
        "longitude": lon,
        "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m",
        "timezone": "America/Caracas",
    }
    try:
        resp = await client.get(url, params=params, timeout=6.0)
        resp.raise_for_status()
        current = resp.json().get("current", {})
        wind_from = float(current.get("wind_direction_10m", 0.0))
        wind_to = (wind_from + 180.0) % 360.0
        return {
            "temperature_c": round(float(current.get("temperature_2m", 22.0)), 1),
            "humidity_pct": int(round(float(current.get("relative_humidity_2m", 55)))),
            "wind_speed_kmh": round(float(current.get("wind_speed_10m", 10.0)), 1),
            "wind_from_deg": round(wind_from, 1),
            "wind_to_deg": round(wind_to, 1),
            "wind_from_cardinal": wind_cardinal(wind_from),
            "wind_to_cardinal": wind_cardinal(wind_to),
            "weather_source": "Open-Meteo (Tiempo real)",
        }
    except Exception:
        return offline_weather_fallback(lat)


async def fetch_firms_hotspots(
    client: httpx.AsyncClient,
    map_key: str,
    days: int = 3,
) -> tuple[list[dict[str, Any]], str | None]:
    bbox_str = f"{ANDES_BBOX['west']},{ANDES_BBOX['south']},{ANDES_BBOX['east']},{ANDES_BBOX['north']}"
    sources = ["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "VIIRS_SNPP_NRT"]
    items: list[dict[str, Any]] = []
    any_ok = False
    last_err: str | None = None

    for src in sources:
        url = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{map_key}/{src}/{bbox_str}/{days}"
        try:
            resp = await client.get(url, timeout=10.0)
            resp.raise_for_status()
            text = resp.text.strip()
            if not text or "Invalid" in text or "Error" in text[:80]:
                last_err = f"Respuesta inválida de NASA FIRMS ({src}): {text[:120]}"
                continue
            any_ok = True
            reader = csv.DictReader(io.StringIO(text))
            for idx, row in enumerate(reader):
                lat = float(row["latitude"])
                lon = float(row["longitude"])
                frp = float(row.get("frp") or 10.0)
                acq_date = row.get("acq_date", "")
                acq_time = row.get("acq_time", "").zfill(4)
                acq_dt = f"{acq_date} {acq_time[:2]}:{acq_time[2:]} UTC".strip()
                items.append(
                    {
                        "id": f"firms-{src}-{idx}",
                        "lat": lat,
                        "lon": lon,
                        "state": infer_andean_state(lat, lon),
                        "zone": f"Detección {src.replace('_NRT', '')} ({lat:.3f}, {lon:.3f})",
                        "brightness": float(row.get("bright_ti4") or 320.0),
                        "frp": round(frp, 1),
                        "confidence": row.get("confidence", "nominal"),
                        "satellite": f"{row.get('satellite', src.replace('_NRT', ''))}",
                        "acq_datetime": acq_dt,
                        "sort_key": f"{acq_date}{acq_time}",
                        "cluster_pixels": 1,
                    }
                )
        except Exception as exc:
            last_err = f"No se pudo consultar NASA FIRMS ({src}): {exc}"

    if not any_ok:
        return [], last_err
    items.sort(key=lambda x: x.get("sort_key", ""), reverse=True)
    return items[:80], None


@app.get("/")
async def serve_index() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "region": "Zona Andina de Venezuela (Mérida, Táchira, Trujillo)",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/api/monitor")
async def get_monitor_data(
    mode: str = Query(default="auto", pattern="^(auto|simulation|firms)$"),
    firms_key: str | None = Query(default=None),
    state_filter: str = Query(default="all"),
) -> dict[str, Any]:
    """
    Devuelve focos de calor, clima en tiempo real, área afectada estimada (ha)
    y métricas agregadas para la Zona Andina de Venezuela.
    """
    effective_key = (
        firms_key or os.getenv("FIRMS_MAP_KEY") or "c425f3ee9b76efabbecf370a62d743f3"
    ).strip()
    source_mode = "simulation"
    warning: str | None = None
    raw_hotspots: list[dict[str, Any]] = []

    async with httpx.AsyncClient() as client:
        if mode in ("auto", "firms") and effective_key:
            firms_items, err = await fetch_firms_hotspots(client, effective_key)
            if err:
                warning = err
                if mode == "auto":
                    raw_hotspots = [dict(h) for h in SIMULATED_HOTSPOTS]
                    source_mode = "simulation"
            else:
                raw_hotspots = firms_items
                source_mode = "firms"
        elif mode == "firms" and not effective_key:
            warning = "Se solicitó modo satélite real pero falta FIRMS_MAP_KEY. Mostrando simulación."
            raw_hotspots = [dict(h) for h in SIMULATED_HOTSPOTS]
            source_mode = "simulation"
        else:
            raw_hotspots = [dict(h) for h in SIMULATED_HOTSPOTS]
            source_mode = "simulation"

        if state_filter != "all":
            raw_hotspots = [
                h for h in raw_hotspots if h["state"].lower() == state_filter.lower()
            ]

        # Consultar clima en tiempo real para cada foco y para estaciones de referencia
        enriched_hotspots: list[dict[str, Any]] = []
        for h in raw_hotspots:
            weather = await fetch_open_meteo(client, h["lat"], h["lon"])
            risk = compute_fire_risk(
                weather["temperature_c"],
                weather["humidity_pct"],
                weather["wind_speed_kmh"],
                h["frp"],
            )
            pixels = h.get("cluster_pixels", 1)
            area_ha = round(pixels * VIIRS_PIXEL_HECTARES, 1)
            radius_m = round(math.sqrt((area_ha * 10000) / math.pi), 1)
            prot = nearest_protected_area(h["lat"], h["lon"])

            enriched_hotspots.append(
                {
                    **h,
                    "area_ha": area_ha,
                    "affected_radius_m": radius_m,
                    "weather": weather,
                    "risk": risk,
                    "nearest_protected": prot,
                }
            )

        stations_weather: list[dict[str, Any]] = []
        for st in REFERENCE_STATIONS:
            if state_filter != "all" and st["state"].lower() != state_filter.lower():
                continue
            w = await fetch_open_meteo(client, st["lat"], st["lon"])
            r = compute_fire_risk(w["temperature_c"], w["humidity_pct"], w["wind_speed_kmh"], 0.0)
            stations_weather.append({**st, "weather": w, "risk": r})

    total_area_ha = round(sum(h["area_ha"] for h in enriched_hotspots), 1)
    avg_temp = (
        round(sum(s["weather"]["temperature_c"] for s in stations_weather) / len(stations_weather), 1)
        if stations_weather
        else None
    )
    avg_humidity = (
        round(sum(s["weather"]["humidity_pct"] for s in stations_weather) / len(stations_weather))
        if stations_weather
        else None
    )
    max_wind = (
        max((s["weather"]["wind_speed_kmh"] for s in stations_weather), default=0.0)
        if stations_weather
        else 0.0
    )

    return {
        "region": "Zona Andina de Venezuela",
        "bbox": ANDES_BBOX,
        "source_mode": source_mode,
        "warning": warning,
        "updated_utc": datetime.now(timezone.utc).isoformat(),
        "summary": {
            "active_hotspots": len(enriched_hotspots),
            "total_affected_ha": total_area_ha,
            "avg_temperature_c": avg_temp,
            "avg_humidity_pct": avg_humidity,
            "max_wind_kmh": max_wind,
            "high_risk_count": sum(
                1 for h in enriched_hotspots if h["risk"]["level"] in ("Alto", "Extremo")
            ),
        },
        "hotspots": enriched_hotspots,
        "stations": stations_weather,
        "protected_areas": PROTECTED_AREAS,
    }


if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="static")
