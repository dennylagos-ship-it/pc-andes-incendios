const ANDES_CENTER = [8.59, -71.15];

const map = L.map("map", {
  center: ANDES_CENTER,
  zoom: 8,
});

const topoLayer = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
  maxZoom: 17,
  attribution: "© OpenTopoMap / OpenStreetMap",
});

const satelliteLayer = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 18,
    attribution: "© Esri World Imagery",
  }
);

const osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "© OpenStreetMap",
});

topoLayer.addTo(map);
L.control.layers(
  {
    "Topográfico (Relieve Andino)": topoLayer,
    "Satelital (Esri)": satelliteLayer,
    "Mapa Base (OSM)": osmLayer,
  },
  {},
  { position: "topright" }
).addTo(map);

const hotspotsLayer = L.layerGroup().addTo(map);
const windVectorsLayer = L.layerGroup().addTo(map);
const protectedLayer = L.layerGroup().addTo(map);
const stationsLayer = L.layerGroup().addTo(map);

const stateFilterEl = document.getElementById("stateFilter");
const modeSelectEl = document.getElementById("modeSelect");
const firmsKeyEl = document.getElementById("firmsKeyInput");
const refreshBtn = document.getElementById("refreshBtn");
const statusBanner = document.getElementById("statusBanner");

function riskColor(level) {
  switch (level) {
    case "Extremo":
    case "Alto":
      return "#ef4444";
    case "Moderado":
      return "#f59e0b";
    default:
      return "#22c55e";
  }
}

function destinationPoint(lat, lon, bearingDeg, distanceKm) {
  const R = 6371.0;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const d = distanceKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );

  return [(lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI];
}

function drawWindVector(lat, lon, windToDeg, windSpeedKmh) {
  const lengthKm = Math.max(4, Math.min(22, windSpeedKmh * 0.45));
  const end = destinationPoint(lat, lon, windToDeg, lengthKm);

  L.polyline([[lat, lon], end], {
    color: "#38bdf8",
    weight: 2.5,
    dashArray: "5, 5",
    opacity: 0.9,
  }).addTo(windVectorsLayer);

  const arrowIcon = L.divIcon({
    className: "wind-arrow-icon",
    html: `<div style="transform: rotate(${windToDeg}deg); color:#38bdf8; font-size:16px; font-weight:700; line-height:1;">▲</div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
  L.marker(end, { icon: arrowIcon, interactive: false }).addTo(windVectorsLayer);
}

function buildHotspotPopup(h) {
  const container = document.createElement("div");
  container.style.fontFamily = "system-ui, sans-serif";
  container.style.fontSize = "13px";
  container.style.lineHeight = "1.45";

  const title = document.createElement("strong");
  title.textContent = `${h.zone} (${h.state})`;
  container.appendChild(title);

  const lines = [
    `Riesgo: ${h.risk.level} (${h.risk.score}/100)`,
    `Área afectada est.: ${h.area_ha} ha`,
    `Temperatura: ${h.weather.temperature_c} °C | Humedad: ${h.weather.humidity_pct} %`,
    `Viento: ${h.weather.wind_speed_kmh} km/h (hacia ${h.weather.wind_to_cardinal}, ${h.weather.wind_to_deg}°)`,
    `Cerca de: ${h.nearest_protected.name} (${h.nearest_protected.distance_km} km)`,
    `Sensor: ${h.satellite} • ${h.acq_datetime}`,
  ];

  for (const line of lines) {
    const p = document.createElement("div");
    p.textContent = line;
    container.appendChild(p);
  }
  return container;
}

function renderKPIs(data) {
  const s = data.summary;
  document.getElementById("kpiHotspots").textContent = String(s.active_hotspots);
  document.getElementById("kpiHighRisk").textContent = `${s.high_risk_count} en riesgo alto/extremo`;
  document.getElementById("kpiArea").textContent = `${s.total_affected_ha} ha`;
  document.getElementById("kpiTemp").textContent =
    s.avg_temperature_c !== null ? `${s.avg_temperature_c} °C` : "--";
  document.getElementById("kpiHumidity").textContent =
    s.avg_humidity_pct !== null ? `${s.avg_humidity_pct} %` : "--";
  document.getElementById("kpiWind").textContent = `${s.max_wind_kmh} km/h`;

  const dt = new Date(data.updated_utc);
  const formatted = new Intl.DateTimeFormat("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(dt);
  const modeLabel = data.source_mode === "firms" ? "NASA FIRMS Real" : "Simulación Andina";
  document.getElementById("kpiUpdated").textContent = `${modeLabel} • ${formatted}`;
}

function renderMapLayers(data) {
  hotspotsLayer.clearLayers();
  windVectorsLayer.clearLayers();
  protectedLayer.clearLayers();
  stationsLayer.clearLayers();

  for (const area of data.protected_areas) {
    L.circle([area.lat, area.lon], {
      radius: area.radius_km * 1000,
      color: "#10b981",
      weight: 1,
      fillColor: "#10b981",
      fillOpacity: 0.08,
    })
      .bindTooltip(`${area.name} (${area.state})`)
      .addTo(protectedLayer);
  }

  for (const st of data.stations) {
    L.circleMarker([st.lat, st.lon], {
      radius: 5,
      color: "#e2e8f0",
      weight: 1.5,
      fillColor: "#0ea5e9",
      fillOpacity: 0.9,
    })
      .bindTooltip(
        `${st.name}: ${st.weather.temperature_c} °C | ${st.weather.humidity_pct}% HR | Viento ${st.weather.wind_speed_kmh} km/h`
      )
      .addTo(stationsLayer);
  }

  for (const h of data.hotspots) {
    const color = riskColor(h.risk.level);
    const circle = L.circle([h.lat, h.lon], {
      radius: Math.max(h.affected_radius_m, 900),
      color,
      weight: 2,
      fillColor: color,
      fillOpacity: 0.35,
    }).addTo(hotspotsLayer);

    circle.bindPopup(buildHotspotPopup(h));
    drawWindVector(h.lat, h.lon, h.weather.wind_to_deg, h.weather.wind_speed_kmh);
  }
}

function generateAlerts(hotspots) {
  const alerts = [];
  for (const h of hotspots) {
    if (h.nearest_protected && h.nearest_protected.distance_km <= 10) {
      alerts.push({
        severity: "critical",
        title: `Proximidad a ${h.nearest_protected.name}`,
        detail: `${h.state} (${h.zone}) a ${h.nearest_protected.distance_km} km del área protegida • ${h.area_ha} ha`,
        lat: h.lat,
        lon: h.lon,
      });
    }
    const w = h.weather;
    const cond30 =
      (w.temperature_c >= 30 ? 1 : 0) +
      (w.humidity_pct <= 30 ? 1 : 0) +
      (w.wind_speed_kmh >= 30 ? 1 : 0);
    if (cond30 >= 2 || h.risk.level === "Extremo" || h.risk.level === "Alto") {
      alerts.push({
        severity: h.risk.level === "Extremo" ? "critical" : "warn",
        title: `Riesgo ${h.risk.level} de propagación (${h.state})`,
        detail: `${h.zone} • ${w.temperature_c} °C, ${w.humidity_pct}% HR, viento ${w.wind_speed_kmh} km/h hacia ${w.wind_to_cardinal}`,
        lat: h.lat,
        lon: h.lon,
      });
    }
  }
  return alerts;
}

function renderSideLists(data) {
  const alerts = generateAlerts(data.hotspots);
  const alertList = document.getElementById("alertList");
  const alertCountBadge = document.getElementById("alertCountBadge");
  alertCountBadge.textContent = String(alerts.length);
  alertList.replaceChildren();

  if (alerts.length === 0) {
    const okMsg = document.createElement("p");
    okMsg.className = "kpi-sub";
    okMsg.textContent = "Sin alertas críticas activas en este momento.";
    alertList.appendChild(okMsg);
  } else {
    for (const al of alerts) {
      const div = document.createElement("div");
      div.className = `alert-card ${al.severity === "warn" ? "alert-warn" : ""}`;
      div.addEventListener("click", () => {
        map.flyTo([al.lat, al.lon], 11, { duration: 0.7 });
      });
      const titleEl = document.createElement("strong");
      titleEl.textContent = al.title;
      const detailEl = document.createElement("span");
      detailEl.textContent = al.detail;
      div.append(titleEl, detailEl);
      alertList.appendChild(div);
    }
  }

  const hotspotList = document.getElementById("hotspotList");
  hotspotList.replaceChildren();

  if (data.hotspots.length === 0) {
    const empty = document.createElement("p");
    empty.className = "kpi-sub";
    empty.textContent = "No se detectaron focos activos para el filtro seleccionado.";
    hotspotList.appendChild(empty);
  } else {
    for (const h of data.hotspots) {
      const card = document.createElement("article");
      card.className = "hotspot-card";
      card.addEventListener("click", () => {
        map.flyTo([h.lat, h.lon], 11, { duration: 0.7 });
      });

      const header = document.createElement("div");
      header.className = "card-header";

      const title = document.createElement("span");
      title.className = "card-title";
      title.textContent = `${h.state} • ${h.zone}`;

      const badge = document.createElement("span");
      badge.className = `badge badge-${h.risk.level.toLowerCase()}`;
      badge.textContent = h.risk.level;

      header.append(title, badge);

      const meta = document.createElement("div");
      meta.className = "card-meta";

      const items = [
        `Área: ${h.area_ha} ha`,
        `Temp: ${h.weather.temperature_c} °C`,
        `Humedad: ${h.weather.humidity_pct} %`,
        `Viento: ${h.weather.wind_speed_kmh} km/h → ${h.weather.wind_to_cardinal}`,
      ];
      for (const text of items) {
        const span = document.createElement("span");
        span.textContent = text;
        meta.appendChild(span);
      }

      card.append(header, meta);
      hotspotList.appendChild(card);
    }
  }

  const stationList = document.getElementById("stationList");
  stationList.replaceChildren();

  for (const st of data.stations) {
    const row = document.createElement("div");
    row.className = "station-row";

    const left = document.createElement("div");
    const nameEl = document.createElement("strong");
    nameEl.textContent = st.name;
    const stateEl = document.createElement("div");
    stateEl.className = "kpi-sub";
    stateEl.textContent = `${st.state} • Riesgo ${st.risk.level}`;
    left.append(nameEl, stateEl);

    const right = document.createElement("div");
    right.className = "station-metrics";
    right.textContent = `${st.weather.temperature_c} °C • ${st.weather.humidity_pct}% HR • ${st.weather.wind_speed_kmh} km/h ${st.weather.wind_to_cardinal}`;

    row.append(left, right);
    stationList.appendChild(row);
  }
}

const VIIRS_PIXEL_HECTARES = 14.06;

const REFERENCE_STATIONS = [
  { id: "merida", name: "Mérida (Sierra Nevada)", state: "Mérida", lat: 8.5897, lon: -71.1561 },
  { id: "san_cristobal", name: "San Cristóbal", state: "Táchira", lat: 7.7669, lon: -72.225 },
  { id: "valera", name: "Valera / Trujillo", state: "Trujillo", lat: 9.3178, lon: -70.6036 },
  { id: "el_vigia", name: "El Vigía (Piedemonte)", state: "Mérida", lat: 8.6137, lon: -71.6528 },
  { id: "bocono", name: "Boconó (Guaramacal)", state: "Trujillo", lat: 9.2533, lon: -70.2519 },
];

const PROTECTED_AREAS = [
  { name: "P.N. Sierra Nevada", state: "Mérida / Barinas", lat: 8.55, lon: -71.03, radius_km: 22 },
  { name: "P.N. Sierra de La Culata", state: "Mérida / Trujillo", lat: 8.83, lon: -71.13, radius_km: 20 },
  { name: "P.N. Chorro El Indio", state: "Táchira", lat: 7.75, lon: -72.12, radius_km: 12 },
  { name: "P.N. El Tamá", state: "Táchira", lat: 7.45, lon: -72.35, radius_km: 18 },
  { name: "P.N. Guaramacal", state: "Trujillo / Portuguesa", lat: 9.22, lon: -70.18, radius_km: 14 },
];

const SIMULATED_HOTSPOTS = [
  {
    id: "sim-1",
    lat: 8.482,
    lon: -71.215,
    state: "Mérida",
    zone: "Vertiente Sur — Ejido / Las González",
    brightness: 348.5,
    frp: 42.8,
    confidence: "high",
    satellite: "VIIRS NOAA-20 (Simulación)",
    acq_datetime: "Simulación Andina",
    cluster_pixels: 4,
  },
  {
    id: "sim-2",
    lat: 7.815,
    lon: -72.142,
    state: "Táchira",
    zone: "Cercanías P.N. Chorro El Indio",
    brightness: 362.1,
    frp: 68.4,
    confidence: "high",
    satellite: "VIIRS SNPP (Simulación)",
    acq_datetime: "Simulación Andina",
    cluster_pixels: 6,
  },
  {
    id: "sim-3",
    lat: 9.195,
    lon: -70.31,
    state: "Trujillo",
    zone: "Sector Boconó / Loma de San Miguel",
    brightness: 329.0,
    frp: 19.3,
    confidence: "nominal",
    satellite: "VIIRS NOAA-21 (Simulación)",
    acq_datetime: "Simulación Andina",
    cluster_pixels: 2,
  },
  {
    id: "sim-4",
    lat: 8.695,
    lon: -71.56,
    state: "Mérida",
    zone: "Piedemonte El Vigía — Caño Tigre",
    brightness: 341.2,
    frp: 31.5,
    confidence: "nominal",
    satellite: "VIIRS NOAA-20 (Simulación)",
    acq_datetime: "Simulación Andina",
    cluster_pixels: 3,
  },
  {
    id: "sim-5",
    lat: 7.58,
    lon: -72.285,
    state: "Táchira",
    zone: "Rubio — Zona Alta Junín",
    brightness: 318.7,
    frp: 12.1,
    confidence: "low",
    satellite: "VIIRS SNPP (Simulación)",
    acq_datetime: "Simulación Andina",
    cluster_pixels: 1,
  },
];

function windCardinal(degrees) {
  const dirs = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
  return dirs[Math.round(degrees / 45) % 8];
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const toRad = (v) => (v * Math.PI) / 180;
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nearestProtectedArea(lat, lon) {
  let closest = PROTECTED_AREAS[0];
  let best = Infinity;
  for (const area of PROTECTED_AREAS) {
    const d = haversineKm(lat, lon, area.lat, area.lon);
    if (d < best) {
      best = d;
      closest = area;
    }
  }
  return { name: closest.name, distance_km: Math.round(best * 10) / 10 };
}

function computeFireRisk(tempC, humidityPct, windKmh, frp) {
  let score = tempC >= 30 ? 30 : tempC >= 24 ? 18 : 8;
  score += humidityPct <= 30 ? 35 : humidityPct <= 50 ? 20 : 5;
  score += windKmh >= 30 ? 25 : windKmh >= 15 ? 15 : 5;
  score += frp >= 50 ? 15 : frp >= 20 ? 8 : 0;
  const level = score >= 75 ? "Extremo" : score >= 55 ? "Alto" : score >= 35 ? "Moderado" : "Bajo";
  return { score: Math.min(score, 100), level };
}

async function fetchOpenMeteoClient(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m&timezone=America/Caracas`;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error("weather error");
    const json = await r.json();
    const cur = json.current || {};
    const windFrom = Number(cur.wind_direction_10m ?? 65);
    const windTo = (windFrom + 180) % 360;
    return {
      temperature_c: Math.round(Number(cur.temperature_2m ?? 24) * 10) / 10,
      humidity_pct: Math.round(Number(cur.relative_humidity_2m ?? 50)),
      wind_speed_kmh: Math.round(Number(cur.wind_speed_10m ?? 14) * 10) / 10,
      wind_from_deg: Math.round(windFrom * 10) / 10,
      wind_to_deg: Math.round(windTo * 10) / 10,
      wind_from_cardinal: windCardinal(windFrom),
      wind_to_cardinal: windCardinal(windTo),
      weather_source: "Open-Meteo (Tiempo real)",
    };
  } catch {
    return {
      temperature_c: lat > 8.6 ? 26.5 : 24.0,
      humidity_pct: 44,
      wind_speed_kmh: 18.5,
      wind_from_deg: 65,
      wind_to_deg: 245,
      wind_from_cardinal: "ENE",
      wind_to_cardinal: "OSO",
      weather_source: "Respaldo offline",
    };
  }
}

function inferState(lat, lon) {
  if (lat < 8.15 || lon < -71.9) return "Táchira";
  if (lat > 8.95 && lon > -70.95) return "Trujillo";
  return "Mérida";
}

async function fetchFirmsClient(mapKey) {
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(mapKey)}/VIIRS_SNPP_NRT/-72.55,7.35,-70.00,9.95/2`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const text = (await resp.text()).trim();
  if (!text || text.startsWith("Invalid") || text.startsWith("Error")) {
    throw new Error(text.slice(0, 100) || "Respuesta inválida de FIRMS");
  }
  const lines = text.split(/\r?\n/);
  const headers = lines[0].split(",");
  const idx = (name) => headers.indexOf(name);
  const items = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = lines[i].split(",");
    const lat = parseFloat(cols[idx("latitude")]);
    const lon = parseFloat(cols[idx("longitude")]);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const frp = parseFloat(cols[idx("frp")] || "10") || 10;
    const acqDate = cols[idx("acq_date")] || "";
    const acqTime = (cols[idx("acq_time")] || "").padStart(4, "0");
    items.push({
      id: `firms-${i}`,
      lat,
      lon,
      state: inferState(lat, lon),
      zone: `Detección VIIRS (${lat.toFixed(3)}, ${lon.toFixed(3)})`,
      brightness: parseFloat(cols[idx("bright_ti4")] || "320") || 320,
      frp: Math.round(frp * 10) / 10,
      confidence: cols[idx("confidence")] || "nominal",
      satellite: `VIIRS ${cols[idx("satellite")] || "SNPP"}`,
      acq_datetime: `${acqDate} ${acqTime.slice(0, 2)}:${acqTime.slice(2)} UTC`.trim(),
      cluster_pixels: 1,
    });
  }
  return items;
}

async function buildStaticMonitorData(mode, firmsKey, stateFilter) {
  let sourceMode = "simulation";
  let warning = null;
  let rawHotspots = SIMULATED_HOTSPOTS.map((h) => ({ ...h }));

  if ((mode === "auto" || mode === "firms") && firmsKey) {
    try {
      rawHotspots = await fetchFirmsClient(firmsKey);
      sourceMode = "firms";
    } catch (err) {
      warning = `No se pudo consultar NASA FIRMS (${err.message}). Mostrando simulación andina.`;
    }
  } else if (mode === "firms" && !firmsKey) {
    warning = "Se solicitó modo satélite real pero falta FIRMS MAP_KEY. Mostrando simulación andina.";
  }

  if (stateFilter !== "all") {
    rawHotspots = rawHotspots.filter((h) => h.state.toLowerCase() === stateFilter.toLowerCase());
  }

  const enrichedHotspots = await Promise.all(
    rawHotspots.map(async (h) => {
      const weather = await fetchOpenMeteoClient(h.lat, h.lon);
      const risk = computeFireRisk(weather.temperature_c, weather.humidity_pct, weather.wind_speed_kmh, h.frp);
      const areaHa = Math.round((h.cluster_pixels || 1) * VIIRS_PIXEL_HECTARES * 10) / 10;
      const radiusM = Math.round(Math.sqrt((areaHa * 10000) / Math.PI) * 10) / 10;
      return {
        ...h,
        area_ha: areaHa,
        affected_radius_m: radiusM,
        weather,
        risk,
        nearest_protected: nearestProtectedArea(h.lat, h.lon),
      };
    })
  );

  const filteredStations =
    stateFilter === "all"
      ? REFERENCE_STATIONS
      : REFERENCE_STATIONS.filter((s) => s.state.toLowerCase() === stateFilter.toLowerCase());

  const stations = await Promise.all(
    filteredStations.map(async (st) => {
      const weather = await fetchOpenMeteoClient(st.lat, st.lon);
      const risk = computeFireRisk(weather.temperature_c, weather.humidity_pct, weather.wind_speed_kmh, 0);
      return { ...st, weather, risk };
    })
  );

  const totalAreaHa = Math.round(enrichedHotspots.reduce((acc, h) => acc + h.area_ha, 0) * 10) / 10;
  const avgTemp =
    stations.length > 0
      ? Math.round((stations.reduce((a, s) => a + s.weather.temperature_c, 0) / stations.length) * 10) / 10
      : null;
  const avgHumidity =
    stations.length > 0
      ? Math.round(stations.reduce((a, s) => a + s.weather.humidity_pct, 0) / stations.length)
      : null;
  const maxWind = stations.length > 0 ? Math.max(...stations.map((s) => s.weather.wind_speed_kmh)) : 0;

  return {
    region: "Zona Andina de Venezuela",
    source_mode: sourceMode,
    warning,
    updated_utc: new Date().toISOString(),
    summary: {
      active_hotspots: enrichedHotspots.length,
      total_affected_ha: totalAreaHa,
      avg_temperature_c: avgTemp,
      avg_humidity_pct: avgHumidity,
      max_wind_kmh: maxWind,
      high_risk_count: enrichedHotspots.filter((h) => ["Alto", "Extremo"].includes(h.risk.level)).length,
    },
    hotspots: enrichedHotspots,
    stations,
    protected_areas: PROTECTED_AREAS,
  };
}

async function loadMonitorData() {
  refreshBtn.disabled = true;
  refreshBtn.textContent = "Cargando...";

  const params = new URLSearchParams({
    mode: modeSelectEl.value,
    state_filter: stateFilterEl.value,
  });
  const key = firmsKeyEl.value.trim();
  if (key) {
    params.set("firms_key", key);
  }

  try {
    let data;
    try {
      const resp = await fetch(`./api/monitor?${params.toString()}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
    } catch {
      // Modo estático (ej. GitHub Pages)
      data = await buildStaticMonitorData(modeSelectEl.value, key, stateFilterEl.value);
    }

    if (data.warning) {
      statusBanner.textContent = data.warning;
      statusBanner.classList.remove("hidden");
    } else if (data.source_mode === "simulation") {
      statusBanner.textContent =
        "Modo Simulación Andina activo (focos de prueba). Clima en tiempo real vía Open-Meteo. Ingresa una NASA FIRMS MAP_KEY para ver focos satelitales reales.";
      statusBanner.classList.remove("hidden");
    } else {
      statusBanner.classList.add("hidden");
    }

    renderKPIs(data);
    renderMapLayers(data);
    renderSideLists(data);
  } catch (err) {
    statusBanner.textContent = `Error al cargar datos: ${err.message}`;
    statusBanner.classList.remove("hidden");
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.textContent = "Actualizar";
  }
}

refreshBtn.addEventListener("click", loadMonitorData);
stateFilterEl.addEventListener("change", loadMonitorData);
modeSelectEl.addEventListener("change", loadMonitorData);

loadMonitorData();
