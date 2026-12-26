const ANDES_CENTER = [8.59, -71.15];
const HAS_LEAFLET = typeof L !== "undefined";

let map = null;
let hotspotsLayer = null;
let windVectorsLayer = null;
let protectedLayer = null;
let stationsLayer = null;
let townsLayer = null;
let distanceLineLayer = null;
let hydroOverlayLayer = null;
let nearbyWaterwaysLayer = null;
let fieldFiresLayer = null;

const FIELD_FIRES_STORAGE_KEY = "pc_andes_field_fires_v1";
let fieldFiresCache = null;
const mapIncidentOverlay = document.getElementById("mapIncidentOverlay");
const overlayTitleEl = document.getElementById("overlayTitle");
const overlayBodyEl = document.getElementById("overlayBody");
const closeOverlayBtn = document.getElementById("closeOverlayBtn");

if (HAS_LEAFLET) {
  map = L.map("map", {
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

  const sentinel2Layer = L.tileLayer(
    "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg",
    {
      maxNativeZoom: 13,
      maxZoom: 17,
      attribution: "© EOX Sentinel-2 Cloudless (10m)",
    }
  );

  const gibsFallbackDate = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);

  const nasaTrueColorLayer = L.tileLayer(
    `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${gibsFallbackDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    {
      maxNativeZoom: 9,
      maxZoom: 14,
      attribution: `© NASA GIBS VIIRS 375m (${gibsFallbackDate})`,
    }
  );

  const nasaBurnScarLayer = L.tileLayer(
    `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1/default/${gibsFallbackDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    {
      maxNativeZoom: 9,
      maxZoom: 14,
      opacity: 0.55,
      attribution: `© NASA GIBS VIIRS IR 375m (${gibsFallbackDate})`,
    }
  );

  // Si la pasada diurna de hoy ya está disponible (> 3 KB), actualizar automáticamente a la fecha de hoy
  (async () => {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const probeUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${todayUtc}/GoogleMapsCompatible_Level9/8/121/77.jpg`;
    try {
      const r = await fetch(probeUrl);
      const blob = await r.blob();
      if (blob.size > 3500) {
        nasaTrueColorLayer.setUrl(
          `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${todayUtc}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`
        );
        nasaBurnScarLayer.setUrl(
          `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1/default/${todayUtc}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`
        );
      }
    } catch {
      // Mantiene fecha de ayer UTC que siempre está completa
    }
  })();

  const osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "© OpenStreetMap",
  });

  hydroOverlayLayer = L.tileLayer(
    "https://services.arcgisonline.com/arcgis/rest/services/Reference/World_Hydro_Reference_Overlay/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 18,
      opacity: 0.78,
      attribution: "© Esri Hydro Overlay",
    }
  );

  topoLayer.addTo(map);

  hotspotsLayer = L.layerGroup().addTo(map);
  windVectorsLayer = L.layerGroup().addTo(map);
  protectedLayer = L.layerGroup();
  stationsLayer = L.layerGroup().addTo(map);
  townsLayer = L.layerGroup().addTo(map);
  distanceLineLayer = L.layerGroup().addTo(map);
  nearbyWaterwaysLayer = L.layerGroup().addTo(map);
  fieldFiresLayer = L.layerGroup().addTo(map);

  L.control.layers(
    {
      "Topográfico (Relieve Andino)": topoLayer,
      "Satelital Alta Res. (Esri <1m)": satelliteLayer,
      "Satelital Sentinel-2 (10m)": sentinel2Layer,
      "Satelital Diaria (NASA 375m)": nasaTrueColorLayer,
      "Mapa Base (OSM)": osmLayer,
    },
    {
      "Focos de Calor": hotspotsLayer,
      "Incendios Reportados / Sofocados": fieldFiresLayer,
      "Vectores de Viento": windVectorsLayer,
      "Poblados Principales": townsLayer,
      "Ríos y Quebradas (Esri)": hydroOverlayLayer,
      "Cicatrices Quema (NASA IR)": nasaBurnScarLayer,
      "Estaciones Clima": stationsLayer,
      "Áreas Protegidas (Geocercas)": protectedLayer,
    },
    { position: "topright" }
  ).addTo(map);
}

const stateFilterEl = document.getElementById("stateFilter");
const modeSelectEl = document.getElementById("modeSelect");
const daysSelectEl = document.getElementById("daysSelect");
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

function buildWindPlumePolygon(lat, lon, windToDeg, windSpeedKmh, areaHa) {
  // Polígono asimétrico en forma de frente de fuego alargado en la dirección del viento
  const baseScaleKm = Math.max(0.45, Math.sqrt(areaHa / 100) * 0.85);
  const forwardKm = baseScaleKm * (1.2 + Math.min(windSpeedKmh, 45) / 22);
  const flankKm = baseScaleKm * 0.65;
  const backKm = baseScaleKm * 0.38;

  const points = [
    destinationPoint(lat, lon, (windToDeg + 180) % 360, backKm),
    destinationPoint(lat, lon, (windToDeg + 245) % 360, flankKm * 0.85),
    destinationPoint(lat, lon, (windToDeg + 305) % 360, flankKm * 1.15),
    destinationPoint(lat, lon, (windToDeg + 340) % 360, forwardKm * 0.92),
    destinationPoint(lat, lon, windToDeg, forwardKm),
    destinationPoint(lat, lon, (windToDeg + 20) % 360, forwardKm * 0.92),
    destinationPoint(lat, lon, (windToDeg + 55) % 360, flankKm * 1.15),
    destinationPoint(lat, lon, (windToDeg + 115) % 360, flankKm * 0.85),
  ];
  return points;
}

function convexHull(points) {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => (a[1] === b[1] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonAreaHectares(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lat1, lon1] = ring[i];
    const [lat2, lon2] = ring[(i + 1) % ring.length];
    area += toRad(lon2 - lon1) * (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  const sqMeters = Math.abs((area * R * R) / 2);
  return Math.round((sqMeters / 10000) * 10) / 10;
}

function estimateSinglePixelHectares(frp) {
  const val = Number(frp) || 10;
  if (val < 5) return 3.5;
  if (val < 12) return 6.8;
  if (val < 25) return 10.5;
  return VIIRS_PIXEL_HECTARES;
}

function deduplicateHotspots(items, minDistKm = 0.28) {
  const kept = [];
  for (const item of items) {
    const dup = kept.find((k) => haversineKm(k.lat, k.lon, item.lat, item.lon) <= minDistKm);
    if (dup) {
      if ((item.frp || 0) > (dup.frp || 0)) dup.frp = item.frp;
    } else {
      kept.push({ ...item });
    }
  }
  return kept;
}

function clusterHotspots(hotspots, maxDistKm = 4.5) {
  const visited = new Set();
  const clusters = [];
  for (let i = 0; i < hotspots.length; i++) {
    if (visited.has(i)) continue;
    const queue = [i];
    visited.add(i);
    const group = [];
    while (queue.length > 0) {
      const curr = queue.shift();
      group.push(hotspots[curr]);
      for (let j = 0; j < hotspots.length; j++) {
        if (visited.has(j)) continue;
        const d = haversineKm(hotspots[curr].lat, hotspots[curr].lon, hotspots[j].lat, hotspots[j].lon);
        if (d <= maxDistKm) {
          visited.add(j);
          queue.push(j);
        }
      }
    }
    clusters.push(group);
  }
  return clusters;
}

function renderMapLayers(data) {
  if (!HAS_LEAFLET || !map) return;
  hotspotsLayer.clearLayers();
  windVectorsLayer.clearLayers();
  protectedLayer.clearLayers();
  stationsLayer.clearLayers();
  townsLayer?.clearLayers();
  distanceLineLayer?.clearLayers();
  nearbyWaterwaysLayer?.clearLayers();

  for (const town of MAIN_TOWNS) {
    const tIcon = L.divIcon({
      className: "town-pin",
      html: `<div style="display:flex;align-items:center;gap:3px;white-space:nowrap;"><span style="width:7px;height:7px;border-radius:999px;background:#0c1e3e;border:1px solid #ffffff;display:inline-block;"></span><span style="font-size:10.5px;font-weight:700;color:#0c1e3e;text-shadow:0 0 3px #fff, 0 0 3px #fff;">${town.name}</span></div>`,
      iconSize: [0, 0],
      iconAnchor: [3, 3],
    });
    L.marker([town.lat, town.lon], { icon: tIcon, interactive: false }).addTo(townsLayer);
  }

  for (const area of data.protected_areas) {
    if (area.polygon) {
      L.polygon(area.polygon, {
        color: "#10b981",
        weight: 1.5,
        dashArray: "5, 5",
        opacity: 0.65,
        fillColor: "#10b981",
        fillOpacity: 0.06,
      })
        .bindTooltip(`${area.name} (${area.state})`)
        .addTo(protectedLayer);
    }
  }

  for (const st of data.stations) {
    const stIcon = L.divIcon({
      className: "station-pin",
      html: `<div style="width:10px;height:10px;background:#0ea5e9;border:1.5px solid #e2e8f0;transform:rotate(45deg);"></div>`,
      iconSize: [10, 10],
      iconAnchor: [5, 5],
    });
    L.marker([st.lat, st.lon], { icon: stIcon })
      .bindTooltip(
        `${st.name}: ${st.weather.temperature_c} °C | ${st.weather.humidity_pct}% HR | Viento ${st.weather.wind_speed_kmh} km/h`
      )
      .addTo(stationsLayer);
  }

  // Agrupar detecciones cercanas (<= 2.0 km) sin unir incendios distintos y sumar área real de celdas
  const clusters = clusterHotspots(data.hotspots, 2.0);
  const hotspotClusterMap = new Map();
  let exactTotalAreaHa = 0;

  for (const group of clusters) {
    const maxRisk = group.some((g) => g.risk.level === "Extremo")
      ? "Extremo"
      : group.some((g) => g.risk.level === "Alto")
      ? "Alto"
      : group.some((g) => g.risk.level === "Moderado")
      ? "Moderado"
      : "Bajo";
    const zoneColor = riskColor(maxRisk);

    let groupContour = null;
    const sumCellsHa = Number(group.reduce((s, g) => s + g.area_ha, 0).toFixed(1));
    let totalClusterHa = sumCellsHa;
    if (group.length >= 3) {
      const paddedPts = [];
      for (const pt of group) {
        for (const deg of [0, 60, 120, 180, 240, 300]) {
          paddedPts.push(destinationPoint(pt.lat, pt.lon, deg, 0.22));
        }
      }
      groupContour = convexHull(paddedPts);
      // Usar el menor entre el polígono geodésico y la suma de celdas para nunca inflar espacios vacíos
      const polyHa = polygonAreaHectares(groupContour);
      totalClusterHa = polyHa > 0 ? Math.min(sumCellsHa, polyHa) : sumCellsHa;
      const contourPoly = L.polygon(groupContour, {
        color: zoneColor,
        weight: 2.2,
        opacity: 0.95,
        fillColor: zoneColor,
        fillOpacity: 0.1,
      }).addTo(hotspotsLayer);

      contourPoly.bindTooltip(
        `Zona FIRMS (${group[0].state}): ${group.length} detecciones • ~${totalClusterHa} ha • Riesgo ${maxRisk}`
      );
      contourPoly.on("click", () =>
        showMapIncidentOverlay(group[0], totalClusterHa, group.length, groupContour, group.map((g) => g.id))
      );
    } else if (group.length === 2) {
      const paddedPts = [];
      for (const pt of group) {
        for (const deg of [0, 90, 180, 270]) {
          paddedPts.push(destinationPoint(pt.lat, pt.lon, deg, 0.2));
        }
      }
      groupContour = convexHull(paddedPts);
      totalClusterHa = Number(group.reduce((s, g) => s + g.area_ha, 0).toFixed(1));
      const contourPoly = L.polygon(groupContour, {
        color: zoneColor,
        weight: 2.0,
        opacity: 0.92,
        fillColor: zoneColor,
        fillOpacity: 0.1,
      }).addTo(hotspotsLayer);
      contourPoly.on("click", () =>
        showMapIncidentOverlay(group[0], totalClusterHa, group.length, groupContour, group.map((g) => g.id))
      );
    } else {
      // Foco aislado: contorno proporcional al área estimada por FRP
      const pt = group[0];
      totalClusterHa = pt.area_ha;
      const halfSideKm = Math.sqrt((totalClusterHa * 10000) / 2) / 1000;
      groupContour = [
        destinationPoint(pt.lat, pt.lon, 315, halfSideKm),
        destinationPoint(pt.lat, pt.lon, 45, halfSideKm),
        destinationPoint(pt.lat, pt.lon, 135, halfSideKm),
        destinationPoint(pt.lat, pt.lon, 225, halfSideKm),
      ];
      const cellPoly = L.polygon(groupContour, {
        color: zoneColor,
        weight: 1.8,
        opacity: 0.9,
        fillColor: zoneColor,
        fillOpacity: 0.1,
      }).addTo(hotspotsLayer);
      cellPoly.on("click", () => showMapIncidentOverlay(pt, pt.area_ha, 1, groupContour, [pt.id]));
    }

    exactTotalAreaHa += totalClusterHa;
    for (const pt of group) {
      hotspotClusterMap.set(pt.id, {
        areaHa: totalClusterHa,
        count: group.length,
        contour: groupContour,
        ids: group.map((g) => g.id),
      });
    }
  }
  const kpiAreaEl = document.getElementById("kpiArea");
  if (kpiAreaEl) {
    kpiAreaEl.textContent = `${exactTotalAreaHa.toFixed(1)} ha`;
  }
  if (lastMonitorData?.summary) {
    lastMonitorData.summary.total_affected_ha = Number(exactTotalAreaHa.toFixed(1));
  }

  data.hotspots.forEach((h, idx) => {
    const color = riskColor(h.risk.level);
    const clusterInfo = hotspotClusterMap.get(h.id) || {
      areaHa: h.area_ha,
      count: 1,
      contour: null,
      ids: [h.id],
    };

    // Punto exacto de detección FIRMS dentro del contorno de la zona
    const fireIcon = L.divIcon({
      className: "fire-diamond-icon",
      html: `<div style="width:7px;height:7px;background:${color};border:1px solid #fff;transform:rotate(45deg);"></div>`,
      iconSize: [7, 7],
      iconAnchor: [3, 3],
    });
    const marker = L.marker([h.lat, h.lon], { icon: fireIcon }).addTo(hotspotsLayer);
    marker.on("click", () =>
      showMapIncidentOverlay(h, clusterInfo.areaHa, clusterInfo.count, clusterInfo.contour, clusterInfo.ids)
    );

    if (h.risk.level === "Extremo" || h.risk.level === "Alto" || idx < 15) {
      drawWindVector(h.lat, h.lon, h.weather.wind_to_deg, h.weather.wind_speed_kmh);
    }
  });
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
        if (map) map.flyTo([h.lat, h.lon], 11, { duration: 0.7 });
        showMapIncidentOverlay(h, h.area_ha, 1);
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
  {
    name: "P.N. Sierra Nevada",
    state: "Mérida / Barinas",
    lat: 8.55,
    lon: -71.03,
    polygon: [
      [8.66, -71.16],
      [8.71, -70.96],
      [8.61, -70.82],
      [8.43, -70.86],
      [8.39, -71.07],
      [8.50, -71.19],
    ],
  },
  {
    name: "P.N. Sierra de La Culata",
    state: "Mérida / Trujillo",
    lat: 8.83,
    lon: -71.13,
    polygon: [
      [8.97, -71.23],
      [9.01, -71.01],
      [8.88, -70.91],
      [8.70, -71.00],
      [8.72, -71.24],
      [8.86, -71.31],
    ],
  },
  {
    name: "P.N. Chorro El Indio",
    state: "Táchira",
    lat: 7.75,
    lon: -72.12,
    polygon: [
      [7.83, -72.19],
      [7.84, -72.07],
      [7.73, -72.03],
      [7.66, -72.11],
      [7.71, -72.21],
    ],
  },
  {
    name: "P.N. El Tamá",
    state: "Táchira",
    lat: 7.45,
    lon: -72.35,
    polygon: [
      [7.59, -72.42],
      [7.56, -72.23],
      [7.39, -72.20],
      [7.31, -72.36],
      [7.42, -72.49],
    ],
  },
  {
    name: "P.N. Guaramacal",
    state: "Trujillo / Portuguesa",
    lat: 9.22,
    lon: -70.18,
    polygon: [
      [9.31, -70.25],
      [9.30, -70.09],
      [9.16, -70.07],
      [9.12, -70.20],
      [9.21, -70.29],
    ],
  },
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

const MAIN_TOWNS = [
  { name: "San Cristóbal", state: "Táchira", lat: 7.7669, lon: -72.225 },
  { name: "Táriba", state: "Táchira", lat: 7.8172, lon: -72.2247 },
  { name: "Palmira", state: "Táchira", lat: 7.855, lon: -72.225 },
  { name: "Cordero", state: "Táchira", lat: 7.8833, lon: -72.1833 },
  { name: "Lobatera", state: "Táchira", lat: 7.9269, lon: -72.2442 },
  { name: "Michelena", state: "Táchira", lat: 7.9511, lon: -72.2419 },
  { name: "Capacho", state: "Táchira", lat: 7.8261, lon: -72.3094 },
  { name: "Rubio", state: "Táchira", lat: 7.7014, lon: -72.3558 },
  { name: "San Antonio del Táchira", state: "Táchira", lat: 7.8144, lon: -72.4431 },
  { name: "Ureña", state: "Táchira", lat: 7.9167, lon: -72.4417 },
  { name: "San Juan de Colón", state: "Táchira", lat: 8.0319, lon: -72.2606 },
  { name: "La Fría", state: "Táchira", lat: 8.2153, lon: -72.2489 },
  { name: "Coloncito", state: "Táchira", lat: 8.3347, lon: -72.0789 },
  { name: "La Grita", state: "Táchira", lat: 8.1333, lon: -71.9833 },
  { name: "Seboruco", state: "Táchira", lat: 8.1467, lon: -72.0717 },
  { name: "Pregonero", state: "Táchira", lat: 8.0211, lon: -71.7636 },
  { name: "El Piñal", state: "Táchira", lat: 7.5297, lon: -71.9547 },
  { name: "Santa Ana del Táchira", state: "Táchira", lat: 7.6431, lon: -72.2756 },
  { name: "Mérida", state: "Mérida", lat: 8.5897, lon: -71.1561 },
  { name: "Ejido", state: "Mérida", lat: 8.5469, lon: -71.2408 },
  { name: "El Vigía", state: "Mérida", lat: 8.6137, lon: -71.6528 },
  { name: "Tovar", state: "Mérida", lat: 8.3303, lon: -71.7519 },
  { name: "Lagunillas", state: "Mérida", lat: 8.5042, lon: -71.3886 },
  { name: "Mucuchíes", state: "Mérida", lat: 8.7492, lon: -70.9189 },
  { name: "Timotes", state: "Mérida", lat: 8.9833, lon: -70.7333 },
  { name: "Valera", state: "Trujillo", lat: 9.3178, lon: -70.6036 },
  { name: "Trujillo", state: "Trujillo", lat: 9.3667, lon: -70.4369 },
  { name: "Boconó", state: "Trujillo", lat: 9.2533, lon: -70.2519 },
  { name: "Sabana de Mendoza", state: "Trujillo", lat: 9.4361, lon: -70.7722 },
  { name: "Carache", state: "Trujillo", lat: 9.6333, lon: -70.2333 },
];

const ANDEAN_BASINS = [
  { name: "Cuenca del Río Táchira", system: "Vertiente Lago de Maracaibo / Catatumbo", lat: 7.82, lon: -72.43 },
  { name: "Cuenca del Río Torbes", system: "Vertiente Orinoco (Apure)", lat: 7.77, lon: -72.21 },
  { name: "Cuenca del Río Quinimarí", system: "Vertiente Orinoco (Apure)", lat: 7.56, lon: -72.25 },
  { name: "Cuenca del Río Uribante", system: "Vertiente Orinoco (Apure)", lat: 7.88, lon: -71.85 },
  { name: "Cuenca del Río Grita / Escalante", system: "Vertiente Lago de Maracaibo", lat: 8.15, lon: -72.18 },
  { name: "Cuenca del Río Chama", system: "Vertiente Lago de Maracaibo", lat: 8.58, lon: -71.32 },
  { name: "Cuenca del Río Mocotíes", system: "Vertiente Lago de Maracaibo", lat: 8.35, lon: -71.72 },
  { name: "Cuenca del Río Motatán", system: "Vertiente Lago de Maracaibo", lat: 9.25, lon: -70.62 },
  { name: "Cuenca del Río Boconó", system: "Vertiente Orinoco (Portuguesa)", lat: 9.22, lon: -70.24 },
];

function inferAndeanBasin(lat, lon) {
  let closest = ANDEAN_BASINS[0];
  let best = Infinity;
  for (const b of ANDEAN_BASINS) {
    const d = haversineKm(lat, lon, b.lat, b.lon);
    if (d < best) {
      best = d;
      closest = b;
    }
  }
  return closest;
}

const waterwaysCache = new Map();

async function fetchNearbyWaterways(lat, lon, radiusM = 4000) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  if (waterwaysCache.has(key)) return waterwaysCache.get(key);

  const query = `[out:json][timeout:8];(way["waterway"~"^(river|stream)$"]["name"](around:${radiusM},${lat},${lon}););out geom;`;
  try {
    const resp = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: `data=${encodeURIComponent(query)}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    if (!resp.ok) throw new Error("Overpass error");
    const json = await resp.json();
    const byName = new Map();
    for (const el of json.elements || []) {
      const name = el.tags?.name;
      if (!name || !Array.isArray(el.geometry)) continue;
      const coords = el.geometry.map((g) => [g.lat, g.lon]);
      if (!byName.has(name)) {
        byName.set(name, {
          name,
          type: el.tags?.waterway === "river" ? "Río" : "Quebrada/Arroyo",
          paths: [coords],
        });
      } else {
        byName.get(name).paths.push(coords);
      }
    }
    const list = Array.from(byName.values()).slice(0, 8);
    waterwaysCache.set(key, list);
    return list;
  } catch {
    return [];
  }
}

function nearestMainTowns(lat, lon, count = 3) {
  const sorted = MAIN_TOWNS.map((town) => ({
    ...town,
    distance_km: Math.round(haversineKm(lat, lon, town.lat, town.lon) * 10) / 10,
  })).sort((a, b) => a.distance_km - b.distance_km);

  const top = sorted.slice(0, count);
  if (count >= 1 && !top.some((t) => t.state === "Táchira")) {
    const closestTachira = sorted.find((t) => t.state === "Táchira");
    if (closestTachira) {
      top[top.length - 1] = closestTachira;
    }
  }
  return top;
}

function nearestMainTown(lat, lon) {
  return nearestMainTowns(lat, lon, 1)[0];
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

const weatherGridCache = new Map();

async function fetchOpenMeteoClient(lat, lon) {
  const gridKey = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  if (weatherGridCache.has(gridKey)) {
    return weatherGridCache.get(gridKey);
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m&timezone=America/Caracas`;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error("weather error");
    const json = await r.json();
    const cur = json.current || {};
    const windFrom = Number(cur.wind_direction_10m ?? 65);
    const windTo = (windFrom + 180) % 360;
    const result = {
      temperature_c: Math.round(Number(cur.temperature_2m ?? 24) * 10) / 10,
      humidity_pct: Math.round(Number(cur.relative_humidity_2m ?? 50)),
      wind_speed_kmh: Math.round(Number(cur.wind_speed_10m ?? 14) * 10) / 10,
      wind_from_deg: Math.round(windFrom * 10) / 10,
      wind_to_deg: Math.round(windTo * 10) / 10,
      wind_from_cardinal: windCardinal(windFrom),
      wind_to_cardinal: windCardinal(windTo),
      weather_source: "Open-Meteo (Tiempo real)",
    };
    weatherGridCache.set(gridKey, result);
    return result;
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

let excludedHotspotIds = new Set();
let lastMonitorData = null;

function isInsideColombiaBorder(lat, lon) {
  // Frontera aproximada Táchira (Venezuela) / Norte de Santander (Colombia)
  // Al oeste de esta polilínea fronteriza pertenece a Colombia (Cúcuta, Villa del Rosario, Puerto Santander, Chinácota, Pamplona)
  const borderCurve = [
    [7.30, -72.38],
    [7.45, -72.43],
    [7.60, -72.45],
    [7.78, -72.455],
    [7.85, -72.445],
    [7.93, -72.45],
    [8.08, -72.42],
    [8.24, -72.39],
    [8.38, -72.38],
    [8.65, -72.48],
    [9.20, -72.55],
  ];
  if (lat <= borderCurve[0][0]) return lon < borderCurve[0][1];
  if (lat >= borderCurve[borderCurve.length - 1][0]) return lon < borderCurve[borderCurve.length - 1][1];
  for (let i = 0; i < borderCurve.length - 1; i++) {
    const [lat1, lon1] = borderCurve[i];
    const [lat2, lon2] = borderCurve[i + 1];
    if (lat >= lat1 && lat <= lat2) {
      const t = (lat - lat1) / (lat2 - lat1 || 1);
      const borderLon = lon1 + t * (lon2 - lon1);
      return lon < borderLon;
    }
  }
  return false;
}

function inferState(lat, lon) {
  if (isInsideColombiaBorder(lat, lon)) return "Colombia (Norte de Santander)";
  // Delimitación de la Zona Andina (Táchira, Mérida, Trujillo) vs piedemonte/llanos
  if (lat < 8.15 && lon <= -71.45) return "Táchira";
  if (lat < 8.15 && lon > -71.45) return "Barinas / Apure";
  if (lat >= 8.15 && lat <= 9.05 && lon <= -71.85) return "Zulia / Sur del Lago";
  if (lat > 9.05 && lon <= -71.0) return "Zulia / Trujillo";
  if (lat >= 8.88 && lon > -71.0) return "Trujillo";
  if (lat >= 8.15 && lon > -70.65) return "Barinas";
  return "Mérida";
}

async function fetchFirmsClient(mapKey, days = 1, limit = 80) {
  const sources = ["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "VIIRS_SNPP_NRT"];
  const allItems = [];
  let anySuccess = false;
  let lastError = "";

  await Promise.all(
    sources.map(async (src) => {
      const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(mapKey)}/${src}/-72.55,7.35,-70.00,9.95/${days}`;
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const text = (await resp.text()).trim();
        if (!text || text.startsWith("Invalid") || text.startsWith("Error")) {
          throw new Error(text.slice(0, 100) || "Respuesta inválida de FIRMS");
        }
        anySuccess = true;
        const lines = text.split(/\r?\n/);
        if (lines.length < 2) return;
        const headers = lines[0].split(",");
        const idx = (name) => headers.indexOf(name);
        for (let i = 1; i < lines.length; i++) {
          if (!lines[i].trim()) continue;
          const cols = lines[i].split(",");
          const lat = parseFloat(cols[idx("latitude")]);
          const lon = parseFloat(cols[idx("longitude")]);
          if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
          const frp = parseFloat(cols[idx("frp")] || "10") || 10;
          const acqDate = cols[idx("acq_date")] || "";
          const acqTime = (cols[idx("acq_time")] || "").padStart(4, "0");
          allItems.push({
            id: `firms-${src}-${i}`,
            lat,
            lon,
            state: inferState(lat, lon),
            zone: `Detección ${src.replace("_NRT", "")} (${lat.toFixed(3)}, ${lon.toFixed(3)})`,
            brightness: parseFloat(cols[idx("bright_ti4")] || "320") || 320,
            frp: Math.round(frp * 10) / 10,
            confidence: cols[idx("confidence")] || "nominal",
            satellite: cols[idx("satellite")] || src.replace("_NRT", ""),
            acq_date: acqDate,
            acq_datetime: `${acqDate} ${acqTime.slice(0, 2)}:${acqTime.slice(2)} UTC`.trim(),
            sort_key: `${acqDate}${acqTime}`,
            cluster_pixels: 1,
          });
        }
      } catch (err) {
        lastError = err.message;
      }
    })
  );

  if (!anySuccess) {
    throw new Error(lastError || "Error consultando NASA FIRMS");
  }

  // Deduplicar focos solapados entre satélites (<= 280 m) y ordenar por más reciente
  allItems.sort((a, b) => b.sort_key.localeCompare(a.sort_key));
  const deduped = deduplicateHotspots(allItems, 0.28);
  return limit > 0 ? deduped.slice(0, limit) : deduped;
}

async function buildStaticMonitorData(mode, firmsKey, stateFilter) {
  let sourceMode = "simulation";
  let warning = null;
  let rawHotspots = SIMULATED_HOTSPOTS.map((h) => ({ ...h }));

  const days = parseInt(daysSelectEl?.value || "1", 10);
  if ((mode === "auto" || mode === "firms") && firmsKey) {
    try {
      rawHotspots = await fetchFirmsClient(firmsKey, days, 80);
      sourceMode = "firms";
    } catch (err) {
      warning = `No se pudo consultar NASA FIRMS (${err.message}). Mostrando simulación andina.`;
    }
  } else if (mode === "firms" && !firmsKey) {
    warning = "Se solicitó modo satélite real pero falta FIRMS MAP_KEY. Mostrando simulación andina.";
  }

  if (stateFilter !== "all") {
    rawHotspots = rawHotspots.filter((h) => h.state.toLowerCase().includes(stateFilter.toLowerCase()));
  } else {
    // Por defecto mostrar focos de los 3 estados andinos (Táchira, Mérida, Trujillo), excluyendo Colombia
    rawHotspots = rawHotspots.filter((h) =>
      ["Táchira", "Mérida", "Trujillo"].some((s) => h.state.includes(s))
    );
  }
  rawHotspots = rawHotspots.filter((h) => !excludedHotspotIds.has(h.id));

  const enrichedHotspots = await Promise.all(
    rawHotspots.map(async (h) => {
      const weather = await fetchOpenMeteoClient(h.lat, h.lon);
      const risk = computeFireRisk(weather.temperature_c, weather.humidity_pct, weather.wind_speed_kmh, h.frp);
      const areaHa =
        h.cluster_pixels && h.cluster_pixels > 1
          ? Math.round(h.cluster_pixels * VIIRS_PIXEL_HECTARES * 10) / 10
          : estimateSinglePixelHectares(h.frp);
      const radiusM = Math.round(Math.sqrt((areaHa * 10000) / Math.PI) * 10) / 10;
      return {
        ...h,
        area_ha: areaHa,
        affected_radius_m: radiusM,
        weather,
        risk,
        nearest_protected: nearestProtectedArea(h.lat, h.lon),
        nearest_town: nearestMainTown(h.lat, h.lon),
        nearest_towns: nearestMainTowns(h.lat, h.lon, 3),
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
    const isGitHubPages = window.location.hostname.endsWith("github.io");
    if (isGitHubPages) {
      data = await buildStaticMonitorData(modeSelectEl.value, key, stateFilterEl.value);
    } else {
      try {
        const resp = await fetch(`./api/monitor?${params.toString()}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        data = await resp.json();
      } catch {
        data = await buildStaticMonitorData(modeSelectEl.value, key, stateFilterEl.value);
      }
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

    lastMonitorData = data;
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
daysSelectEl?.addEventListener("change", loadMonitorData);

loadMonitorData();


// ==========================================
// MÓDULO DE RESPUESTA A EVENTOS (COMANDO)
// ==========================================
const STORAGE_KEY = "pc_andes_event_responses_v1";

const FIREBASE_CONFIG = {
  projectId: "pc-andes-incendios",
  appId: "1:709367569733:web:79d9f0432a8b371c48722c",
  storageBucket: "pc-andes-incendios.firebasestorage.app",
  apiKey: "AIzaSyBWcYNbXKWAo8ZTLOMSZDdBOndyjOAKXO0",
  authDomain: "pc-andes-incendios.firebaseapp.com",
  messagingSenderId: "709367569733",
};

let firestoreDb = null;
let firestoreEventsCache = null;

if (typeof firebase !== "undefined") {
  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    firestoreDb = firebase.firestore();
  } catch {
    firestoreDb = null;
  }
}

const DEFAULT_RESPONSE_EVENTS = [];

const MUNICIPALITIES_BY_STATE = {
  Táchira: [
    "San Cristóbal", "Cárdenas", "Junín", "Torbes", "Guásimos", "Andrés Bello",
    "Libertad", "Independencia", "Bolívar", "Pedro María Ureña", "Ayacucho",
    "García de Hevia", "Jáuregui", "Uribante", "Córdoba", "Fernández Feo",
    "Sucre", "Seboruco", "Michelena", "Lobatera", "Panamericano", "Otro",
  ],
  Mérida: [
    "Libertador", "Campo Elías", "Alberto Adriani", "Sucre", "Santos Marquina",
    "Rangel", "Tovar", "Zea", "Antonio Pinto Salinas", "Miranda", "Pueblo Llano",
    "Cardenal Quintero", "Andrés Bello", "Obispo Ramos de Lora", "Caracciolo Parra Olmedo",
    "Tulio Febres Cordero", "Arzobispo Chacón", "Guaraque", "Otro",
  ],
  Trujillo: [
    "Trujillo", "Valera", "Boconó", "Carvajal", "Escuque", "Pampán", "Pampanito",
    "Rafael Rangel", "Motatán", "Urdaneta", "Carache", "Candelaria", "Miranda",
    "Sucre", "Monte Carmelo", "Bolívar", "Juan Vicente Campo Elías", "Otro",
  ],
};

function loadResponseEvents() {
  if (Array.isArray(firestoreEventsCache)) {
    return firestoreEventsCache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((ev) => ev.id !== "resp-1" && ev.id !== "resp-2") : [];
  } catch {
    return [];
  }
}

function saveResponseEvents(events) {
  firestoreEventsCache = events;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch {
    // Ignorar si el navegador bloquea localStorage
  }
}

async function upsertEventInCloud(ev) {
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection("event_responses").doc(ev.id).set(ev);
  } catch (err) {
    console.error("Error guardando en Firestore:", err);
    if (statusBanner) {
      statusBanner.textContent = `No se pudo sincronizar con la nube (${err.code || err.message}). Verifica conexión o reglas de Firestore.`;
      statusBanner.classList.remove("hidden");
    }
  }
}

async function deleteEventInCloud(eventId) {
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection("event_responses").doc(eventId).delete();
  } catch (err) {
    console.error("Error eliminando en Firestore:", err);
  }
}

function initFirestoreSync() {
  if (!firestoreDb) return;
  firestoreDb
    .collection("event_responses")
    .onSnapshot(
      (snapshot) => {
        if (snapshot.empty) {
          firestoreEventsCache = [];
        } else {
          const items = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          items.sort((a, b) => String(b.activationTime || "").localeCompare(String(a.activationTime || "")));
          firestoreEventsCache = items;
        }
        saveResponseEvents(firestoreEventsCache);
        renderResponseModule();
      },
      () => {
        // Si Firestore aún no está habilitado o sin red, usa caché local
      }
    );
}

function calcResponseMinutes(activationIso, arrivalIso) {
  const start = new Date(activationIso).getTime();
  const end = new Date(arrivalIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / 60000);
}

function calcEventWorkHours(ev) {
  const start = new Date(ev.activationTime).getTime();
  if (Number.isNaN(start)) return 1;
  const end = ev.closingTime ? new Date(ev.closingTime).getTime() : Date.now();
  if (Number.isNaN(end) || end <= start) return 1;
  const rawHours = (end - start) / 3600000;
  const maxCapHours = Math.max(1, (ev.dailyProgress?.length || 1) * 12);
  return Math.max(0.5, Math.min(rawHours, maxCapHours));
}

function calcManHours(ev) {
  const fighters = Number(ev.fighters) || 0;
  const hours = calcEventWorkHours(ev);
  return Math.round(fighters * hours * 10) / 10;
}

function formatDuration(mins) {
  if (mins === null) return "--";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function formatDateTimeShort(iso) {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("es-VE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

const respStateSelect = document.getElementById("respState");
const respMunicipalitySelect = document.getElementById("respMunicipality");
const respTodayDateInput = document.getElementById("respTodayDate");
const responseForm = document.getElementById("responseForm");
const responseFormTitle = document.getElementById("responseFormTitle");
const saveResponseBtn = document.getElementById("saveResponseBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const responseListEl = document.getElementById("responseList");
const exportCsvBtn = document.getElementById("exportCsvBtn");
let editingEventId = null;
let linkedHotspot = null;
const linkedHotspotBadge = document.getElementById("linkedHotspotBadge");

function populateMunicipalities(stateName) {
  if (!respMunicipalitySelect) return;
  const list = MUNICIPALITIES_BY_STATE[stateName] || ["Otro"];
  respMunicipalitySelect.replaceChildren();
  for (const mun of list) {
    const opt = document.createElement("option");
    opt.value = mun;
    opt.textContent = mun;
    respMunicipalitySelect.appendChild(opt);
  }
}

if (respStateSelect) {
  populateMunicipalities(respStateSelect.value);
  respStateSelect.addEventListener("change", () => populateMunicipalities(respStateSelect.value));
}

function getLocalIsoNow() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function setDefaultFormDates() {
  const localIso = getLocalIsoNow();
  const todayStr = localIso.slice(0, 10);
  if (respTodayDateInput) respTodayDateInput.value = todayStr;
  const actInput = document.getElementById("respActivationTime");
  const depInput = document.getElementById("respDepartureTime");
  const arrInput = document.getElementById("respArrivalTime");
  const closeInput = document.getElementById("respClosingTime");
  if (actInput && !actInput.value) actInput.value = localIso;
  if (depInput && !depInput.value) depInput.value = localIso;
  if (arrInput) arrInput.value = "";
  if (closeInput) closeInput.value = "";
}

function renderResponseModule() {
  const events = loadResponseEvents();

  let totalFighters = 0;
  let totalHectares = 0;
  let totalManHours = 0;
  const responseMins = [];

  for (const ev of events) {
    totalFighters += Number(ev.fighters) || 0;
    totalManHours += calcManHours(ev);
    for (const d of ev.dailyProgress || []) {
      totalHectares += Number(d.hectares) || 0;
    }
    const mins = calcResponseMinutes(ev.activationTime, ev.arrivalTime);
    if (mins !== null) responseMins.push(mins);
  }

  const avgMins =
    responseMins.length > 0
      ? Math.round(responseMins.reduce((a, b) => a + b, 0) / responseMins.length)
      : null;

  document.getElementById("respTotalEvents").textContent = String(events.length);
  document.getElementById("respTotalFighters").textContent = String(totalFighters);
  document.getElementById("respTotalHectares").textContent = `${totalHectares.toFixed(1)} ha`;
  document.getElementById("respAvgTime").textContent = formatDuration(avgMins);
  const manHoursEl = document.getElementById("respTotalManHours");
  if (manHoursEl) manHoursEl.textContent = `${totalManHours.toFixed(1)} h-h`;

  responseListEl.replaceChildren();
  if (typeof renderFieldFiresOnMap === "function") {
    renderFieldFiresOnMap();
  }

  for (const ev of events) {
    const card = document.createElement("article");
    card.className = "event-card";

    const evTotalHa = (ev.dailyProgress || []).reduce(
      (sum, d) => sum + (Number(d.hectares) || 0),
      0
    );
    const respDur = formatDuration(calcResponseMinutes(ev.activationTime, ev.arrivalTime));

    const top = document.createElement("div");
    top.className = "event-top";

    const titleWrap = document.createElement("div");
    const titleEl = document.createElement("div");
    titleEl.className = "event-title";
    const locLabel = [ev.state, ev.municipality ? `Mun. ${ev.municipality}` : "", ev.parish ? `Parr. ${ev.parish}` : ""]
      .filter(Boolean)
      .join(" • ");
    titleEl.textContent = `${ev.eventName} (${locLabel})`;
    const subEl = document.createElement("div");
    subEl.className = "kpi-sub";
    subEl.textContent = `Total combatido: ${evTotalHa.toFixed(1)} ha • Tiempo de respuesta: ${respDur}`;
    titleWrap.append(titleEl, subEl);

    const actionsWrap = document.createElement("div");
    actionsWrap.style.display = "flex";
    actionsWrap.style.gap = "0.35rem";

    const addDayBtn = document.createElement("button");
    addDayBtn.type = "button";
    addDayBtn.className = "btn-small";
    addDayBtn.textContent = "+ Día";
    addDayBtn.addEventListener("click", () => {
      const dateStr = prompt("Fecha del combate (AAAA-MM-DD):", new Date().toISOString().slice(0, 10));
      if (!dateStr) return;
      const haStr = prompt("Superficie combatida ese día (hectáreas):", "5.0");
      const haNum = parseFloat(haStr);
      if (Number.isNaN(haNum) || haNum < 0) return;
      const noteStr = prompt("Observación / sector trabajado:", "Control y liquidación") || "";

      const updated = loadResponseEvents().map((item) =>
        item.id === ev.id
          ? {
              ...item,
              dailyProgress: [...(item.dailyProgress || []), { date: dateStr, hectares: haNum, note: noteStr }],
            }
          : item
      );
      saveResponseEvents(updated);
      const updatedItem = updated.find((item) => item.id === ev.id);
      if (updatedItem) upsertEventInCloud(updatedItem);
      renderResponseModule();
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-small";
    editBtn.textContent = "Editar";
    editBtn.addEventListener("click", () => startEditResponse(ev));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-remove";
    delBtn.textContent = "Eliminar";
    delBtn.addEventListener("click", () => {
      const updated = loadResponseEvents().filter((item) => item.id !== ev.id);
      saveResponseEvents(updated);
      deleteEventInCloud(ev.id);
      if (editingEventId === ev.id) resetEditMode();
      renderResponseModule();
    });

    actionsWrap.append(addDayBtn, editBtn, delBtn);
    top.append(titleWrap, actionsWrap);

    const evManHours = calcManHours(ev);
    const evWorkHours = calcEventWorkHours(ev).toFixed(1);
    const meta = document.createElement("div");
    meta.className = "event-meta";
    const metaItems = [
      `Activación: ${formatDateTimeShort(ev.activationTime)}`,
      ev.departureTime ? `Salida: ${formatDateTimeShort(ev.departureTime)}` : null,
      ev.arrivalTime ? `Llegada: ${formatDateTimeShort(ev.arrivalTime)}` : "Estado: En tránsito / sin llegada",
      ev.closingTime ? `Culminación: ${formatDateTimeShort(ev.closingTime)}` : null,
      `Combatientes: ${ev.fighters} (${evWorkHours}h → ${evManHours.toFixed(1)} h-h)`,
      `Unidades: ${ev.units}`,
    ].filter(Boolean);
    for (const m of metaItems) {
      const span = document.createElement("span");
      span.textContent = m;
      meta.appendChild(span);
    }

    const orgsDiv = document.createElement("div");
    orgsDiv.className = "org-tags";
    for (const org of ev.organisms || []) {
      const tag = document.createElement("span");
      tag.className = "org-tag";
      tag.textContent = org;
      orgsDiv.appendChild(tag);
    }

    const table = document.createElement("table");
    table.className = "daily-table";
    const thead = document.createElement("thead");
    thead.innerHTML = "<tr><th>Día / Fecha</th><th>Superficie Combatida</th><th>Observación</th></tr>";
    const tbody = document.createElement("tbody");

    (ev.dailyProgress || []).forEach((d, idx) => {
      const tr = document.createElement("tr");
      const tdDay = document.createElement("td");
      tdDay.textContent = `Día ${idx + 1} (${d.date})`;
      const tdHa = document.createElement("td");
      tdHa.textContent = `${Number(d.hectares).toFixed(1)} ha`;
      const tdNote = document.createElement("td");
      tdNote.textContent = d.note || "-";
      tr.append(tdDay, tdHa, tdNote);
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    const tableWrap = document.createElement("div");
    tableWrap.className = "daily-table-wrap";
    tableWrap.appendChild(table);
    card.append(top, meta, orgsDiv, tableWrap);
    responseListEl.appendChild(card);
  }
}

function resetEditMode() {
  editingEventId = null;
  linkedHotspot = null;
  linkedHotspotBadge?.classList.add("hidden");
  if (responseFormTitle) responseFormTitle.textContent = "Reporte Rápido de Despliegue";
  if (saveResponseBtn) saveResponseBtn.textContent = "Guardar Despliegue";
  cancelEditBtn?.classList.add("hidden");
  responseForm.reset();
  populateMunicipalities(document.getElementById("respState").value);
  setDefaultFormDates();
}

function startEditResponse(ev) {
  editingEventId = ev.id;
  if (responseFormTitle) responseFormTitle.textContent = "Editando Despliegue";
  if (saveResponseBtn) saveResponseBtn.textContent = "Actualizar Despliegue";
  cancelEditBtn?.classList.remove("hidden");

  document.getElementById("respState").value = ev.state || "Táchira";
  populateMunicipalities(ev.state || "Táchira");
  if (ev.municipality) {
    document.getElementById("respMunicipality").value = ev.municipality;
  }
  document.getElementById("respParish").value = ev.parish || "";
  document.getElementById("respEventName").value = ev.eventName || "";
  document.getElementById("respActivationTime").value = ev.activationTime || "";
  const depInput = document.getElementById("respDepartureTime");
  if (depInput) depInput.value = ev.departureTime || "";
  document.getElementById("respArrivalTime").value = ev.arrivalTime || "";
  const closeInput = document.getElementById("respClosingTime");
  if (closeInput) closeInput.value = ev.closingTime || "";
  document.getElementById("respFighters").value = ev.fighters || 1;
  document.getElementById("respUnits").value = ev.units || "";

  const firstDay = (ev.dailyProgress && ev.dailyProgress[0]) || null;
  if (firstDay) {
    document.getElementById("respTodayHa").value = firstDay.hectares ?? 0;
    document.getElementById("respTodayDate").value = firstDay.date || new Date().toISOString().slice(0, 10);
  }

  const orgs = new Set(ev.organisms || []);
  const knownVals = new Set();
  document.querySelectorAll("#respOrgsGroup input[type='checkbox']").forEach((cb) => {
    cb.checked = orgs.has(cb.value);
    knownVals.add(cb.value);
  });
  const extras = (ev.organisms || []).filter((o) => !knownVals.has(o));
  const otherInput = document.getElementById("respOtherOrg");
  if (otherInput) otherInput.value = extras.join(", ");

  responseForm.scrollIntoView({ behavior: "smooth" });
}

cancelEditBtn?.addEventListener("click", resetEditMode);

responseForm.addEventListener("submit", (e) => {
  e.preventDefault();

  const checkedOrgs = Array.from(
    document.querySelectorAll("#respOrgsGroup input[type='checkbox']:checked")
  ).map((el) => el.value);
  const otherOrg = document.getElementById("respOtherOrg")?.value.trim();
  if (otherOrg) checkedOrgs.push(otherOrg);

  const todayHa = parseFloat(document.getElementById("respTodayHa").value) || 0;
  const todayDate = document.getElementById("respTodayDate").value || new Date().toISOString().slice(0, 10);
  const selectedState = document.getElementById("respState").value;

  const departureTime = document.getElementById("respDepartureTime")?.value || "";
  const arrivalTime = document.getElementById("respArrivalTime")?.value || "";
  const closingTime = document.getElementById("respClosingTime")?.value || "";

  const current = loadResponseEvents();
  if (editingEventId) {
    const existing = current.find((item) => item.id === editingEventId);
    const prevDaily = existing && Array.isArray(existing.dailyProgress) ? [...existing.dailyProgress] : [];
    if (prevDaily.length > 0) {
      prevDaily[0] = { ...prevDaily[0], date: todayDate, hectares: todayHa };
    } else {
      prevDaily.push({ date: todayDate, hectares: todayHa, note: "Despliegue inicial" });
    }
    const updatedEvent = {
      id: editingEventId,
      eventName: document.getElementById("respEventName").value.trim(),
      state: selectedState,
      municipality: document.getElementById("respMunicipality").value,
      parish: document.getElementById("respParish").value.trim(),
      activationTime: document.getElementById("respActivationTime").value,
      ...(departureTime ? { departureTime } : {}),
      ...(arrivalTime ? { arrivalTime } : {}),
      ...(closingTime ? { closingTime } : {}),
      fighters: parseInt(document.getElementById("respFighters").value, 10) || 1,
      units: document.getElementById("respUnits").value.trim(),
      organisms: checkedOrgs,
      dailyProgress: prevDaily,
      ...(existing?.hotspotId ? { hotspotId: existing.hotspotId } : {}),
      ...(typeof existing?.hotspotLat === "number" ? { hotspotLat: existing.hotspotLat, hotspotLon: existing.hotspotLon } : {}),
    };
    const updatedList = current.map((item) => (item.id === editingEventId ? updatedEvent : item));
    saveResponseEvents(updatedList);
    upsertEventInCloud(updatedEvent);
    resetEditMode();
  } else {
    const newEvent = {
      id: `resp-${Date.now()}`,
      eventName: document.getElementById("respEventName").value.trim(),
      state: selectedState,
      municipality: document.getElementById("respMunicipality").value,
      parish: document.getElementById("respParish").value.trim(),
      activationTime: document.getElementById("respActivationTime").value,
      ...(departureTime ? { departureTime } : {}),
      ...(arrivalTime ? { arrivalTime } : {}),
      ...(closingTime ? { closingTime } : {}),
      fighters: parseInt(document.getElementById("respFighters").value, 10) || 1,
      units: document.getElementById("respUnits").value.trim(),
      organisms: checkedOrgs,
      dailyProgress: [{ date: todayDate, hectares: todayHa, note: "Despliegue inicial" }],
      ...(linkedHotspot ? { hotspotId: linkedHotspot.id, hotspotLat: linkedHotspot.lat, hotspotLon: linkedHotspot.lon } : {}),
    };
    saveResponseEvents([newEvent, ...current]);
    upsertEventInCloud(newEvent);
    linkedHotspot = null;
    linkedHotspotBadge?.classList.add("hidden");
    responseForm.reset();
    populateMunicipalities(selectedState);
    document.getElementById("respState").value = selectedState;
    setDefaultFormDates();
  }

  renderResponseModule();
});

exportCsvBtn.addEventListener("click", () => {
  const events = loadResponseEvents();
  const rows = [
    ["Evento", "Estado", "Municipio", "Parroquia", "Hora Activacion", "Hora Llegada", "Hora Culminacion", "Combatientes", "Horas-Hombre", "Organismos", "Unidades", "Fecha Dia", "Superficie Combatida (ha)", "Observacion"],
  ];
  for (const ev of events) {
    const orgs = (ev.organisms || []).join("; ");
    const manHours = calcManHours(ev).toFixed(1);
    for (const d of ev.dailyProgress || []) {
      rows.push([
        ev.eventName,
        ev.state,
        ev.municipality || "",
        ev.parish || "",
        ev.activationTime,
        ev.arrivalTime,
        ev.closingTime || "",
        ev.fighters,
        manHours,
        orgs,
        ev.units,
        d.date,
        d.hectares,
        d.note || "",
      ]);
    }
  }
  const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "respuesta-eventos-pc-andes.csv";
  a.click();
  URL.revokeObjectURL(url);
});

setDefaultFormDates();
renderResponseModule();
initFirestoreSync();

// Ventana flotante en esquina del mapa al seleccionar un área de incendio
if (closeOverlayBtn && mapIncidentOverlay) {
  closeOverlayBtn.addEventListener("click", () => {
    mapIncidentOverlay.classList.add("hidden");
    distanceLineLayer?.clearLayers();
    nearbyWaterwaysLayer?.clearLayers();
  });
}

async function showMapIncidentOverlay(hotspot, areaHa, pixelCount, contourPoints = null, clusterIds = null) {
  if (!mapIncidentOverlay || !overlayTitleEl || !overlayBodyEl) return;

  const basinInfo = inferAndeanBasin(hotspot.lat, hotspot.lon);
  const topTowns = hotspot.nearest_towns || nearestMainTowns(hotspot.lat, hotspot.lon, 3);
  if (HAS_LEAFLET && map && distanceLineLayer) {
    distanceLineLayer.clearLayers();
    nearbyWaterwaysLayer?.clearLayers();
    const lineColors = ["#0c1e3e", "#1e3a8a", "#0f172a"];
    topTowns.forEach((townInfo, idx) => {
      const lColor = lineColors[idx % lineColors.length];
      L.polyline(
        [
          [hotspot.lat, hotspot.lon],
          [townInfo.lat, townInfo.lon],
        ],
        {
          color: lColor,
          weight: idx === 0 ? 2.5 : 1.8,
          dashArray: "6, 6",
          opacity: idx === 0 ? 0.95 : 0.85,
        }
      ).addTo(distanceLineLayer);

      const midLat = (hotspot.lat + townInfo.lat) / 2;
      const midLon = (hotspot.lon + townInfo.lon) / 2;
      const distLabel = L.divIcon({
        className: "distance-mid-label",
        html: `<div style="background:rgba(255,255,255,0.96);color:#000000;border:2px solid #0c1e3e;border-radius:999px;padding:2px 8px;font-size:11.5px;font-weight:900;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.4);">${idx + 1}. ${townInfo.name}: ${townInfo.distance_km} km</div>`,
        iconSize: [0, 0],
        iconAnchor: [45, 10],
      });
      L.marker([midLat, midLon], { icon: distLabel, interactive: false }).addTo(distanceLineLayer);
    });
  }

  overlayTitleEl.textContent = `${hotspot.state} • ${hotspot.zone}`;
  overlayBodyEl.replaceChildren();

  // Bloque 1: Datos satelitales y meteorológicos del área seleccionada
  const satBlock = document.createElement("div");
  satBlock.className = "overlay-block";
  const townsSummary = topTowns.map((t, i) => `${i + 1}) ${t.name} (${t.distance_km} km)`).join(" • ");
  const satLines = [
    `Superficie detectada: ~${areaHa} ha (${pixelCount} ${pixelCount === 1 ? "foco" : "focos"}) • Riesgo ${hotspot.risk.level}`,
    `Clima: ${hotspot.weather.temperature_c} °C | ${hotspot.weather.humidity_pct}% HR | Viento ${hotspot.weather.wind_speed_kmh} km/h → ${hotspot.weather.wind_to_cardinal}`,
    `3 ciudades cercanas: ${townsSummary}`,
    `Cuenca hidrográfica: ${basinInfo.name} (${basinInfo.system})`,
    `Área protegida cercana: ${hotspot.nearest_protected.name} (${hotspot.nearest_protected.distance_km} km)`,
  ];
  for (const text of satLines) {
    const p = document.createElement("div");
    if (text.startsWith("3 ciudades cercanas:")) {
      const strong = document.createElement("strong");
      strong.style.color = "#fde68a";
      strong.textContent = text;
      p.appendChild(strong);
    } else {
      p.textContent = text;
    }
    satBlock.appendChild(p);
  }
  const hydroLine = document.createElement("div");
  hydroLine.className = "overlay-muted";
  hydroLine.textContent = "Quebradas/ríos cercanos (≤ 4 km): consultando...";
  satBlock.appendChild(hydroLine);
  overlayBodyEl.appendChild(satBlock);

  // Bloque 2: Resumen de unidades, combatientes y horas de respuesta específico para ESTE incendio
  const events = loadResponseEvents();
  const zoneClean = hotspot.zone.toLowerCase();
  const matching = events
    .filter((ev) => {
      if (ev.hotspotId && ev.hotspotId === hotspot.id) return true;
      if (typeof ev.hotspotLat === "number" && typeof ev.hotspotLon === "number") {
        if (haversineKm(ev.hotspotLat, ev.hotspotLon, hotspot.lat, hotspot.lon) <= 6.0) {
          return true;
        }
      }
      const evName = (ev.eventName || "").toLowerCase();
      return evName.includes(zoneClean) || zoneClean.includes(evName.replace("incendio ", ""));
    })
    .sort((a, b) => {
      const aExact = a.hotspotId === hotspot.id ? 1 : 0;
      const bExact = b.hotspotId === hotspot.id ? 1 : 0;
      if (bExact !== aExact) return bExact - aExact;
      return String(b.activationTime || "").localeCompare(String(a.activationTime || ""));
    });

  const respBlock = document.createElement("div");
  respBlock.className = "overlay-block";

  const respTitle = document.createElement("strong");
  respTitle.textContent = "Despliegue de Brigadas (Este Incendio)";
  respBlock.appendChild(respTitle);

  if (matching.length === 0) {
    const empty = document.createElement("div");
    empty.className = "overlay-muted";
    empty.textContent = "Sin brigadas asignadas todavía a este foco específico.";
    respBlock.appendChild(empty);
  } else {
    const totalFighters = matching.reduce((s, ev) => s + (Number(ev.fighters) || 0), 0);
    const totalCombatHa = matching.reduce(
      (s, ev) =>
        s +
        (ev.dailyProgress || []).reduce((dSum, d) => dSum + (Number(d.hectares) || 0), 0),
      0
    );
    const latest = matching[0];
    const respDur = latest.arrivalTime ? formatDuration(calcResponseMinutes(latest.activationTime, latest.arrivalTime)) : null;
    const totalManHours = matching.reduce((s, ev) => s + calcManHours(ev), 0);

    const lines = [
      `Ubicación: ${latest.state}${latest.municipality ? ` • Mun. ${latest.municipality}` : ""}${latest.parish ? ` • Parr. ${latest.parish}` : ""}`,
      `Combatientes en sitio: ${totalFighters} | Horas-hombre: ${totalManHours.toFixed(1)} h-h`,
      `Hora activación: ${formatDateTimeShort(latest.activationTime)}`,
      latest.departureTime ? `Hora salida: ${formatDateTimeShort(latest.departureTime)}` : null,
      latest.arrivalTime ? `Hora llegada: ${formatDateTimeShort(latest.arrivalTime)} (${respDur})` : null,
      latest.closingTime ? `Hora culminación: ${formatDateTimeShort(latest.closingTime)}` : null,
      `Unidades: ${latest.units}`,
      `Organismos: ${(latest.organisms || []).join(", ")}`,
      totalCombatHa > 0 ? `Superficie combatida (este evento): ${totalCombatHa.toFixed(1)} ha` : null,
    ].filter(Boolean);
    for (const line of lines) {
      const div = document.createElement("div");
      div.textContent = line;
      respBlock.appendChild(div);
    }
  }

  const actionsRow = document.createElement("div");
  actionsRow.style.display = "flex";
  actionsRow.style.flexWrap = "wrap";
  actionsRow.style.gap = "0.4rem";
  actionsRow.style.marginTop = "0.35rem";

  const downloadBtn = document.createElement("button");
  downloadBtn.type = "button";
  downloadBtn.className = "btn-small";
  downloadBtn.textContent = "Descargar Imagen";
  downloadBtn.addEventListener("click", () =>
    exportIncidentReportImage(hotspot, areaHa, pixelCount, contourPoints, matching, false)
  );

  const whatsappBtn = document.createElement("button");
  whatsappBtn.type = "button";
  whatsappBtn.className = "btn-small";
  whatsappBtn.style.color = "#86efac";
  whatsappBtn.textContent = "Compartir WhatsApp";
  whatsappBtn.addEventListener("click", () =>
    exportIncidentReportImage(hotspot, areaHa, pixelCount, contourPoints, matching, true)
  );

  const pdfBtn = document.createElement("button");
  pdfBtn.type = "button";
  pdfBtn.className = "btn-small";
  pdfBtn.style.color = "#fcd34d";
  pdfBtn.textContent = "Informe PDF (5 días)";
  pdfBtn.addEventListener("click", () =>
    exportIncidentHistoryPdf(hotspot, matching, pdfBtn)
  );

  const registerBtn = document.createElement("button");
  registerBtn.type = "button";
  registerBtn.className = "btn-small";
  registerBtn.textContent = "+ Registrar respuesta";
  registerBtn.addEventListener("click", () => {
    linkedHotspot = { id: hotspot.id, lat: hotspot.lat, lon: hotspot.lon, zone: hotspot.zone };
    if (linkedHotspotBadge) {
      linkedHotspotBadge.textContent = `Vinculado al foco: ${hotspot.lat.toFixed(3)}, ${hotspot.lon.toFixed(3)}`;
      linkedHotspotBadge.classList.remove("hidden");
    }
    const nameInput = document.getElementById("respEventName");
    const stateInput = document.getElementById("respState");
    if (nameInput) nameInput.value = `Incendio ${hotspot.zone}`;
    if (stateInput) {
      stateInput.value = hotspot.state;
      populateMunicipalities(hotspot.state);
    }
    document.getElementById("responseForm")?.scrollIntoView({ behavior: "smooth" });
  });

  const excludeBtn = document.createElement("button");
  excludeBtn.type = "button";
  excludeBtn.className = "btn-remove";
  excludeBtn.textContent = "Excluir (Fuera de área)";
  excludeBtn.addEventListener("click", () => {
    const idsToExclude = Array.isArray(clusterIds) && clusterIds.length > 0 ? clusterIds : [hotspot.id];
    idsToExclude.forEach((id) => excludedHotspotIds.add(id));
    mapIncidentOverlay.classList.add("hidden");
    distanceLineLayer?.clearLayers();
    nearbyWaterwaysLayer?.clearLayers();
    const restoreBtn = document.getElementById("restoreExcludedBtn");
    if (restoreBtn) {
      restoreBtn.textContent = `Restaurar excluidos (${excludedHotspotIds.size})`;
      restoreBtn.classList.remove("hidden");
    }
    loadMonitorData();
  });

  if (hotspot.isFieldFire && hotspot.fieldFireDoc) {
    const fDoc = hotspot.fieldFireDoc;
    if (fDoc.status !== "sofocado") {
      const sofBtn = document.createElement("button");
      sofBtn.type = "button";
      sofBtn.className = "btn-small";
      sofBtn.style.color = "#86efac";
      sofBtn.textContent = "✅ Marcar Sofocada";
      sofBtn.addEventListener("click", () => {
        const nowIso = getLocalIsoNow();
        const updatedFire = { ...fDoc, status: "sofocado", extinguishedAt: nowIso };
        const nextList = loadFieldFiresLocal().map((f) => (f.id === fDoc.id ? updatedFire : f));
        saveFieldFiresLocal(nextList);
        upsertFieldFireInCloud(updatedFire);
        renderFieldFiresOnMap();
        mapIncidentOverlay.classList.add("hidden");
      });
      actionsRow.appendChild(sofBtn);
    }
    const delAreaBtn = document.createElement("button");
    delAreaBtn.type = "button";
    delAreaBtn.className = "btn-remove";
    delAreaBtn.textContent = "Eliminar Área";
    delAreaBtn.addEventListener("click", () => {
      const nextList = loadFieldFiresLocal().filter((f) => f.id !== fDoc.id);
      saveFieldFiresLocal(nextList);
      deleteFieldFireInCloud(fDoc.id);
      renderFieldFiresOnMap();
      mapIncidentOverlay.classList.add("hidden");
      distanceLineLayer?.clearLayers();
      nearbyWaterwaysLayer?.clearLayers();
    });
    actionsRow.appendChild(delAreaBtn);
  } else {
    actionsRow.appendChild(excludeBtn);
  }
  actionsRow.prepend(downloadBtn, whatsappBtn, pdfBtn, registerBtn);
  respBlock.appendChild(actionsRow);

  overlayBodyEl.appendChild(respBlock);
  mapIncidentOverlay.classList.remove("hidden");

  // Consultar quebradas/ríos cercanos en tiempo real y dibujarlos en azul en el mapa
  fetchNearbyWaterways(hotspot.lat, hotspot.lon, 4000).then((streams) => {
    if (streams.length === 0) {
      hydroLine.textContent = "Quebradas/ríos cercanos (≤ 4 km): sin cauces con nombre mapeados en OSM.";
      return;
    }
    hydroLine.className = "";
    hydroLine.style.color = "#7dd3fc";
    hydroLine.textContent = `Quebradas/ríos (≤ 4 km): ${streams.map((s) => s.name).join(", ")}`;
    if (HAS_LEAFLET && nearbyWaterwaysLayer) {
      nearbyWaterwaysLayer.clearLayers();
      for (const s of streams) {
        for (const path of s.paths) {
          L.polyline(path, {
            color: "#0284c7",
            weight: 3,
            opacity: 0.9,
          })
            .bindTooltip(`${s.type}: ${s.name}`)
            .addTo(nearbyWaterwaysLayer);
        }
      }
    }
  });
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(" ");
  let line = "";
  let currY = y;
  for (let i = 0; i < words.length; i++) {
    const testLine = line + words[i] + " ";
    if (ctx.measureText(testLine).width > maxWidth && i > 0) {
      ctx.fillText(line.trim(), x, currY);
      line = words[i] + " ";
      currY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line.trim()) {
    ctx.fillText(line.trim(), x, currY);
    currY += lineHeight;
  }
  return currY;
}

async function exportIncidentReportImage(hotspot, areaHa, pixelCount, contourPoints, matchingEvents, shareWhatsApp) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 760;
  const ctx = canvas.getContext("2d");

  // Fondo institucional oscuro
  ctx.fillStyle = "#0b111a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Encabezado
  ctx.fillStyle = "#131c29";
  ctx.fillRect(0, 0, canvas.width, 96);
  ctx.fillStyle = "#f97316";
  ctx.fillRect(0, 94, canvas.width, 4);

  // Cargar logo de Protección Civil (mismo origen) para cabecera y marca de agua
  let logoImg = null;
  try {
    logoImg = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = "./assets/pc-tachira-logo.jpg";
    });
    ctx.save();
    ctx.beginPath();
    ctx.arc(54, 48, 32, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logoImg, 22, 16, 64, 64);
    ctx.restore();
  } catch {
    logoImg = null;
  }

  ctx.fillStyle = "#e7eef8";
  ctx.font = "bold 24px system-ui, sans-serif";
  ctx.fillText("PROTECCIÓN CIVIL — ZONA ANDINA DE VENEZUELA", 104, 42);
  ctx.fillStyle = "#93a6c2";
  ctx.font = "15px system-ui, sans-serif";
  const nowStr = new Intl.DateTimeFormat("es-VE", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());
  const satDateLabel = hotspot.acq_datetime || hotspot.acq_date || "N/D";
  ctx.fillText(`Fecha imagen satelital: ${satDateLabel}  •  Estado: ${hotspot.state}  •  Emitido: ${nowStr}`, 104, 72);

  // Panel izquierdo: Croquis del perímetro del incendio
  const mapX = 28;
  const mapY = 122;
  const mapW = 540;
  const mapH = 600;
  ctx.fillStyle = "#131c29";
  ctx.strokeStyle = "#28364d";
  ctx.lineWidth = 2;
  ctx.fillRect(mapX, mapY, mapW, mapH);
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  // Cuadrícula geográfica
  ctx.strokeStyle = "rgba(147, 166, 194, 0.14)";
  ctx.lineWidth = 1;
  for (let gx = mapX + 45; gx < mapX + mapW; gx += 45) {
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.stroke();
  }
  for (let gy = mapY + 45; gy < mapY + mapH; gy += 45) {
    ctx.beginPath();
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
  }

  ctx.fillStyle = "#e7eef8";
  ctx.font = "bold 16px system-ui, sans-serif";
  ctx.fillText("PERÍMETRO DE DETECCIÓN SATELITAL (NASA FIRMS)", mapX + 18, mapY + 30);

  // Puntos del contorno a proyectar
  const polyPts =
    contourPoints && contourPoints.length >= 3
      ? contourPoints
      : [
          destinationPoint(hotspot.lat, hotspot.lon, 315, 0.45),
          destinationPoint(hotspot.lat, hotspot.lon, 45, 0.45),
          destinationPoint(hotspot.lat, hotspot.lon, 135, 0.45),
          destinationPoint(hotspot.lat, hotspot.lon, 225, 0.45),
        ];

  const lats = polyPts.map((p) => p[0]);
  const lons = polyPts.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const span = Math.max(maxLat - minLat, maxLon - minLon, 0.008);
  const centerLat = (minLat + maxLat) / 2;
  const centerLon = (minLon + maxLon) / 2;

  // Calcular zoom Web Mercator ajustado al tamaño real del perímetro para que la poligonal se vea grande y clara
  let zoom = 14;
  if (span > 0.18) zoom = 10;
  else if (span > 0.09) zoom = 11;
  else if (span > 0.04) zoom = 12;
  else if (span > 0.015) zoom = 13;
  else if (span < 0.005) zoom = 15;

  const worldSize = 256 * Math.pow(2, zoom);
  const latLonToWorldPx = (lat, lon) => {
    const sinLat = Math.sin((lat * Math.PI) / 180);
    const wx = ((lon + 180) / 360) * worldSize;
    const wy = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
    return [wx, wy];
  };

  const [centerWx, centerWy] = latLonToWorldPx(centerLat, centerLon);
  const originWx = centerWx - mapW / 2;
  const originWy = centerWy - mapH / 2;

  const project = (lat, lon) => {
    const [wx, wy] = latLonToWorldPx(lat, lon);
    return [mapX + (wx - originWx), mapY + (wy - originWy)];
  };

  // Cargar y dibujar tiles reales de OpenTopoMap (curvas de nivel y relieve, CORS=*)
  const startTileX = Math.floor(originWx / 256);
  const endTileX = Math.floor((originWx + mapW) / 256);
  const startTileY = Math.floor(originWy / 256);
  const endTileY = Math.floor((originWy + mapH) / 256);

  const loadTile = (url) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      const timer = setTimeout(() => resolve(null), 4000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });

  const tilePromises = [];
  for (let tx = startTileX; tx <= endTileX; tx++) {
    for (let ty = startTileY; ty <= endTileY; ty++) {
      const topoUrl = `https://a.tile.opentopomap.org/${zoom}/${tx}/${ty}.png`;
      tilePromises.push(
        loadTile(topoUrl).then((img) => ({
          img,
          dx: mapX + tx * 256 - originWx,
          dy: mapY + ty * 256 - originWy,
        }))
      );
    }
  }
  const tiles = await Promise.all(tilePromises);

  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  for (const t of tiles) {
    if (t.img) {
      ctx.drawImage(t.img, t.dx, t.dy, 256, 256);
    }
  }
  // Contraste muy sutil para conservar curvas de nivel y resaltar el perímetro
  ctx.fillStyle = "rgba(11, 17, 26, 0.08)";
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // Dibujar contorno principal del perímetro (verde si es área sofocada, rojo/riesgo si es activo)
  const isSofocadoMain = hotspot.isFieldFire && hotspot.fieldFireDoc?.status === "sofocado";
  const mainStrokeHex = isSofocadoMain ? "#16a34a" : riskColor(hotspot.risk.level);
  ctx.beginPath();
  polyPts.forEach((p, idx) => {
    const [px, py] = project(p[0], p[1]);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = isSofocadoMain ? "rgba(34, 197, 94, 0.30)" : "rgba(239, 68, 68, 0.25)";
  ctx.fill();
  ctx.strokeStyle = mainStrokeHex;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Dibujar también todas las poligonales trazadas de campo (zonas sofocadas / reportadas) en el mapa del PNG
  const allFieldFires = loadFieldFiresLocal();
  for (const ff of allFieldFires) {
    if (!Array.isArray(ff.polygon) || ff.polygon.length < 3) continue;
    if (hotspot.id === ff.id) continue;
    const isSof = ff.status === "sofocado";
    ctx.beginPath();
    ff.polygon.forEach((pt, idx) => {
      const [px, py] = project(pt.lat, pt.lon);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = isSof ? "rgba(34, 197, 94, 0.28)" : "rgba(239, 68, 68, 0.22)";
    ctx.fill();
    ctx.strokeStyle = isSof ? "#16a34a" : "#dc2626";
    ctx.lineWidth = 2.8;
    ctx.stroke();
  }

  // Dibujar líneas punteadas sutiles hacia las 3 ciudades cercanas (sin tapar la poligonal)
  const [hx, hy] = project(hotspot.lat, hotspot.lon);
  const reportTopTowns = hotspot.nearest_towns || nearestMainTowns(hotspot.lat, hotspot.lon, 3);
  reportTopTowns.forEach((town, idx) => {
    const [tx, ty] = project(town.lat, town.lon);
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = "#0c1e3e";
    ctx.lineWidth = idx === 0 ? 1.8 : 1.3;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    if (tx >= mapX + 10 && tx <= mapX + mapW - 10 && ty >= mapY + 48 && ty <= mapY + mapH - 40) {
      ctx.fillStyle = "#0c1e3e";
      ctx.beginPath();
      ctx.arc(tx, ty, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 10px system-ui, sans-serif";
      ctx.fillText(String(idx + 1), tx - 3, ty + 3.5);
    }
  });

  // Centro del foco (solo para focos puntuales, no en polígonos trazados en campo) y vector de viento
  if (!hotspot.isFieldFire) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(hx, hy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const windRad = ((hotspot.weather.wind_to_deg - 90) * Math.PI) / 180;
  const arrowLen = 75;
  const ax = hx + Math.cos(windRad) * arrowLen;
  const ay = hy + Math.sin(windRad) * arrowLen;
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(ax, ay);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "rgba(11, 17, 26, 0.82)";
  ctx.fillRect(mapX, mapY, mapW, 42);
  ctx.fillRect(mapX, mapY + mapH - 32, mapW, 32);

  ctx.fillStyle = "#e7eef8";
  ctx.font = "bold 15px system-ui, sans-serif";
  ctx.fillText(
    hotspot.isFieldFire ? "PERÍMETRO TRAZADO EN CAMPO" : "PERÍMETRO SATELITAL (NASA FIRMS)",
    mapX + 14,
    mapY + 26
  );

  // Etiqueta de viento en la barra inferior derecha para no tapar el foco
  ctx.fillStyle = "#38bdf8";
  ctx.font = "bold 12.5px system-ui, sans-serif";
  ctx.fillText(
    `Viento: ${hotspot.weather.wind_speed_kmh} km/h → ${hotspot.weather.wind_to_cardinal}`,
    mapX + mapW - 185,
    mapY + mapH - 11
  );

  // Coordenadas e indicador Norte
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "13px system-ui, sans-serif";
  ctx.fillText(`Coord. centro: ${hotspot.lat.toFixed(4)}° N, ${hotspot.lon.toFixed(4)}° O`, mapX + 14, mapY + mapH - 11);
  ctx.fillStyle = "#e7eef8";
  ctx.font = "bold 16px system-ui, sans-serif";
  ctx.fillText("N ▲", mapX + mapW - 46, mapY + 27);
  ctx.restore();

  // Panel derecho: Información técnica y brigadas
  const infoX = 592;
  const infoW = 580;
  let currY = 122;

  const drawCard = (title, lines, accent = "#f97316") => {
    const startY = currY;
    const maxTextW = infoW - 34;
    const lineHeight = 18.5;

    // Precalcular todas las líneas envueltas para que la altura real de la tarjeta nunca solape la siguiente
    const prepared = [];
    for (const ln of lines) {
      const isBold = ln.startsWith("3 ciudades cercanas:");
      ctx.font = isBold ? "bold 13.5px system-ui, sans-serif" : "13.5px system-ui, sans-serif";
      const words = String(ln).split(" ");
      let cur = "";
      const wrapped = [];
      for (let i = 0; i < words.length; i++) {
        const test = cur + words[i] + " ";
        if (ctx.measureText(test).width > maxTextW && i > 0) {
          wrapped.push(cur.trim());
          cur = words[i] + " ";
        } else {
          cur = test;
        }
      }
      if (cur.trim()) wrapped.push(cur.trim());
      prepared.push({ isBold, wrapped });
    }

    const totalSubLines = prepared.reduce((acc, item) => acc + item.wrapped.length, 0);
    const estHeight = 46 + totalSubLines * lineHeight + prepared.length * 4;

    ctx.fillStyle = "#131c29";
    ctx.strokeStyle = "#28364d";
    ctx.lineWidth = 2;
    ctx.fillRect(infoX, startY, infoW, estHeight);
    ctx.strokeRect(infoX, startY, infoW, estHeight);
    ctx.fillStyle = accent;
    ctx.fillRect(infoX, startY, 5, estHeight);

    ctx.fillStyle = "#e7eef8";
    ctx.font = "bold 15.5px system-ui, sans-serif";
    ctx.fillText(title, infoX + 18, startY + 25);

    let textY = startY + 48;
    for (const item of prepared) {
      ctx.fillStyle = item.isBold ? "#ffffff" : "#cbd5e1";
      ctx.font = item.isBold ? "bold 13.5px system-ui, sans-serif" : "13.5px system-ui, sans-serif";
      for (const wLine of item.wrapped) {
        ctx.fillText(wLine, infoX + 18, textY);
        textY += lineHeight;
      }
      textY += 4;
    }
    currY += estHeight + 12;
  };

  const topTowns = hotspot.nearest_towns || nearestMainTowns(hotspot.lat, hotspot.lon, 3);
  const basinInfo = inferAndeanBasin(hotspot.lat, hotspot.lon);
  const streams = await fetchNearbyWaterways(hotspot.lat, hotspot.lon, 4000);
  const streamsLine =
    streams.length > 0 ? streams.map((s) => s.name).join(", ") : "Sin cauces con nombre en 4 km";
  const townsLine = topTowns.map((t, i) => `${i + 1}. ${t.name} (${t.distance_km} km)`).join("  |  ");
  drawCard("RESUMEN DEL ÁREA AFECTADA Y CLIMA", [
    `Fecha de detección satelital: ${satDateLabel} (${hotspot.satellite || "VIIRS"})`,
    `Sector / Zona: ${hotspot.zone} (${hotspot.state})`,
    `Superficie afectada estimada: ${areaHa} hectáreas (${pixelCount} ${pixelCount === 1 ? "foco" : "focos"} VIIRS)`,
    `Nivel de riesgo: ${hotspot.risk.level.toUpperCase()} (${hotspot.risk.score}/100)  |  Temp: ${hotspot.weather.temperature_c} °C  |  HR: ${hotspot.weather.humidity_pct}%`,
    `Viento: ${hotspot.weather.wind_speed_kmh} km/h hacia ${hotspot.weather.wind_to_cardinal} (${hotspot.weather.wind_to_deg}°)`,
    `3 ciudades cercanas: ${townsLine}`,
    `Cuenca: ${basinInfo.name} | Cauces ≤ 4 km: ${streamsLine}`,
  ], mainStrokeHex);

  if (matchingEvents && matchingEvents.length > 0) {
    const totalFighters = matchingEvents.reduce((s, ev) => s + (Number(ev.fighters) || 0), 0);
    const totalCombatHa = matchingEvents.reduce(
      (s, ev) =>
        s +
        (ev.dailyProgress || []).reduce((dSum, d) => dSum + (Number(d.hectares) || 0), 0),
      0
    );
    const latest = matchingEvents[0];
    const respDur = latest.arrivalTime ? formatDuration(calcResponseMinutes(latest.activationTime, latest.arrivalTime)) : null;
    const totalManHours = matchingEvents.reduce((s, ev) => s + calcManHours(ev), 0);
    const stageLabel =
      latest.closingTime || isSofocadoMain
        ? "CULMINADO / ÁREA SOFOCADA"
        : latest.arrivalTime
        ? "EN SITIO / COMBATE ACTIVO"
        : "EN TRÁNSITO (ACTIVACIÓN Y SALIDA)";
    drawCard("DESPLIEGUE DE BRIGADAS Y RESPUESTA", [
      `Etapa operativa: ${stageLabel}`,
      `Evento: ${latest.eventName}`,
      `Jurisdicción: ${latest.state}${latest.municipality ? ` • Mun. ${latest.municipality}` : ""}${latest.parish ? ` • Parr. ${latest.parish}` : ""}`,
      `Hora de activación: ${formatDateTimeShort(latest.activationTime)}`,
      latest.departureTime ? `Hora de salida: ${formatDateTimeShort(latest.departureTime)}` : null,
      latest.arrivalTime ? `Hora de llegada al sitio: ${formatDateTimeShort(latest.arrivalTime)} (Resp: ${respDur})` : null,
      latest.closingTime ? `Hora de culminación: ${formatDateTimeShort(latest.closingTime)}` : null,
      `Combatientes desplegados: ${totalFighters} efectivos  |  Horas-hombre: ${totalManHours.toFixed(1)} h-h`,
      `Unidades: ${latest.units}`,
      `Organismos: ${(latest.organisms || []).join(", ")}`,
      totalCombatHa > 0 ? `Superficie combatida acumulada: ${totalCombatHa.toFixed(1)} ha` : null,
    ].filter(Boolean), "#38bdf8");
  } else {
    drawCard("DESPLIEGUE DE BRIGADAS Y RESPUESTA", [
      `Estado ${hotspot.state}: Sin brigadas registradas aún en bitácora.`,
      `Alerta preventiva generada para activación de comando de incidentes.`,
    ], "#38bdf8");
  }

  // Marca de agua con el logo de Protección Civil Táchira sobre el área informativa
  if (logoImg) {
    ctx.save();
    ctx.globalAlpha = 0.09;
    const wmSize = 340;
    const wmX = infoX + (infoW - wmSize) / 2;
    const wmY = 230;
    ctx.beginPath();
    ctx.arc(wmX + wmSize / 2, wmY + wmSize / 2, wmSize / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logoImg, wmX, wmY, wmSize, wmSize);
    ctx.restore();
  }

  // Pie de imagen
  ctx.fillStyle = "#93a6c2";
  ctx.font = "13px system-ui, sans-serif";
  ctx.fillText("Fuente: NASA FIRMS (VIIRS) + Open-Meteo • © 2026 Lcdo. Esp. Denny Lagos", infoX, 728);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;

  const dateSlug = (hotspot.acq_date || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "");
  const fileName = `reporte-incendio-${hotspot.state.toLowerCase().replace(/\s+/g, "-")}-${dateSlug}.png`;
  const summaryText =
    `🔥 *REPORTE PROTECCIÓN CIVIL (${hotspot.state.toUpperCase()})*\n` +
    `📍 *Zona:* ${hotspot.zone}\n` +
    `📐 *Área afectada:* ~${areaHa} ha (${pixelCount} focos)\n` +
    `⚠️ *Riesgo:* ${hotspot.risk.level} | 🌡️ ${hotspot.weather.temperature_c}°C | 💧 ${hotspot.weather.humidity_pct}% | 💨 ${hotspot.weather.wind_speed_kmh} km/h → ${hotspot.weather.wind_to_cardinal}\n` +
    (matchingEvents && matchingEvents.length > 0
      ? (() => {
          const ev0 = matchingEvents[0];
          const stage =
            ev0.closingTime || isSofocadoMain
              ? "✅ CULMINADO / ÁREA SOFOCADA"
              : ev0.arrivalTime
              ? "🔥 EN SITIO / COMBATE ACTIVO"
              : "🚒 EN TRÁNSITO (ACTIVACIÓN Y SALIDA)";
          return (
            `📌 *Etapa:* ${stage}\n` +
            `🚒 *Brigadas:* ${ev0.fighters} combatientes | Activación: ${formatDateTimeShort(ev0.activationTime)}` +
            `${ev0.departureTime ? ` | Salida: ${formatDateTimeShort(ev0.departureTime)}` : ""}` +
            `${ev0.arrivalTime ? ` | Llegada: ${formatDateTimeShort(ev0.arrivalTime)}` : ""}` +
            `${ev0.closingTime ? ` | Culminación: ${formatDateTimeShort(ev0.closingTime)}` : ""}` +
            ` | Unidades: ${ev0.units}`
          );
        })()
      : "");

  if (shareWhatsApp) {
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `Reporte Incendio ${hotspot.state}`,
          text: summaryText,
          files: [file],
        });
        return;
      } catch {
        // Si el usuario cancela o el navegador no soporta archivos, fallback a descarga + wa.me
      }
    }
    // Fallback para PC: copiar PNG al portapapeles + descargar + abrir WhatsApp Web con texto
    let copiedToClipboard = false;
    if (navigator.clipboard && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
        copiedToClipboard = true;
      } catch {
        copiedToClipboard = false;
      }
    }
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(dlUrl);
    if (statusBanner) {
      statusBanner.textContent = copiedToClipboard
        ? `Imagen PNG copiada al portapapeles y descargada (${fileName}). En WhatsApp Web presiona Ctrl + V para pegarla.`
        : `Imagen PNG descargada (${fileName}). Adjúntala en WhatsApp Web junto al mensaje.`;
      statusBanner.classList.remove("hidden");
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(summaryText)}`, "_blank", "noopener");
  } else {
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(dlUrl);
  }
}


// ==========================================
// MODO QUIOSCO (SALA SITUACIONAL)
// ==========================================
const kioskBtn = document.getElementById("kioskBtn");
const exitKioskBtn = document.getElementById("exitKioskBtn");
const kioskMeta = document.getElementById("kioskMeta");
const kioskClockEl = document.getElementById("kioskClock");

let kioskClockTimer = null;
let kioskRefreshTimer = null;

function updateKioskClock() {
  if (!kioskClockEl) return;
  kioskClockEl.textContent = new Intl.DateTimeFormat("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());
}

function enterKioskMode(tryFullscreen = true) {
  document.body.classList.add("kiosk-mode");
  kioskMeta?.classList.remove("hidden");
  updateKioskClock();

  if (!kioskClockTimer) {
    kioskClockTimer = setInterval(updateKioskClock, 1000);
  }
  if (!kioskRefreshTimer) {
    // Auto-actualización cada 5 minutos en modo quiosco
    kioskRefreshTimer = setInterval(loadMonitorData, 5 * 60 * 1000);
  }

  if (tryFullscreen && document.documentElement.requestFullscreen && !document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 250);
}

function exitKioskMode() {
  document.body.classList.remove("kiosk-mode");
  kioskMeta?.classList.add("hidden");

  if (kioskClockTimer) {
    clearInterval(kioskClockTimer);
    kioskClockTimer = null;
  }
  if (kioskRefreshTimer) {
    clearInterval(kioskRefreshTimer);
    kioskRefreshTimer = null;
  }
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 250);
}

kioskBtn?.addEventListener("click", () => enterKioskMode(true));
exitKioskBtn?.addEventListener("click", exitKioskMode);
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains("kiosk-mode")) {
    exitKioskMode();
  }
});

// Permitir abrir directo en modo quiosco con ?kiosk=1
if (new URLSearchParams(window.location.search).get("kiosk") === "1") {
  enterKioskMode(false);
}

// Pestaña / botón para ocultar o mostrar la ventana de Alertas Tempranas
const toggleAlertsBtn = document.getElementById("toggleAlertsBtn");
const alertListContainer = document.getElementById("alertList");

if (toggleAlertsBtn && alertListContainer) {
  toggleAlertsBtn.addEventListener("click", () => {
    const isHidden = alertListContainer.classList.toggle("hidden");
    toggleAlertsBtn.textContent = isHidden ? "Mostrar" : "Ocultar";
    toggleAlertsBtn.setAttribute("aria-expanded", String(!isHidden));
  });
}

// Botón para ocultar o mostrar toda la barra lateral y expandir el mapa
const toggleSidebarBtn = document.getElementById("toggleSidebarBtn");
if (toggleSidebarBtn) {
  toggleSidebarBtn.addEventListener("click", () => {
    const collapsed = document.body.classList.toggle("sidebar-collapsed");
    toggleSidebarBtn.textContent = collapsed ? "Mostrar Panel" : "Ocultar Panel";
    requestAnimationFrame(() => {
      if (map) map.invalidateSize();
      setTimeout(() => {
        if (map) map.invalidateSize();
      }, 300);
    });
  });
}

// ==========================================
// REPORTE HISTÓRICO SATELITAL FIRMS (5-10 DÍAS)
// ==========================================
const historyDaysSelect = document.getElementById("historyDaysSelect");
const loadHistoryBtn = document.getElementById("loadHistoryBtn");
const showAllDaysBtn = document.getElementById("showAllDaysBtn");
const exportHistoryCsvBtn = document.getElementById("exportHistoryCsvBtn");
const historyTableBody = document.getElementById("historyTableBody");

let lastHistoryRawItems = [];
let lastHistoryGrouped = [];

async function loadHistoricalFirmsReport() {
  const mapKey = firmsKeyEl.value.trim();
  if (!mapKey) {
    historyTableBody.innerHTML =
      '<tr><td colspan="7" class="kpi-sub">Ingresa tu NASA FIRMS Key arriba para consultar el histórico.</td></tr>';
    return;
  }

  const days = parseInt(historyDaysSelect?.value || "5", 10);
  if (loadHistoryBtn) {
    loadHistoryBtn.disabled = true;
    loadHistoryBtn.textContent = "Consultando...";
  }

  try {
    const allItems = await fetchFirmsClient(mapKey, days, 0);
    const andeanItems = allItems.filter((h) =>
      ["Táchira", "Mérida", "Trujillo"].some((s) => h.state.includes(s))
    );
    lastHistoryRawItems = andeanItems;

    const byDate = new Map();
    for (const item of andeanItems) {
      const dt = item.acq_date || "Sin fecha";
      if (!byDate.has(dt)) {
        byDate.set(dt, { date: dt, tachira: 0, merida: 0, trujillo: 0, total: 0, items: [] });
      }
      const row = byDate.get(dt);
      if (item.state.includes("Táchira")) row.tachira += 1;
      else if (item.state.includes("Mérida")) row.merida += 1;
      else if (item.state.includes("Trujillo")) row.trujillo += 1;
      row.total += 1;
      row.items.push(item);
    }

    lastHistoryGrouped = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
    historyTableBody.replaceChildren();

    if (lastHistoryGrouped.length === 0) {
      historyTableBody.innerHTML = `<tr><td colspan="7" class="kpi-sub">Sin detecciones en los últimos ${days} días en los Andes.</td></tr>`;
      return;
    }

    for (const dayRow of lastHistoryGrouped) {
      const areaHa = (dayRow.total * VIIRS_PIXEL_HECTARES).toFixed(1);
      const tr = document.createElement("tr");

      const cells = [
        dayRow.date,
        String(dayRow.tachira),
        String(dayRow.merida),
        String(dayRow.trujillo),
        String(dayRow.total),
        `${areaHa} ha`,
      ];
      for (const txt of cells) {
        const td = document.createElement("td");
        td.textContent = txt;
        tr.appendChild(td);
      }

      const tdAction = document.createElement("td");
      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "btn-small";
      viewBtn.textContent = "Ver en Mapa";
      viewBtn.addEventListener("click", () => renderHistoricalDayOnMap(dayRow));
      tdAction.appendChild(viewBtn);
      tr.appendChild(tdAction);

      historyTableBody.appendChild(tr);
    }
  } catch (err) {
    historyTableBody.innerHTML = `<tr><td colspan="7" class="kpi-sub">Error consultando histórico: ${err.message}</td></tr>`;
  } finally {
    if (loadHistoryBtn) {
      loadHistoryBtn.disabled = false;
      loadHistoryBtn.textContent = "Consultar Histórico";
    }
  }
}

async function renderHistoricalDayOnMap(dayRow) {
  const sample = dayRow.items.slice(0, 80);
  const enriched = await Promise.all(
    sample.map(async (h) => {
      const weather = await fetchOpenMeteoClient(h.lat, h.lon);
      const risk = computeFireRisk(weather.temperature_c, weather.humidity_pct, weather.wind_speed_kmh, h.frp);
      return {
        ...h,
        area_ha: VIIRS_PIXEL_HECTARES,
        affected_radius_m: 211,
        weather,
        risk,
        nearest_protected: nearestProtectedArea(h.lat, h.lon),
        nearest_town: nearestMainTown(h.lat, h.lon),
        nearest_towns: nearestMainTowns(h.lat, h.lon, 3),
      };
    })
  );

  const totalDayHa = Number((dayRow.total * VIIRS_PIXEL_HECTARES).toFixed(1));
  const data = {
    region: "Zona Andina de Venezuela",
    source_mode: "firms",
    warning: `Mostrando histórico del día ${dayRow.date} (${dayRow.total} detecciones • ~${totalDayHa} ha).`,
    updated_utc: new Date().toISOString(),
    summary: {
      active_hotspots: dayRow.total,
      total_affected_ha: totalDayHa,
      avg_temperature_c: "--",
      avg_humidity_pct: "--",
      max_wind_kmh: "--",
      high_risk_count: enriched.filter((h) => ["Alto", "Extremo"].includes(h.risk.level)).length,
    },
    hotspots: enriched,
    stations: [],
    protected_areas: PROTECTED_AREAS,
  };

  statusBanner.textContent = data.warning;
  statusBanner.classList.remove("hidden");
  showAllDaysBtn?.classList.remove("hidden");
  renderKPIs(data);
  renderMapLayers(data);
  renderSideLists(data);
  document.getElementById("map")?.scrollIntoView({ behavior: "smooth" });
}

loadHistoryBtn?.addEventListener("click", loadHistoricalFirmsReport);

showAllDaysBtn?.addEventListener("click", () => {
  showAllDaysBtn.classList.add("hidden");
  loadMonitorData();
});

exportHistoryCsvBtn?.addEventListener("click", () => {
  if (lastHistoryGrouped.length === 0) return;
  const rows = [
    ["Fecha (UTC)", "Focos Tachira", "Focos Merida", "Focos Trujillo", "Total Focos", "Area Afectada Est. (ha)"],
  ];
  for (const d of lastHistoryGrouped) {
    rows.push([
      d.date,
      d.tachira,
      d.merida,
      d.trujillo,
      d.total,
      (d.total * VIIRS_PIXEL_HECTARES).toFixed(1),
    ]);
  }
  const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `historico-firms-andes-${historyDaysSelect?.value || 5}d.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

// ==========================================
// INFORME PDF HISTÓRICO (GOBERNACIÓN / PC TÁCHIRA)
// ==========================================
async function loadImageAsDataUrl(src, format = "PNG") {
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      const timer = setTimeout(() => reject(new Error("timeout")), 4000);
      i.onload = () => {
        clearTimeout(timer);
        resolve(i);
      };
      i.onerror = (e) => {
        clearTimeout(timer);
        reject(e);
      };
      i.src = src;
    });
    const c = document.createElement("canvas");
    c.width = img.naturalWidth || 200;
    c.height = img.naturalHeight || 200;
    c.getContext("2d").drawImage(img, 0, 0);
    return {
      dataUrl: c.toDataURL(format === "JPEG" ? "image/jpeg" : "image/png", 0.92),
      img,
      w: c.width,
      h: c.height,
    };
  } catch {
    return { dataUrl: null, img: null, w: 0, h: 0 };
  }
}

async function renderSatelliteSnapshotDataUrl(dayPoints, centerLat, centerLon, dateLabel, areaHa, logoImg) {
  // Doble resolución (1280x760) + zoom+1 en tiles para máxima nitidez en el PDF (~240 DPI)
  const logicalW = 640;
  const logicalH = 380;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = logicalW * scale;
  canvas.height = logicalH * scale;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#131c29";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Construir contorno de los puntos de ese día
  let contour;
  if (dayPoints.length >= 2) {
    const padded = [];
    for (const pt of dayPoints) {
      for (const deg of [0, 60, 120, 180, 240, 300]) {
        padded.push(destinationPoint(pt.lat, pt.lon, deg, 0.45));
      }
    }
    contour = convexHull(padded);
  } else {
    const pt = dayPoints[0];
    contour = [
      destinationPoint(pt.lat, pt.lon, 315, 0.35),
      destinationPoint(pt.lat, pt.lon, 45, 0.35),
      destinationPoint(pt.lat, pt.lon, 135, 0.35),
      destinationPoint(pt.lat, pt.lon, 225, 0.35),
    ];
  }

  const lats = contour.map((p) => p[0]);
  const lons = contour.map((p) => p[1]);
  const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lons) - Math.min(...lons), 0.01);
  // Al duplicar los píxeles del canvas (scale=2), usar zoom+1 mantiene exactamente la misma vista amplia pero con tiles 2x más nítidos
  let zoom = 12;
  if (span > 0.16) zoom = 10;
  else if (span > 0.04) zoom = 11;

  const worldSize = 256 * Math.pow(2, zoom);
  const latLonToWorldPx = (lat, lon) => {
    const sinLat = Math.sin((lat * Math.PI) / 180);
    return [
      ((lon + 180) / 360) * worldSize,
      (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize,
    ];
  };

  const [cWx, cWy] = latLonToWorldPx(centerLat, centerLon);
  const originWx = cWx - canvas.width / 2;
  const originWy = cWy - canvas.height / 2;

  const loadTile = (url) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      const timer = setTimeout(() => resolve(null), 4000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });

  const tilePromises = [];
  for (let tx = Math.floor(originWx / 256); tx <= Math.floor((originWx + canvas.width) / 256); tx++) {
    for (let ty = Math.floor(originWy / 256); ty <= Math.floor((originWy + canvas.height) / 256); ty++) {
      const url = `https://a.tile.opentopomap.org/${zoom}/${tx}/${ty}.png`;
      tilePromises.push(
        loadTile(url).then((img) => ({ img, dx: tx * 256 - originWx, dy: ty * 256 - originWy }))
      );
    }
  }
  const tiles = await Promise.all(tilePromises);
  for (const t of tiles) {
    if (t.img) ctx.drawImage(t.img, t.dx, t.dy, 256, 256);
  }

  ctx.fillStyle = "rgba(11, 17, 26, 0.06)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Dibujar contorno del día
  ctx.beginPath();
  contour.forEach((p, idx) => {
    const [wx, wy] = latLonToWorldPx(p[0], p[1]);
    const px = wx - originWx;
    const py = wy - originWy;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = "rgba(239, 68, 68, 0.24)";
  ctx.fill();
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 4.5;
  ctx.stroke();

  // Dibujar líneas hacia las 3 ciudades cercanas con círculo numérico discreto en la ciudad (sin tapar focos)
  const pdfTopTowns = nearestMainTowns(centerLat, centerLon, 3);
  pdfTopTowns.forEach((town, idx) => {
    const [cxW, cyW] = latLonToWorldPx(centerLat, centerLon);
    const [txW, tyW] = latLonToWorldPx(town.lat, town.lon);
    const hxP = cxW - originWx;
    const hyP = cyW - originWy;
    const txP = txW - originWx;
    const tyP = tyW - originWy;

    ctx.strokeStyle = "#0c1e3e";
    ctx.lineWidth = idx === 0 ? 3.5 : 2.5;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(hxP, hyP);
    ctx.lineTo(txP, tyP);
    ctx.stroke();
    ctx.setLineDash([]);

    if (txP >= 20 && txP <= canvas.width - 20 && tyP >= 76 && tyP <= canvas.height - 64) {
      ctx.fillStyle = "#0c1e3e";
      ctx.beginPath();
      ctx.arc(txP, tyP, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 18px system-ui, sans-serif";
      ctx.fillText(String(idx + 1), txP - 5, tyP + 6);
    }
  });

  // Puntos FIRMS del día
  for (const pt of dayPoints) {
    const [wx, wy] = latLonToWorldPx(pt.lat, pt.lon);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(wx - originWx, wy - originWy, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Marca de agua sutil
  if (logoImg) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.beginPath();
    ctx.arc(canvas.width - 96, canvas.height - 104, 62, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logoImg, canvas.width - 158, canvas.height - 166, 124, 124);
    ctx.restore();
  }

  // Barra superior de fecha/área y barra inferior fuera del mapa con las 3 distancias
  ctx.fillStyle = "rgba(11, 17, 26, 0.88)";
  ctx.fillRect(0, 0, canvas.width, 60);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 25px system-ui, sans-serif";
  ctx.fillText(`Imagen Satelital: ${dateLabel}  •  ${dayPoints.length} focos  •  ~${areaHa} ha`, 22, 39);

  const bottomDistText = pdfTopTowns.map((t, i) => `${i + 1}. ${t.name}: ${t.distance_km} km`).join("   •   ");
  ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
  ctx.fillRect(0, canvas.height - 50, canvas.width, 50);
  ctx.fillStyle = "#0c1e3e";
  ctx.font = "bold 22px system-ui, sans-serif";
  ctx.fillText(bottomDistText, 22, canvas.height - 16);

  return canvas.toDataURL("image/jpeg", 0.97);
}

async function exportIncidentHistoryPdf(hotspot, matchingEvents, triggerBtn) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert("La librería PDF aún está cargando. Intenta de nuevo en unos segundos.");
    return;
  }

  const origText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "Generando PDF...";
  }

  try {
    const mapKey = firmsKeyEl.value.trim();
    let nearbyPoints = [];
    if (mapKey) {
      try {
        const allItems = await fetchFirmsClient(mapKey, 5, 0);
        nearbyPoints = allItems.filter(
          (pt) => haversineKm(hotspot.lat, hotspot.lon, pt.lat, pt.lon) <= 8.0
        );
      } catch {
        nearbyPoints = [];
      }
    }
    if (nearbyPoints.length === 0) {
      nearbyPoints = [{ ...hotspot, acq_date: hotspot.acq_date || new Date().toISOString().slice(0, 10) }];
    }

    const byDate = new Map();
    for (const pt of nearbyPoints) {
      const dt = pt.acq_date || "Sin fecha";
      if (!byDate.has(dt)) byDate.set(dt, []);
      byDate.get(dt).push(pt);
    }

    const dayEntries = Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, pts]) => ({
        date,
        pts,
        count: pts.length,
        areaHa: Number((pts.length * VIIRS_PIXEL_HECTARES).toFixed(1)),
      }));

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const [gobLogo, pcLogo, foot1, foot2] = await Promise.all([
      loadImageAsDataUrl("./assets/header-logo-1.png", "PNG"),
      loadImageAsDataUrl("./assets/header-logo-2.png", "PNG"),
      loadImageAsDataUrl("./assets/footer-logo-1.png", "PNG"),
      loadImageAsDataUrl("./assets/footer-logo-2.png", "PNG"),
    ]);
    const logoImg = pcLogo.img;

    const drawOfficialHeaderAndFooter = () => {
      // Encabezado oficial blanco con logos institucionales (formato INAPROCET sin solapamiento)
      if (gobLogo.dataUrl) {
        const gH = 9.5;
        const gW = gobLogo.h ? (gobLogo.w / gobLogo.h) * gH : 36;
        doc.addImage(gobLogo.dataUrl, "PNG", 12, 7, Math.min(gW, 38), gH);
      }
      if (pcLogo.dataUrl) {
        const pH = 18;
        const pW = pcLogo.h ? (pcLogo.w / pcLogo.h) * pH : 16;
        doc.addImage(pcLogo.dataUrl, "PNG", 198 - pW, 5.5, pW, pH);
      }

      doc.setTextColor(15, 23, 42);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.6);
      doc.text("REPÚBLICA BOLIVARIANA DE VENEZUELA", 112, 8.5, { align: "center" });
      doc.text("GOBERNACIÓN DEL ESTADO TÁCHIRA", 112, 12.2, { align: "center" });
      doc.setFontSize(7.1);
      doc.text("INSTITUTO AUTÓNOMO DE PROTECCIÓN CIVIL DEL ESTADO TÁCHIRA", 112, 15.9, { align: "center" });
      doc.setFontSize(7.6);
      doc.text("INAPROCET", 112, 19.6, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.1);
      doc.text("RIF: G-20004480-2", 112, 23.0, { align: "center" });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.text("DEPARTAMENTO DE OPERACIONES Y COMUNICACIONES", 112, 26.6, { align: "center" });

      doc.setDrawColor(249, 115, 22);
      doc.setLineWidth(0.7);
      doc.line(12, 29.5, 198, 29.5);

      // Pie de página oficial (formato INAPROCET)
      doc.setDrawColor(200, 210, 225);
      doc.setLineWidth(0.35);
      doc.line(12, 275, 198, 275);

      if (foot1.dataUrl) {
        const f1H = 10;
        const f1W = foot1.h ? (foot1.w / foot1.h) * f1H : 22;
        doc.addImage(foot1.dataUrl, "PNG", 12, 278, Math.min(f1W, 28), f1H);
      }
      if (foot2.dataUrl) {
        const f2H = 10;
        const f2W = foot2.h ? (foot2.w / foot2.h) * f2H : 22;
        doc.addImage(foot2.dataUrl, "PNG", 198 - Math.min(f2W, 28), 278, Math.min(f2W, 28), f2H);
      }

      doc.setTextColor(75, 85, 99);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.6);
      doc.text("Dirección: Sector Pueblo Nuevo, frente a la Plaza Monumental de Toros, San Cristóbal, Estado Táchira.", 105, 280.5, { align: "center" });
      doc.text("Contacto: (58-276) 5165460- 3531907. Correo: inaprocetpotencia@gmail.com – contacto@proteccionciviltachira.com", 105, 284, { align: "center" });
      doc.text("Web: http://www.proteccionciviltachira.com  |  © 2026 Lcdo. Esp. Denny Lagos", 105, 287.5, { align: "center" });
    };

    drawOfficialHeaderAndFooter();

    let y = 36;
    doc.setTextColor(20, 25, 35);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("INFORME HISTÓRICO DE COMPORTAMIENTO DE INCENDIO", 14, y);
    y += 6;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(70, 80, 95);
    const issuedAt = new Intl.DateTimeFormat("es-VE", { dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const topTowns = hotspot.nearest_towns || nearestMainTowns(hotspot.lat, hotspot.lon, 3);
    const basinInfo = inferAndeanBasin(hotspot.lat, hotspot.lon);
    const streams = await fetchNearbyWaterways(hotspot.lat, hotspot.lon, 4000);
    const streamsText = streams.length > 0 ? streams.map((s) => s.name).join(", ") : "Sin cauces con nombre en 4 km";
    const townsText = topTowns.map((t, i) => `${i + 1}) ${t.name} (${t.distance_km} km)`).join("  ");
    doc.setTextColor(12, 30, 62);
    doc.text(`Zona: ${hotspot.zone} (${hotspot.state})  |  Coordenadas: ${hotspot.lat.toFixed(4)}°, ${hotspot.lon.toFixed(4)}°`, 14, y);
    y += 4.5;
    doc.setTextColor(0, 0, 0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(`3 ciudades cercanas: ${townsText}`, 14, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(12, 74, 110);
    doc.text(`Cuenca: ${basinInfo.name} (${basinInfo.system})  |  Quebradas/Ríos ≤ 4 km: ${streamsText}`, 14, y);
    doc.setFontSize(9);
    y += 5;
    doc.text(`Fecha de emisión del informe: ${issuedAt}  |  Ventana analizada: últimos 5 días (NASA FIRMS VIIRS)`, 14, y);
    y += 8;

    // Análisis de comportamiento en cuanto a área afectada
    const peakDay = dayEntries.reduce((max, d) => (d.areaHa > max.areaHa ? d : max), dayEntries[0]);
    const firstDay = dayEntries[0];
    const lastDay = dayEntries[dayEntries.length - 1];
    let trendText = "Actividad puntual en un solo día de detección.";
    if (dayEntries.length >= 2) {
      const diff = Number((lastDay.areaHa - firstDay.areaHa).toFixed(1));
      if (diff > 5) trendText = `Tendencia en EXPANSIÓN (+${diff} ha respecto al inicio del período).`;
      else if (diff < -5) trendText = `Tendencia en REDUCCIÓN (${diff} ha respecto al inicio del período).`;
      else trendText = `Tendencia ESTABILIZADA (variación de ${diff >= 0 ? "+" : ""}${diff} ha en el período).`;
    }

    doc.setFillColor(243, 246, 250);
    doc.rect(14, y, 182, 24, "F");
    doc.setDrawColor(200, 210, 225);
    doc.rect(14, y, 182, 24, "S");
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("RESUMEN DEL COMPORTAMIENTO DEL ÁREA AFECTADA", 18, y + 6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(`• Días con actividad detectada: ${dayEntries.length} día(s) | Pico máximo: ${peakDay.areaHa} ha (${peakDay.date})`, 18, y + 12);
    doc.text(`• Última jornada (${lastDay.date}): ~${lastDay.areaHa} ha (${lastDay.count} focos) | ${trendText}`, 18, y + 18);
    y += 30;

    // Tabla de evolución diaria
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("EVOLUCIÓN DIARIA DE SUPERFICIE DETECTADA", 14, y);
    y += 4;

    doc.setFillColor(30, 41, 59);
    doc.rect(14, y, 182, 7, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.5);
    doc.text("Fecha Satelital", 18, y + 5);
    doc.text("Focos VIIRS", 68, y + 5);
    doc.text("Área Est. (ha)", 106, y + 5);
    doc.text("Variación vs. Día Anterior", 144, y + 5);
    y += 7;

    doc.setFont("helvetica", "normal");
    dayEntries.forEach((d, idx) => {
      const prev = idx > 0 ? dayEntries[idx - 1] : null;
      const delta = prev ? Number((d.areaHa - prev.areaHa).toFixed(1)) : 0;
      const deltaStr = prev ? `${delta >= 0 ? "+" : ""}${delta} ha` : "Inicio";
      doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
      doc.rect(14, y, 182, 6.5, "F");
      doc.setTextColor(30, 41, 59);
      doc.text(d.date, 18, y + 4.5);
      doc.text(String(d.count), 68, y + 4.5);
      doc.text(`${d.areaHa} ha`, 106, y + 4.5);
      doc.text(deltaStr, 144, y + 4.5);
      y += 6.5;
    });
    y += 6;

    // Despliegue operativo si existe
    if (matchingEvents && matchingEvents.length > 0) {
      const latest = matchingEvents[0];
      const totalCombatHa = matchingEvents.reduce(
        (s, ev) => s + (ev.dailyProgress || []).reduce((ds, d) => ds + (Number(d.hectares) || 0), 0),
        0
      );
      const totalManHours = matchingEvents.reduce((s, ev) => s + calcManHours(ev), 0);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text("DESPLIEGUE DE BRIGADAS EN LA ZONA", 14, y);
      y += 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(`• Evento: ${latest.eventName} (${latest.state}${latest.municipality ? `, Mun. ${latest.municipality}` : ""}${latest.parish ? `, Parr. ${latest.parish}` : ""})`, 14, y);
      y += 4.5;
      doc.text(`• Combatientes: ${latest.fighters} | Horas-hombre: ${totalManHours.toFixed(1)} h-h | Superficie combatida: ${totalCombatHa.toFixed(1)} ha`, 14, y);
      y += 4.5;
      doc.text(`• Unidades: ${latest.units}`, 14, y);
      y += 8;
    }

    // Imágenes satelitales día por día
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text("REGISTRO VISUAL SATELITAL POR DÍA (CONTORNO DE PERÍMETRO)", 14, y);
    y += 5;

    for (const d of dayEntries) {
      const imgData = await renderSatelliteSnapshotDataUrl(
        d.pts,
        hotspot.lat,
        hotspot.lon,
        d.date,
        d.areaHa,
        logoImg
      );
      if (y + 88 > 270) {
        doc.addPage();
        drawOfficialHeaderAndFooter();
        y = 36;
      }
      doc.addImage(imgData, "JPEG", 14, y, 145, 86);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(60, 70, 85);
      doc.text(`Fecha: ${d.date}`, 163, y + 12);
      doc.text(`Focos: ${d.count}`, 163, y + 18);
      doc.text(`Área: ~${d.areaHa} ha`, 163, y + 24);
      y += 92;
    }

    const slug = hotspot.state.toLowerCase().replace(/\s+/g, "-");
    doc.save(`informe-incendio-pc-tachira-${slug}-${lastDay.date}.pdf`);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText;
    }
  }
}

// ==========================================
// CARGA DE PERÍMETRO GPS DE CAMPO (.geojson / .kml)
// ==========================================
const gpsPerimeterInput = document.getElementById("gpsPerimeterInput");
let fieldGpsLayer = HAS_LEAFLET && map ? L.layerGroup().addTo(map) : null;

function parseKmlRings(kmlText) {
  const xml = new DOMParser().parseFromString(kmlText, "text/xml");
  const coordsNodes = Array.from(xml.getElementsByTagName("coordinates"));
  const rings = [];
  for (const node of coordsNodes) {
    const pts = node.textContent
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [lon, lat] = pair.split(",").map(Number);
        return !Number.isNaN(lat) && !Number.isNaN(lon) ? [lat, lon] : null;
      })
      .filter(Boolean);
    if (pts.length >= 3) rings.push(pts);
  }
  return rings;
}

function parseGeoJsonRings(jsonObj) {
  const rings = [];
  const extract = (geom) => {
    if (!geom) return;
    if (geom.type === "Polygon" && Array.isArray(geom.coordinates?.[0])) {
      rings.push(geom.coordinates[0].map(([lon, lat]) => [lat, lon]));
    } else if (geom.type === "MultiPolygon" && Array.isArray(geom.coordinates)) {
      for (const poly of geom.coordinates) {
        if (Array.isArray(poly?.[0])) {
          rings.push(poly[0].map(([lon, lat]) => [lat, lon]));
        }
      }
    } else if (geom.type === "GeometryCollection") {
      (geom.geometries || []).forEach(extract);
    }
  };
  if (jsonObj.type === "FeatureCollection") {
    (jsonObj.features || []).forEach((f) => extract(f.geometry));
  } else if (jsonObj.type === "Feature") {
    extract(jsonObj.geometry);
  } else {
    extract(jsonObj);
  }
  return rings;
}

if (gpsPerimeterInput) {
  gpsPerimeterInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rings = file.name.toLowerCase().endsWith(".kml")
        ? parseKmlRings(text)
        : parseGeoJsonRings(JSON.parse(text));

      if (rings.length === 0) {
        alert("No se encontraron polígonos válidos en el archivo GPS.");
        return;
      }

      fieldGpsLayer?.clearLayers();
      let totalExactHa = 0;
      const boundsPts = [];
      for (const ring of rings) {
        const ha = polygonAreaHectares(ring);
        totalExactHa += ha;
        boundsPts.push(...ring);
        if (HAS_LEAFLET && fieldGpsLayer) {
          L.polygon(ring, {
            color: "#22c55e",
            weight: 3,
            fillColor: "#22c55e",
            fillOpacity: 0.25,
          })
            .bindTooltip(`Perímetro GPS (${file.name}): ${ha.toFixed(2)} ha exactas`)
            .addTo(fieldGpsLayer);
        }
      }
      if (HAS_LEAFLET && map && boundsPts.length > 0) {
        map.fitBounds(boundsPts, { padding: [30, 30] });
      }
      statusBanner.textContent = `Perímetro GPS de campo "${file.name}" cargado: superficie geodésica exacta = ${totalExactHa.toFixed(2)} ha.`;
      statusBanner.classList.remove("hidden");
    } catch (err) {
      alert(`Error leyendo archivo GPS: ${err.message}`);
    } finally {
      gpsPerimeterInput.value = "";
    }
  });
}

// ==========================================
// HERRAMIENTA INTERACTIVA DE MEDICIÓN (MÚLTIPLES TRAZOS)
// ==========================================
const measureDistBtn = document.getElementById("measureDistBtn");
const measureAreaBtn = document.getElementById("measureAreaBtn");
const drawSofocadoBtn = document.getElementById("drawSofocadoBtn");
const reportFireDrawBtn = document.getElementById("reportFireDrawBtn");
const saveFireActiveBtn = document.getElementById("saveFireActiveBtn");
const saveFireExtinguishedBtn = document.getElementById("saveFireExtinguishedBtn");
const measureSaveBtn = document.getElementById("measureSaveBtn");
const measureClearBtn = document.getElementById("measureClearBtn");
const measureResultEl = document.getElementById("measureResult");

let measureMode = null; // "distance" | "area" | "reportFire" | null
let measurePoints = [];
let completedMeasurements = [];
let measureLayer = HAS_LEAFLET && map ? L.layerGroup().addTo(map) : null;

function calcPolylineKm(pts) {
  let totalKm = 0;
  for (let i = 1; i < pts.length; i++) {
    totalKm += haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  }
  return totalKm;
}

function finalizeCurrentMeasurement() {
  if (measureMode === "distance" && measurePoints.length >= 2) {
    const totalKm = calcPolylineKm(measurePoints);
    completedMeasurements.push({
      type: "distance",
      points: [...measurePoints],
      label: `${totalKm.toFixed(2)} km (${Math.round(totalKm * 1000)} m)`,
    });
    measurePoints = [];
    return true;
  }
  if (measureMode === "area" && measurePoints.length >= 3) {
    const ha = polygonAreaHectares(measurePoints);
    completedMeasurements.push({
      type: "area",
      points: [...measurePoints],
      label: `${ha.toFixed(2)} ha (${(ha / 100).toFixed(3)} km²)`,
    });
    measurePoints = [];
    return true;
  }
  return false;
}

function setMeasureMode(mode) {
  // Si ya había un trazo válido en curso, fijarlo automáticamente antes de cambiar o cerrar
  finalizeCurrentMeasurement();

  if (measureMode === mode) {
    measureMode = null;
  } else {
    measureMode = mode;
    measurePoints = [];
    if (measureResultEl) {
      measureResultEl.textContent =
        mode === "distance"
          ? "Haz clic en el mapa para medir distancia..."
          : mode === "reportFire"
          ? "Haz clic en 3+ puntos del incendio activo y guarda..."
          : mode === "drawSofocado"
          ? "Haz clic en 3+ puntos para trazar el área sofocada..."
          : "Haz clic en 3+ puntos para medir área...";
      measureResultEl.classList.remove("hidden");
    }
    measureClearBtn?.classList.remove("hidden");
  }

  measureDistBtn?.classList.toggle("active", measureMode === "distance");
  measureAreaBtn?.classList.toggle("active", measureMode === "area");
  reportFireDrawBtn?.classList.toggle("active", measureMode === "reportFire");
  drawSofocadoBtn?.classList.toggle("active", measureMode === "drawSofocado");
  document.body.classList.toggle("measuring-active", Boolean(measureMode));
  const mapEl = document.getElementById("map");
  if (mapEl) mapEl.style.cursor = measureMode ? "crosshair" : "";
  updateMeasurementDraw();
}

function drawMeasurementShape(item, isCompleted) {
  const color = item.type === "distance" ? "#0c1e3e" : "#b45309";
  item.points.forEach((pt) => {
    L.circleMarker(pt, {
      radius: isCompleted ? 3.5 : 4.5,
      color,
      weight: 2,
      fillColor: "#fbbf24",
      fillOpacity: 1,
      interactive: false,
    }).addTo(measureLayer);
  });

  if (item.type === "distance" && item.points.length >= 2) {
    L.polyline(item.points, {
      color,
      weight: 3,
      dashArray: isCompleted ? undefined : "6, 4",
      interactive: false,
    }).addTo(measureLayer);
  } else if ((item.type === "area" || item.type === "reportFire" || item.type === "drawSofocado") && item.points.length >= 3) {
    const fColor = item.type === "reportFire" ? "#ef4444" : item.type === "drawSofocado" ? "#22c55e" : "#fbbf24";
    const bColor = item.type === "reportFire" ? "#dc2626" : item.type === "drawSofocado" ? "#16a34a" : color;
    L.polygon(item.points, {
      color: bColor,
      weight: 2.5,
      fillColor: fColor,
      fillOpacity: isCompleted ? 0.2 : 0.28,
      interactive: false,
    }).addTo(measureLayer);
  }

  if (isCompleted && item.label && item.points.length >= 2) {
    const avgLat = item.points.reduce((s, p) => s + p[0], 0) / item.points.length;
    const avgLon = item.points.reduce((s, p) => s + p[1], 0) / item.points.length;
    const badge = L.divIcon({
      className: "measure-pin-label",
      html: `<div style="background:rgba(255,255,255,0.95);color:#000000;border:2px solid ${color};border-radius:999px;padding:2px 8px;font-size:11px;font-weight:900;white-space:nowrap;box-shadow:0 2px 4px rgba(0,0,0,0.35);">${item.label}</div>`,
      iconSize: [0, 0],
      iconAnchor: [40, 10],
    });
    L.marker([avgLat, avgLon], { icon: badge, interactive: false }).addTo(measureLayer);
  }
}

function updateMeasurementDraw() {
  if (!HAS_LEAFLET || !measureLayer) return;
  measureLayer.clearLayers();

  for (const item of completedMeasurements) {
    drawMeasurementShape(item, true);
  }

  if (measureMode && measurePoints.length > 0) {
    drawMeasurementShape({ type: measureMode, points: measurePoints }, false);
  }

  const canSave =
    (measureMode === "distance" && measurePoints.length >= 2) ||
    (measureMode === "area" && measurePoints.length >= 3);
  const canSaveActive = measureMode === "reportFire" && measurePoints.length >= 1;
  const canSaveSofocado = measureMode === "drawSofocado" && measurePoints.length >= 3;
  measureSaveBtn?.classList.toggle("hidden", !canSave);
  saveFireActiveBtn?.classList.toggle("hidden", !canSaveActive);
  saveFireExtinguishedBtn?.classList.toggle("hidden", !canSaveSofocado);
  measureClearBtn?.classList.toggle(
    "hidden",
    !measureMode && completedMeasurements.length === 0 && measurePoints.length === 0
  );

  if (measureMode === "distance" && measurePoints.length >= 2) {
    const totalKm = calcPolylineKm(measurePoints);
    if (measureResultEl) {
      measureResultEl.textContent = `Actual: ${totalKm.toFixed(2)} km (${Math.round(totalKm * 1000)} m) • Fijas: ${completedMeasurements.length}`;
      measureResultEl.classList.remove("hidden");
    }
  } else if (measureMode === "area" && measurePoints.length >= 3) {
    const ha = polygonAreaHectares(measurePoints);
    if (measureResultEl) {
      measureResultEl.textContent = `Actual: ${ha.toFixed(2)} ha (${(ha / 100).toFixed(3)} km²) • Fijas: ${completedMeasurements.length}`;
      measureResultEl.classList.remove("hidden");
    }
  } else if ((measureMode === "reportFire" || measureMode === "drawSofocado") && measurePoints.length >= 3) {
    const ha = polygonAreaHectares(measurePoints);
    if (measureResultEl) {
      measureResultEl.textContent =
        measureMode === "drawSofocado"
          ? `Área sofocada: ${ha.toFixed(2)} ha (${measurePoints.length} puntos)`
          : `Área trazada: ${ha.toFixed(2)} ha (${measurePoints.length} vértices)`;
      measureResultEl.classList.remove("hidden");
    }
  } else if ((measureMode === "reportFire" || measureMode === "drawSofocado") && measurePoints.length >= 1) {
    if (measureResultEl) {
      measureResultEl.textContent =
        measureMode === "drawSofocado"
          ? `Punto ${measurePoints.length}/3 — sigue marcando el perímetro sofocado...`
          : `Ubicación marcada (${measurePoints.length} pto). Agrega más puntos para trazar área o guarda.`;
      measureResultEl.classList.remove("hidden");
    }
  } else if (completedMeasurements.length > 0 && !measureMode && measureResultEl) {
    measureResultEl.textContent = `${completedMeasurements.length} mediciones en mapa`;
    measureResultEl.classList.remove("hidden");
  }
}

if (HAS_LEAFLET && map) {
  map.on("click", (e) => {
    if (!measureMode) return;
    measurePoints.push([e.latlng.lat, e.latlng.lng]);
    updateMeasurementDraw();
  });
}

measureDistBtn?.addEventListener("click", () => setMeasureMode("distance"));
measureAreaBtn?.addEventListener("click", () => setMeasureMode("area"));
drawSofocadoBtn?.addEventListener("click", () => setMeasureMode("drawSofocado"));
reportFireDrawBtn?.addEventListener("click", () => setMeasureMode("reportFire"));
measureSaveBtn?.addEventListener("click", () => {
  if (finalizeCurrentMeasurement()) {
    if (measureResultEl) {
      measureResultEl.textContent = `Trazo fijado (${completedMeasurements.length}). Haz clic para iniciar otro...`;
    }
    updateMeasurementDraw();
  }
});
measureClearBtn?.addEventListener("click", () => {
  measureMode = null;
  measurePoints = [];
  completedMeasurements = [];
  measureLayer?.clearLayers();
  measureDistBtn?.classList.remove("active");
  measureAreaBtn?.classList.remove("active");
  reportFireDrawBtn?.classList.remove("active");
  drawSofocadoBtn?.classList.remove("active");
  document.body.classList.remove("measuring-active");
  measureSaveBtn?.classList.add("hidden");
  measureClearBtn?.classList.add("hidden");
  measureResultEl?.classList.add("hidden");
  const mapEl = document.getElementById("map");
  if (mapEl) mapEl.style.cursor = "";
});

// ==========================================
// RESTAURAR EXCLUIDOS Y REPORTE ESTADAL PDF
// ==========================================
const restoreExcludedBtn = document.getElementById("restoreExcludedBtn");
const stateReportPdfBtn = document.getElementById("stateReportPdfBtn");

restoreExcludedBtn?.addEventListener("click", () => {
  excludedHotspotIds.clear();
  restoreExcludedBtn.classList.add("hidden");
  loadMonitorData();
});

async function exportStateActiveFiresPdf() {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert("La librería PDF aún está cargando. Intenta de nuevo en unos segundos.");
    return;
  }
  if (!lastMonitorData) {
    alert("Espera a que terminen de cargar los datos del monitor.");
    return;
  }

  const origText = stateReportPdfBtn ? stateReportPdfBtn.textContent : "";
  if (stateReportPdfBtn) {
    stateReportPdfBtn.disabled = true;
    stateReportPdfBtn.textContent = "Generando PDF...";
  }

  try {
    const selectedState = stateFilterEl?.value || "all";
    const stateLabel = selectedState === "all" ? "ZONA ANDINA (TÁCHIRA, MÉRIDA Y TRUJILLO)" : `ESTADO ${selectedState.toUpperCase()}`;
    const hotspots = lastMonitorData.hotspots || [];
    const clusters = clusterHotspots(hotspots, 2.0);

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const [gobLogo, pcLogo, foot1, foot2] = await Promise.all([
      loadImageAsDataUrl("./assets/header-logo-1.png", "PNG"),
      loadImageAsDataUrl("./assets/header-logo-2.png", "PNG"),
      loadImageAsDataUrl("./assets/footer-logo-1.png", "PNG"),
      loadImageAsDataUrl("./assets/footer-logo-2.png", "PNG"),
    ]);

    const drawHeaderFooter = () => {
      if (gobLogo.dataUrl) {
        const gH = 9.5;
        const gW = gobLogo.h ? (gobLogo.w / gobLogo.h) * gH : 36;
        doc.addImage(gobLogo.dataUrl, "PNG", 12, 7, Math.min(gW, 38), gH);
      }
      if (pcLogo.dataUrl) {
        const pH = 18;
        const pW = pcLogo.h ? (pcLogo.w / pcLogo.h) * pH : 16;
        doc.addImage(pcLogo.dataUrl, "PNG", 198 - pW, 5.5, pW, pH);
      }
      doc.setTextColor(15, 23, 42);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.6);
      doc.text("REPÚBLICA BOLIVARIANA DE VENEZUELA", 112, 8.5, { align: "center" });
      doc.text("GOBERNACIÓN DEL ESTADO TÁCHIRA", 112, 12.2, { align: "center" });
      doc.setFontSize(7.1);
      doc.text("INSTITUTO AUTÓNOMO DE PROTECCIÓN CIVIL DEL ESTADO TÁCHIRA", 112, 15.9, { align: "center" });
      doc.setFontSize(7.6);
      doc.text("INAPROCET", 112, 19.6, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.1);
      doc.text("RIF: G-20004480-2", 112, 23.0, { align: "center" });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.text("DEPARTAMENTO DE OPERACIONES Y COMUNICACIONES", 112, 26.6, { align: "center" });
      doc.setDrawColor(249, 115, 22);
      doc.setLineWidth(0.7);
      doc.line(12, 29.5, 198, 29.5);

      doc.setDrawColor(200, 210, 225);
      doc.setLineWidth(0.35);
      doc.line(12, 275, 198, 275);
      if (foot1.dataUrl) {
        const f1H = 10;
        const f1W = foot1.h ? (foot1.w / foot1.h) * f1H : 22;
        doc.addImage(foot1.dataUrl, "PNG", 12, 278, Math.min(f1W, 28), f1H);
      }
      if (foot2.dataUrl) {
        const f2H = 10;
        const f2W = foot2.h ? (foot2.w / foot2.h) * f2H : 22;
        doc.addImage(foot2.dataUrl, "PNG", 198 - Math.min(f2W, 28), 278, Math.min(f2W, 28), f2H);
      }
      doc.setTextColor(75, 85, 99);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.6);
      doc.text("Dirección: Sector Pueblo Nuevo, frente a la Plaza Monumental de Toros, San Cristóbal, Estado Táchira.", 105, 280.5, { align: "center" });
      doc.text("Contacto: (58-276) 5165460- 3531907. Correo: inaprocetpotencia@gmail.com – contacto@proteccionciviltachira.com", 105, 284, { align: "center" });
      doc.text("Web: http://www.proteccionciviltachira.com  |  © 2026 Lcdo. Esp. Denny Lagos", 105, 287.5, { align: "center" });
    };

    drawHeaderFooter();

    let y = 36;
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    const titleLines = doc.splitTextToSize(`REPORTE ESTADAL DE INCENDIOS ACTIVOS — ${stateLabel}`, 182);
    doc.text(titleLines, 14, y);
    y += titleLines.length * 4.8 + 1.5;

    const issuedAt = new Intl.DateTimeFormat("es-VE", { dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const windowDays = daysSelectEl?.value || "1";
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(70, 80, 95);
    doc.text(`Emitido: ${issuedAt}  |  Ventana satelital: últimas ${windowDays === "1" ? "24 horas" : `${windowDays} días`} (Excluye Colombia y zonas fuera de jurisdicción)`, 14, y);
    y += 7;

    // Resumen ejecutivo
    const s = lastMonitorData.summary || {};
    doc.setFillColor(243, 246, 250);
    doc.rect(14, y, 182, 20, "F");
    doc.setDrawColor(200, 210, 225);
    doc.rect(14, y, 182, 20, "S");
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("RESUMEN CONSOLIDADO", 18, y + 6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.text(`• Incendios / Zonas activas: ${clusters.length} (${hotspots.length} detecciones VIIRS)  |  Superficie estimada: ${s.total_affected_ha ?? 0} ha`, 18, y + 11.5);
    doc.text(`• Riesgo Alto/Extremo: ${s.high_risk_count ?? 0}  |  Temp. prom: ${s.avg_temperature_c ?? "--"} °C  |  Humedad: ${s.avg_humidity_pct ?? "--"}%  |  Viento máx: ${s.max_wind_kmh ?? "--"} km/h`, 18, y + 16.5);
    y += 26;

    // Tabla de incendios activos
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("DETALLE DE INCENDIOS ACTIVOS EN JURISDICCIÓN", 14, y);
    y += 4;

    const drawTableHead = () => {
      doc.setFillColor(30, 41, 59);
      doc.rect(14, y, 182, 7, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.text("#", 16, y + 4.8);
      doc.text("Estado / Coord.", 23, y + 4.8);
      doc.text("Ciudad Cercana", 62, y + 4.8);
      doc.text("Cuenca Hidrográfica", 104, y + 4.8);
      doc.text("Área (ha)", 152, y + 4.8);
      doc.text("Riesgo", 174, y + 4.8);
      y += 7;
    };

    drawTableHead();
    doc.setFont("helvetica", "normal");

    if (clusters.length === 0) {
      doc.setTextColor(70, 80, 95);
      doc.text("Sin incendios activos detectados en esta jurisdicción para la ventana seleccionada.", 16, y + 6);
      y += 10;
    } else {
      clusters.forEach((group, idx) => {
        if (y + 8 > 268) {
          doc.addPage();
          drawHeaderFooter();
          y = 36;
          drawTableHead();
          doc.setFont("helvetica", "normal");
        }
        const rep = group[0];
        const town = rep.nearest_town || nearestMainTown(rep.lat, rep.lon);
        const basin = inferAndeanBasin(rep.lat, rep.lon);
        const areaHa = Number(group.reduce((acc, g) => acc + g.area_ha, 0).toFixed(1));
        const maxRisk = group.some((g) => g.risk.level === "Extremo")
          ? "Extremo"
          : group.some((g) => g.risk.level === "Alto")
          ? "Alto"
          : group.some((g) => g.risk.level === "Moderado")
          ? "Moderado"
          : "Bajo";

        doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
        doc.rect(14, y, 182, 6.5, "F");
        doc.setTextColor(15, 23, 42);
        doc.setFontSize(7.6);
        doc.text(String(idx + 1), 16, y + 4.5);
        doc.text(`${rep.state} (${rep.lat.toFixed(2)}, ${rep.lon.toFixed(2)})`, 23, y + 4.5);
        doc.text(`${town.name} (${town.distance_km} km)`.slice(0, 24), 62, y + 4.5);
        doc.text(basin.name.replace("Cuenca del ", "").slice(0, 26), 104, y + 4.5);
        doc.text(`${areaHa} ha (${group.length})`, 152, y + 4.5);
        doc.text(maxRisk, 174, y + 4.5);
        y += 6.5;
      });
    }

    y += 7;
    // Despliegue de brigadas en el estado
    const allEvents = loadResponseEvents();
    const stateEvents =
      selectedState === "all"
        ? allEvents
        : allEvents.filter((ev) => (ev.state || "").toLowerCase() === selectedState.toLowerCase());

    if (stateEvents.length > 0) {
      if (y + 24 > 268) {
        doc.addPage();
        drawHeaderFooter();
        y = 36;
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text("DESPLIEGUE DE PERSONAL Y UNIDADES REGISTRADAS", 14, y);
      y += 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.2);
      for (const ev of stateEvents) {
        if (y + 10 > 268) {
          doc.addPage();
          drawHeaderFooter();
          y = 36;
        }
        const evHa = (ev.dailyProgress || []).reduce((acc, d) => acc + (Number(d.hectares) || 0), 0);
        const hh = calcManHours(ev);
        doc.text(
          `• ${ev.eventName} (${ev.state}${ev.municipality ? `, Mun. ${ev.municipality}` : ""}): ${ev.fighters} comb. (${hh.toFixed(1)} h-h) | ${evHa.toFixed(1)} ha combatidas | ${ev.units}`,
          14,
          y,
          { maxWidth: 182 }
        );
        y += 8;
      }
    }

    // Imágenes de mapa por cada incendio / jurisdicción activa
    if (clusters.length > 0) {
      y += 4;
      if (y + 92 > 268) {
        doc.addPage();
        drawHeaderFooter();
        y = 36;
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text("MAPAS DE PERÍMETROS ACTIVOS POR JURISDICCIÓN (OPENTOPOMAP)", 14, y);
      y += 5;

      const clustersToDraw = clusters.slice(0, 12);
      for (let idx = 0; idx < clustersToDraw.length; idx++) {
        const group = clustersToDraw[idx];
        const rep = group[0];
        const town = rep.nearest_town || nearestMainTown(rep.lat, rep.lon);
        const basin = inferAndeanBasin(rep.lat, rep.lon);
        const areaHa = Number(group.reduce((acc, g) => acc + g.area_ha, 0).toFixed(1));
        const maxRisk = group.some((g) => g.risk.level === "Extremo")
          ? "Extremo"
          : group.some((g) => g.risk.level === "Alto")
          ? "Alto"
          : group.some((g) => g.risk.level === "Moderado")
          ? "Moderado"
          : "Bajo";
        const dateLabel = rep.acq_date || new Date().toISOString().slice(0, 10);

        const imgData = await renderSatelliteSnapshotDataUrl(
          group,
          rep.lat,
          rep.lon,
          dateLabel,
          areaHa,
          pcLogo.img
        );

        if (y + 84 > 268) {
          doc.addPage();
          drawHeaderFooter();
          y = 36;
        }
        doc.addImage(imgData, "JPEG", 14, y, 134, 79);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(15, 23, 42);
        doc.text(`Incendio #${idx + 1} — ${rep.state}`, 152, y + 8);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.8);
        doc.setTextColor(55, 65, 81);
        doc.text(`Fecha: ${dateLabel}`, 152, y + 14);
        doc.text(`Focos: ${group.length} | Área: ~${areaHa} ha`, 152, y + 19.5);
        doc.text(`Riesgo: ${maxRisk}`, 152, y + 25);
        doc.text(`Cerca de: ${town.name} (${town.distance_km} km)`, 152, y + 30.5, { maxWidth: 46 });
        doc.text(`Cuenca: ${basin.name.replace("Cuenca del ", "")}`, 152, y + 39.5, { maxWidth: 46 });
        y += 84;
      }
    }

    const slug = selectedState === "all" ? "andes" : selectedState.toLowerCase();
    const dateSlug = new Date().toISOString().slice(0, 10);
    doc.save(`reporte-estadal-${slug}-${dateSlug}.pdf`);
  } finally {
    if (stateReportPdfBtn) {
      stateReportPdfBtn.disabled = false;
      stateReportPdfBtn.textContent = origText;
    }
  }
}

stateReportPdfBtn?.addEventListener("click", exportStateActiveFiresPdf);

// ==========================================
// ARRASTRAR PANEL FLOTANTE DEL INCENDIO
// ==========================================
(function enableDraggableOverlay() {
  if (!mapIncidentOverlay) return;
  const header = mapIncidentOverlay.querySelector(".map-overlay-header");
  if (!header) return;

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  header.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const parent = mapIncidentOverlay.parentElement;
    if (!parent) return;

    isDragging = true;
    const rect = mapIncidentOverlay.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();

    origLeft = rect.left - parentRect.left;
    origTop = rect.top - parentRect.top;
    startX = e.clientX;
    startY = e.clientY;

    mapIncidentOverlay.style.left = `${origLeft}px`;
    mapIncidentOverlay.style.top = `${origTop}px`;
    mapIncidentOverlay.style.right = "auto";
    mapIncidentOverlay.style.bottom = "auto";

    header.setPointerCapture(e.pointerId);
  });

  header.addEventListener("pointermove", (e) => {
    if (!isDragging) return;
    const parent = mapIncidentOverlay.parentElement;
    if (!parent) return;

    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const maxLeft = Math.max(0, parent.clientWidth - mapIncidentOverlay.offsetWidth);
    const maxTop = Math.max(0, parent.clientHeight - mapIncidentOverlay.offsetHeight);

    const newLeft = Math.max(0, Math.min(maxLeft, origLeft + dx));
    const newTop = Math.max(0, Math.min(maxTop, origTop + dy));
    mapIncidentOverlay.style.left = `${newLeft}px`;
    mapIncidentOverlay.style.top = `${newTop}px`;
  });

  const stopDrag = (e) => {
    if (!isDragging) return;
    isDragging = false;
    try {
      header.releasePointerCapture(e.pointerId);
    } catch {
      // Ignorar si ya fue liberado
    }
  };

  header.addEventListener("pointerup", stopDrag);
  header.addEventListener("pointercancel", stopDrag);
})();

// ==========================================
// INCENDIOS DE VEGETACIÓN REPORTADOS / ÁREAS SOFOCADAS (FIRESTORE)
// ==========================================
function loadFieldFiresLocal() {
  if (Array.isArray(fieldFiresCache)) return fieldFiresCache;
  try {
    const raw = localStorage.getItem(FIELD_FIRES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFieldFiresLocal(items) {
  fieldFiresCache = items;
  try {
    localStorage.setItem(FIELD_FIRES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignorar si está bloqueado
  }
}

async function upsertFieldFireInCloud(fireDoc) {
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection("field_fires").doc(fireDoc.id).set(fireDoc);
  } catch (err) {
    console.error("Error guardando incendio en Firestore:", err);
    if (statusBanner) {
      statusBanner.textContent = `No se pudo guardar en la nube (${err.code || err.message}).`;
      statusBanner.classList.remove("hidden");
    }
  }
}

async function deleteFieldFireInCloud(fireId) {
  if (!firestoreDb) return;
  try {
    await firestoreDb.collection("field_fires").doc(fireId).delete();
  } catch (err) {
    console.error("Error eliminando incendio en Firestore:", err);
  }
}

function renderFieldFiresOnMap() {
  if (!HAS_LEAFLET || !fieldFiresLayer) return;
  fieldFiresLayer.clearLayers();
  const fires = loadFieldFiresLocal();

  for (const fire of fires) {
    const isSofocado = fire.status === "sofocado";
    const color = isSofocado ? "#22c55e" : "#ef4444";
    const latLngs = (fire.polygon || []).map((p) => [p.lat, p.lon]);
    if (latLngs.length < 3) continue;

    const poly = L.polygon(latLngs, {
      color,
      weight: 2.5,
      dashArray: isSofocado ? undefined : "6, 4",
      fillColor: color,
      fillOpacity: isSofocado ? 0.25 : 0.28,
    }).addTo(fieldFiresLayer);

    const statusText = isSofocado ? "✅ ÁREA SOFOCADA" : "🔥 INCENDIO ACTIVO";
    poly.bindTooltip(`${statusText}: ${fire.title} • ${Number(fire.areaHa).toFixed(2)} ha`);

    poly.on("click", async () => {
      const weather = await fetchOpenMeteoClient(fire.centerLat, fire.centerLon);
      const towns = nearestMainTowns(fire.centerLat, fire.centerLon, 3);
      const syntheticHotspot = {
        id: fire.id,
        lat: fire.centerLat,
        lon: fire.centerLon,
        state: fire.state,
        zone: `${fire.title} (${isSofocado ? "SOFOCADO" : "ACTIVO"})`,
        frp: 15,
        satellite: "Registro de Campo PC",
        acq_date: (fire.reportedAt || "").slice(0, 10),
        acq_datetime: formatDateTimeShort(fire.reportedAt),
        reportedAt: fire.reportedAt,
        extinguishedAt: fire.extinguishedAt || null,
        isFieldFire: true,
        fieldFireDoc: fire,
        weather,
        risk: { level: isSofocado ? "Bajo" : "Alto", score: isSofocado ? 20 : 65 },
        nearest_protected: nearestProtectedArea(fire.centerLat, fire.centerLon),
        nearest_towns: towns,
      };
      showMapIncidentOverlay(syntheticHotspot, fire.areaHa, 1, latLngs, [fire.id]);
    });
  }
}

function handleSaveFieldFire(targetStatus) {
  if (measurePoints.length === 0) return;

  let polyCoords = [...measurePoints];
  if (polyCoords.length < 3) {
    // Si solo marcó 1 o 2 puntos, generar un polígono base de ~2 ha alrededor
    const [pLat, pLon] = polyCoords[0];
    polyCoords = [
      destinationPoint(pLat, pLon, 315, 0.1),
      destinationPoint(pLat, pLon, 45, 0.1),
      destinationPoint(pLat, pLon, 135, 0.1),
      destinationPoint(pLat, pLon, 225, 0.1),
    ];
  }

  const areaHa = polygonAreaHectares(polyCoords);
  const centerLat = polyCoords.reduce((s, p) => s + p[0], 0) / polyCoords.length;
  const centerLon = polyCoords.reduce((s, p) => s + p[1], 0) / polyCoords.length;
  const rawState = inferState(centerLat, centerLon);
  const state = ["Táchira", "Mérida", "Trujillo"].includes(rawState) ? rawState : "Táchira";

  const defaultName =
    targetStatus === "sofocado" ? "Área sofocada de vegetación" : "Incendio de vegetación";
  const title = prompt(
    `Nombre / sector del ${targetStatus === "sofocado" ? "área sofocada" : "incendio"} (${areaHa.toFixed(2)} ha):`,
    defaultName
  );
  if (!title || !title.trim()) return;

  const nowIso = getLocalIsoNow();
  const newFire = {
    id: `fire-${Date.now()}`,
    title: title.trim().slice(0, 180),
    state,
    status: targetStatus,
    areaHa: Number(areaHa.toFixed(2)),
    centerLat: Number(centerLat.toFixed(5)),
    centerLon: Number(centerLon.toFixed(5)),
    polygon: polyCoords.map(([lat, lon]) => ({
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
    })),
    reportedAt: nowIso,
    ...(targetStatus === "sofocado" ? { extinguishedAt: nowIso } : {}),
  };

  const next = [newFire, ...loadFieldFiresLocal()];
  saveFieldFiresLocal(next);
  upsertFieldFireInCloud(newFire);
  renderFieldFiresOnMap();

  measureMode = null;
  measurePoints = [];
  measureLayer?.clearLayers();
  reportFireDrawBtn?.classList.remove("active");
  drawSofocadoBtn?.classList.remove("active");
  document.body.classList.remove("measuring-active");
  saveFireActiveBtn?.classList.add("hidden");
  saveFireExtinguishedBtn?.classList.add("hidden");
  measureClearBtn?.classList.add("hidden");
  if (measureResultEl) {
    measureResultEl.textContent =
      targetStatus === "sofocado"
        ? `✅ Área sofocada guardada (${newFire.areaHa} ha)`
        : `🔥 Incendio reportado guardado (${newFire.areaHa} ha)`;
    measureResultEl.classList.remove("hidden");
  }
  const mapEl = document.getElementById("map");
  if (mapEl) mapEl.style.cursor = "";
}

saveFireActiveBtn?.addEventListener("click", () => handleSaveFieldFire("activo"));
saveFireExtinguishedBtn?.addEventListener("click", () => handleSaveFieldFire("sofocado"));

function initFieldFiresSync() {
  renderFieldFiresOnMap();
  if (!firestoreDb) return;
  firestoreDb.collection("field_fires").onSnapshot(
    (snapshot) => {
      const items = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      items.sort((a, b) => String(b.reportedAt || "").localeCompare(String(a.reportedAt || "")));
      saveFieldFiresLocal(items);
      renderFieldFiresOnMap();
    },
    () => {
      // Mantiene caché local si hay fallo temporal de red
    }
  );
}

initFieldFiresSync();
