# Sistema de Gestión de Riesgos — Monitoreo de Incendios (Andes de Venezuela)

Prototipo funcional para el monitoreo en casi tiempo real de focos de calor e incendios forestales en la **Zona Andina de Venezuela** (Estados **Mérida, Táchira y Trujillo**).

## Características
- **Mapa interactivo (Leaflet)** centrado en la Cordillera de los Andes venezolanos con capas topográfica y satelital.
- **Detección satelital (NASA FIRMS - VIIRS 375m)** con soporte para `FIRMS_MAP_KEY` gratuita y **modo simulación realista** para pruebas inmediatas.
- **Meteorología en tiempo real (Open-Meteo API, sin API key):** temperatura actual (°C), humedad relativa (%), velocidad y dirección del viento (km/h y grados).
- **Estimación de área afectada (hectáreas)** por foco y por clúster geográfico.
- **Vector de propagación:** flecha direccional calculada según el rumbo hacia donde sopla el viento.
- **Evaluación de riesgo (Regla 30-30-30 / Índice de Peligrosidad):** clasificación automática en Bajo, Moderado, Alto y Extremo.

## Ejecución rápida

```powershell
python -m uvicorn backend.main:app --reload --port 8000
```

Luego abre en tu navegador: `http://127.0.0.1:8000`

## (Opcional) Activar datos satelitales reales de NASA FIRMS
1. Solicita una clave gratuita (`MAP_KEY`) en: https://firms.modaps.eosdis.nasa.gov/api/map_key/
2. Define la variable de entorno antes de iniciar el servidor (o ingrésala directamente en la interfaz web):
   ```powershell
   $env:FIRMS_MAP_KEY="TU_CLAVE_AQUI"
   python -m uvicorn backend.main:app --port 8000
   ```
