"use strict";

// 대한민국 전체 보기와 분석 원에 사용할 기본 설정입니다.
const KOREA_VIEW = {
  center: [36.5, 127.8],
  zoom: 7,
};
const ANALYSIS_RADIUS_METERS = 200;
const KOREA_BOUNDS = {
  south: 33,
  north: 39,
  west: 124,
  east: 132,
};

const latitudeInput = document.getElementById("latitude");
const longitudeInput = document.getElementById("longitude");
const statusMessage = document.getElementById("status-message");
const coordinateReadout = document.getElementById("coordinate-readout");
const mapHint = document.getElementById("map-hint");
let analysisAreaApplied = false;
let analysisAreaLocked = false;
let mapPickHandler = null;
const areaChangeValidators = [];

// Leaflet 지도를 대한민국 전체가 보이도록 초기화합니다.
const map = L.map("map", {
  zoomControl: true,
  scrollWheelZoom: true,
}).setView(KOREA_VIEW.center, KOREA_VIEW.zoom);
const analysisMarkerPane = map.createPane("analysisMarkerPane");
analysisMarkerPane.style.zIndex = "450";
const mapOverlays = new Map();
const suspendedOverlays = new Map();
const mapContainer = map.getContainer();

if ("ResizeObserver" in window) {
  const mapResizeObserver = new ResizeObserver(function () {
    if (mapContainer.clientWidth && mapContainer.clientHeight) {
      map.invalidateSize({ animate: false, debounceMoveend: true });
    }
  });
  mapResizeObserver.observe(mapContainer);
}
let coordinatePickEnabled = true;

// 한 번 생성한 레이어 그룹을 등록해 탭 간 동일한 Leaflet 객체를 공유합니다.
function registerOverlay(key, layer, initiallyVisible) {
  if (mapOverlays.has(key)) {
    throw new Error(`지도 레이어 키가 중복되었습니다: ${key}`);
  }
  mapOverlays.set(key, layer);
  if (initiallyVisible) {
    map.addLayer(layer);
  }
  return layer;
}

// 결과 지도 레이어의 표시 상태를 변경합니다.
function setOverlayVisibility(key, visible) {
  const layer = mapOverlays.get(key);
  if (!layer) {
    return false;
  }
  if (suspendedOverlays.has(key)) {
    suspendedOverlays.set(key, Boolean(visible));
    return true;
  }
  if (visible && !map.hasLayer(layer)) {
    map.addLayer(layer);
  } else if (!visible && map.hasLayer(layer)) {
    map.removeLayer(layer);
  }
  return true;
}

function isOverlayVisible(key) {
  const layer = mapOverlays.get(key);
  return Boolean(layer && map.hasLayer(layer));
}

function setOverlaySuspended(key, suspended) {
  if (suspended && !suspendedOverlays.has(key)) {
    const visible = isOverlayVisible(key);
    setOverlayVisibility(key, false);
    suspendedOverlays.set(key, visible);
  } else if (!suspended && suspendedOverlays.has(key)) {
    const visible = suspendedOverlays.get(key);
    suspendedOverlays.delete(key);
    setOverlayVisibility(key, visible);
  }
}

function getOverlayLayer(key) {
  return mapOverlays.get(key) || null;
}

// OpenStreetMap 타일과 지도 데이터 출처를 표시합니다.
const tileStatus = document.getElementById("map-tile-status");
let tileLoadFailed = false;
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap 기여자</a>',
}).on("loading", function () {
  tileLoadFailed = false;
}).on("tileerror", function () {
  tileLoadFailed = true;
  tileStatus.hidden = false;
}).on("load", function () {
  tileStatus.hidden = !tileLoadFailed;
}).addTo(map);

// 지도의 축척을 미터 단위로 표시합니다.
L.control.scale({
  imperial: false,
  metric: true,
  position: "bottomleft",
}).addTo(map);

// 선택된 좌표와 반경 200m 원을 표시할 지도 레이어입니다.
const markerIcon = L.divIcon({
  className: "",
  html: '<span class="analysis-marker" aria-hidden="true"></span>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});
const analysisLayerGroup = registerOverlay("analysis", L.layerGroup(), true);
const analysisMarker = L.marker(KOREA_VIEW.center, {
  icon: markerIcon,
  pane: "analysisMarkerPane",
  keyboard: false,
  title: "분석 중심 좌표",
  bubblingMouseEvents: true,
}).addTo(analysisLayerGroup);
const analysisCircle = L.circle(KOREA_VIEW.center, {
  radius: ANALYSIS_RADIUS_METERS,
  color: "#38ad82",
  weight: 2,
  opacity: 0.95,
  fillColor: "#6be0b2",
  fillOpacity: 0.17,
}).addTo(analysisLayerGroup);

// 좌표를 대한민국 범위와 위·경도 유효 범위에 맞게 검증합니다.
function validateCoordinates(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return "위도와 경도를 모두 숫자로 입력해 주세요.";
  }

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return "위도는 -90~90, 경도는 -180~180 범위로 입력해 주세요.";
  }

  if (
    latitude < KOREA_BOUNDS.south ||
    latitude > KOREA_BOUNDS.north ||
    longitude < KOREA_BOUNDS.west ||
    longitude > KOREA_BOUNDS.east
  ) {
    return "Phase 1에서는 대한민국 범위의 좌표만 사용할 수 있습니다.";
  }

  return "";
}

// 새 분석 영역 안에 기존 지도 객체를 유지할 수 있는 검사기를 등록합니다.
function setAreaChangeValidator(validator) {
  areaChangeValidators.push(validator);
}

// 등록된 Situation이 새 분석 영역 안에 남는지 순서대로 검사합니다.
function getAreaChangeError(latitude, longitude) {
  for (const validator of areaChangeValidators) {
    const errorMessage = validator(latitude, longitude);
    if (errorMessage) {
      return errorMessage;
    }
  }
  return "";
}

// 지도 클릭을 Situation 또는 Station의 위치 선택 모드로 전환합니다.
function startLocationPick(entityLabel, handler) {
  if (mapPickHandler) {
    cancelLocationPick();
  }
  mapPickHandler = handler;
  const arrow = document.createElement("span");
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "↖";
  mapHint.replaceChildren(arrow, ` 지도에서 ${entityLabel} 위치를 클릭하세요`);
  statusMessage.textContent = `${entityLabel} 위치 선택 모드입니다. 지도를 클릭하거나 다른 선택 버튼을 누르세요.`;
  statusMessage.dataset.state = "";
}

// 진행 중인 위치 선택을 취소하고 기본 지도 클릭 모드로 돌아갑니다.
function cancelLocationPick() {
  const wasPicking = Boolean(mapPickHandler);
  mapPickHandler = null;
  updateCoordinateHint();
  if (wasPicking) {
    window.dispatchEvent(new Event("rescue-sim-pick-cancelled"));
  }
}

// 지도 클릭이 중심 좌표 입력에 반응하는 기능을 Input 탭에서만 허용합니다.
function setCoordinatePickEnabled(enabled) {
  coordinatePickEnabled = Boolean(enabled);
  if (!coordinatePickEnabled) {
    cancelLocationPick();
  } else if (!mapPickHandler) {
    updateCoordinateHint();
  }
}

const lockAreaButton = document.getElementById("lock-analysis-area");
const unlockAreaButton = document.getElementById("unlock-analysis-area");
const applyAreaButton = document.getElementById("apply-area");

function updateCoordinateHint() {
  let hint = "지도를 클릭해 분석 중심 좌표를 선택하세요";
  if (analysisAreaLocked) {
    hint = "분석 영역 고정 중 · 지도 탐색 및 객체 위치 선택 가능";
  } else if (!coordinatePickEnabled) {
    hint = "분석 중심 좌표 클릭은 Input 탭에서만 가능합니다";
  }
  mapHint.textContent = hint;
}

function renderAnalysisLock() {
  lockAreaButton.disabled = !analysisAreaApplied || analysisAreaLocked;
  unlockAreaButton.disabled = !analysisAreaLocked;
  applyAreaButton.disabled = analysisAreaLocked;
  latitudeInput.readOnly = analysisAreaLocked;
  longitudeInput.readOnly = analysisAreaLocked;
  document.getElementById("analysis-lock-status").textContent = analysisAreaLocked
    ? "🔒 분석 영역 고정 중. 중심을 변경하려면 고정을 해제하세요."
    : "🔓 분석 영역 고정 해제 상태";
  if (!mapPickHandler) {
    updateCoordinateHint();
  }
}

function setAnalysisAreaLock(locked) {
  analysisAreaLocked = locked;
  renderAnalysisLock();
  window.dispatchEvent(new Event("rescue-sim-data-changed"));
}

lockAreaButton.addEventListener("click", function () {
  if (analysisAreaApplied) {
    const center = analysisCircle.getLatLng();
    latitudeInput.value = center.lat.toFixed(6);
    longitudeInput.value = center.lng.toFixed(6);
    setAnalysisAreaLock(true);
  }
});
unlockAreaButton.addEventListener("click", function () {
  setAnalysisAreaLock(false);
});
renderAnalysisLock();

// 입력에서 중심을 변경할 때는 잠금 상태를 확인합니다.
function applyAnalysisArea(latitude, longitude, applied = true) {
  if (analysisAreaLocked) {
    return false;
  }
  return restoreAnalysisArea(latitude, longitude, applied, false);
}

// 워크스페이스를 복원할 때 저장된 중심과 잠금 상태를 함께 적용합니다.
function restoreAnalysisArea(latitude, longitude, applied, locked) {
  const validationMessage = validateCoordinates(latitude, longitude);
  if (validationMessage) {
    statusMessage.textContent = validationMessage;
    statusMessage.dataset.state = "error";
    return false;
  }

  const relationshipMessage = getAreaChangeError(latitude, longitude);
  if (relationshipMessage) {
    statusMessage.textContent = relationshipMessage;
    statusMessage.dataset.state = "error";
    return false;
  }

  const center = L.latLng(latitude, longitude);
  analysisMarker.setLatLng(center);
  analysisCircle.setLatLng(center);
  coordinateReadout.textContent = `${latitude.toFixed(4)}°N, ${longitude.toFixed(4)}°E`;
  if (applied) {
    map.fitBounds(analysisCircle.getBounds(), {
      padding: [48, 48],
      maxZoom: 17,
    });
  } else {
    map.setView(KOREA_VIEW.center, KOREA_VIEW.zoom);
  }
  analysisAreaApplied = applied;
  analysisAreaLocked = applied && locked;
  renderAnalysisLock();
  statusMessage.textContent = applied
    ? "분석 영역을 적용했습니다. 반경 200m 범위를 표시합니다."
    : "기본 200m 원은 미리보기입니다. 분석 영역 적용 후 Situation과 Station을 설정하세요.";
  statusMessage.dataset.state = applied ? "success" : "";
  window.dispatchEvent(new Event("rescue-sim-data-changed"));
  return true;
}

// 입력된 좌표를 읽어 분석 영역을 적용합니다.
document.getElementById("apply-area").addEventListener("click", function () {
  const latitude = Number(latitudeInput.value);
  const longitude = Number(longitudeInput.value);
  applyAnalysisArea(latitude, longitude);
});

// 지도에서 선택한 위치를 입력창에 반영하고 분석 영역을 그립니다.
map.on("click", function (event) {
  const latitude = event.latlng.lat;
  const longitude = event.latlng.lng;

  if (mapPickHandler) {
    if (validateCoordinates(latitude, longitude)) {
      statusMessage.textContent = "대한민국 범위 안의 위치를 선택해 주세요.";
      statusMessage.dataset.state = "error";
      return;
    }

    const handler = mapPickHandler;
    cancelLocationPick();
    handler(latitude, longitude);
    return;
  }

  if (!coordinatePickEnabled || analysisAreaLocked) {
    return;
  }

  latitudeInput.value = latitude.toFixed(6);
  longitudeInput.value = longitude.toFixed(6);

  if (validateCoordinates(latitude, longitude)) {
    statusMessage.textContent = "대한민국 범위 안의 위치를 선택해 주세요.";
    statusMessage.dataset.state = "error";
    return;
  }

  applyAnalysisArea(latitude, longitude);
});

// 초기 화면과 중심 좌표를 대한민국 전체 보기 상태로 복원합니다.
document.getElementById("reset-map").addEventListener("click", function () {
  if (analysisAreaLocked) {
    cancelLocationPick();
    map.fitBounds(analysisCircle.getBounds(), { padding: [48, 48], maxZoom: 17 });
    return;
  }
  const relationshipMessage = getAreaChangeError(KOREA_VIEW.center[0], KOREA_VIEW.center[1]);
  if (relationshipMessage) {
    statusMessage.textContent = `초기화할 수 없습니다. ${relationshipMessage}`;
    statusMessage.dataset.state = "error";
    return;
  }

  cancelLocationPick();
  latitudeInput.value = KOREA_VIEW.center[0].toFixed(1);
  longitudeInput.value = KOREA_VIEW.center[1].toFixed(1);
  analysisMarker.setLatLng(KOREA_VIEW.center);
  analysisCircle.setLatLng(KOREA_VIEW.center);
  coordinateReadout.textContent = `${KOREA_VIEW.center[0].toFixed(4)}°N, ${KOREA_VIEW.center[1].toFixed(4)}°E`;
  map.setView(KOREA_VIEW.center, KOREA_VIEW.zoom);
  analysisAreaApplied = true;
  renderAnalysisLock();
  statusMessage.textContent = "대한민국 전체 보기로 초기화했습니다.";
  statusMessage.dataset.state = "";
  window.dispatchEvent(new Event("rescue-sim-data-changed"));
});

// Situation 기능에서 지도와 분석 영역을 사용할 수 있도록 안전한 API를 제공합니다.
window.RescueSimMap = {
  map: map,
  analysisRadiusMeters: ANALYSIS_RADIUS_METERS,
  validateCoordinates: validateCoordinates,
  applyAnalysisArea: applyAnalysisArea,
  restoreAnalysisArea: restoreAnalysisArea,
  isAnalysisAreaLocked: function () {
    return analysisAreaLocked;
  },
  isAnalysisAreaApplied: function () {
    return analysisAreaApplied;
  },
  getAnalysisCenter: function () {
    return analysisCircle.getLatLng();
  },
  setAreaChangeValidator: setAreaChangeValidator,
  startLocationPick: startLocationPick,
  cancelLocationPick: cancelLocationPick,
  setCoordinatePickEnabled: setCoordinatePickEnabled,
  registerOverlay: registerOverlay,
  setOverlayVisibility: setOverlayVisibility,
  setOverlaySuspended: setOverlaySuspended,
  isOverlayVisible: isOverlayVisible,
  getOverlayLayer: getOverlayLayer,
  setStatus: function (message, state) {
    statusMessage.textContent = message;
    statusMessage.dataset.state = state || "";
  },
};
