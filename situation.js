"use strict";

// Situation별 설정과 가상 부상자 표시는 브라우저 메모리에서만 관리합니다.
const SITUATION_RADIUS_METERS = 30;
const SITUATION_AREA_SQUARE_METERS = Math.PI * SITUATION_RADIUS_METERS ** 2;
const CASUALTY_TYPES = [
  { key: "red", label: "Red", color: "#ff625f", classification: "긴급 / 즉시" },
  { key: "yellow", label: "Yellow", color: "#f4c84e", classification: "응급 / 지연" },
  { key: "green", label: "Green", color: "#56d69a", classification: "비응급 / 보행" },
  { key: "black", label: "Black", color: "#050709", classification: "가상 사망 확정" },
  { key: "white", label: "White", color: "#f5f8f8", classification: "상태 미확인 (Unknown)" },
];
const situations = new Map();
let nextSituationNumber = 1;
let nextCasualtyNumber = 1;
let activePickerId = null;
let casualtyIdVisibility = false;
const casualtyTypeVisibility = Object.fromEntries(
  CASUALTY_TYPES.map((type) => [type.key, true]),
);
const situationMap = window.RescueSimMap.map;
L.DomEvent.disableClickPropagation(document.querySelector(".map-legend"));
L.DomEvent.disableScrollPropagation(document.querySelector(".map-legend"));
const situationOverlay = window.RescueSimMap.registerOverlay(
  "situations",
  L.layerGroup(),
  true,
);
const casualtyOverlay = window.RescueSimMap.registerOverlay(
  "casualties",
  L.layerGroup(),
  true,
);
let activePopup = null;
situationMap.on("popupopen", function (event) {
  if (activePopup && activePopup !== event.popup) {
    activePopup.remove();
  }
  activePopup = event.popup;
});
situationMap.on("popupclose", function (event) {
  if (activePopup === event.popup) {
    activePopup = null;
  }
});

const casualtyPane = situationMap.createPane("casualtyPane");
casualtyPane.style.zIndex = "620";
const situationLabelPane = situationMap.createPane("situationLabelPane");
situationLabelPane.style.zIndex = "650";

const situationList = document.getElementById("situation-list");

// 분류별 부상자 배열에서 현재 인원수를 계산해 표시·분석에서 공통으로 사용합니다.
function getCasualtyCounts(situation) {
  const counts = Object.fromEntries(CASUALTY_TYPES.map((type) => [type.key, 0]));
  situation.casualties.forEach(function (casualty) {
    counts[casualty.type] += 1;
  });
  return counts;
}

// 가상 부상자에게 분류 변경 후에도 유지되는 고유 ID를 부여합니다.
function createCasualty(type, position) {
  const id = `C${String(nextCasualtyNumber).padStart(6, "0")}`;
  nextCasualtyNumber += 1;
  return { id: id, type: type, position: position };
}

// 고유 ID를 순서대로 만들고, 분석 중심 좌표를 새 설정의 기본값으로 채웁니다.
function addSituation(requestedId) {
  const id = typeof requestedId === "string"
    ? requestedId
    : `S${String(nextSituationNumber).padStart(3, "0")}`;
  if (!/^S\d{3,}$/.test(id) || situations.has(id) ||
    situationList.querySelector(`[data-situation-id="${id}"]`)) {
    return null;
  }
  nextSituationNumber = Math.max(nextSituationNumber, Number(id.slice(1)) + 1);

  const mapApi = window.RescueSimMap;
  const center = mapApi.getAnalysisCenter();
  const section = document.createElement("article");
  section.className = "situation-card";
  section.dataset.situationId = id;
  section.innerHTML = `
    <div class="situation-card-heading">
      <div>
        <span class="situation-id">${id}</span>
        <span class="situation-state">미적용</span>
      </div>
      <button class="icon-button danger-button" type="button" data-action="delete" aria-label="${id} 삭제" title="Situation 삭제">×</button>
    </div>
    <form class="situation-form" data-situation-id="${id}" novalidate>
      <div class="situation-coordinate-fields">
        <label>
          <span>위도</span>
          <input name="latitude" type="number" min="33" max="39" step="any" required value="${center.lat.toFixed(6)}" autocomplete="off" />
        </label>
        <label>
          <span>경도</span>
          <input name="longitude" type="number" min="124" max="132" step="any" required value="${center.lng.toFixed(6)}" autocomplete="off" />
        </label>
      </div>
      <button class="button button-pick" type="button" data-action="pick">
        <span aria-hidden="true">⌖</span> 지도에서 위치 선택
      </button>
      <div class="casualty-count-fields">
        <label class="count-red">
          <span><i></i> Red</span>
          <input name="red" type="number" min="0" step="1" required value="0" inputmode="numeric" />
        </label>
        <label class="count-yellow">
          <span><i></i> Yellow</span>
          <input name="yellow" type="number" min="0" step="1" required value="0" inputmode="numeric" />
        </label>
        <label class="count-green">
          <span><i></i> Green</span>
          <input name="green" type="number" min="0" step="1" required value="0" inputmode="numeric" />
        </label>
        <label class="count-black">
          <span><i></i> Black</span>
          <input name="black" type="number" min="0" step="1" required value="0" inputmode="numeric" />
        </label>
        <label class="count-white">
          <span><i></i> White</span>
          <input name="white" type="number" min="0" step="1" required value="0" inputmode="numeric" />
        </label>
      </div>
      <button class="button button-primary situation-apply" type="submit">Situation 설정 적용</button>
    </form>
    <div class="situation-statistics" aria-live="polite">
      적용된 부상자 통계가 여기에 표시됩니다.
    </div>
  `;
  situationList.appendChild(section);
  section.querySelector('input[name="latitude"]').focus();
  return section;
}

// 인원 입력이 비어 있지 않은 0 이상의 안전한 정수인지 검사합니다.
function readCasualtyCount(form, key) {
  const input = form.elements.namedItem(key);
  const rawValue = input.value.trim();
  if (!/^\d+$/.test(rawValue)) {
    return { error: `${key.toUpperCase()} 인원수는 0 이상의 정수로 입력해 주세요.` };
  }

  const count = Number(rawValue);
  if (!Number.isSafeInteger(count)) {
    return { error: "인원수가 안전한 정수 범위를 벗어났습니다." };
  }

  return { value: count };
}

// Situation 중심에서 반경 30m 안에 균일하게 가상 부상자를 배치합니다.
function randomPointWithinSituation(center) {
  const earthRadiusMeters = 6371008.8;
  const distanceMeters = SITUATION_RADIUS_METERS * Math.sqrt(Math.random());
  const bearing = Math.random() * 2 * Math.PI;
  const angularDistance = distanceMeters / earthRadiusMeters;
  const latitude1 = (center.lat * Math.PI) / 180;
  const longitude1 = (center.lng * Math.PI) / 180;
  const latitude2 = Math.asin(
    Math.sin(latitude1) * Math.cos(angularDistance) +
      Math.cos(latitude1) * Math.sin(angularDistance) * Math.cos(bearing),
  );
  const longitude2 =
    longitude1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitude1),
      Math.cos(angularDistance) - Math.sin(latitude1) * Math.sin(latitude2),
    );

  return L.latLng((latitude2 * 180) / Math.PI, (longitude2 * 180) / Math.PI);
}

// 부상자 객체 ID·좌표를 유지하면서 분류별 지도 레이어를 새로 그립니다.
function createCasualtyLayers(situation) {
  const layersByType = {};
  CASUALTY_TYPES.forEach(function (type) {
    const typeLayer = L.layerGroup();
    situation.casualties
      .filter((casualty) => casualty.type === type.key)
      .forEach(function (casualty) {
        const point = casualty.position;
        const popup = [
          `<strong>${situation.id} 가상 부상자 ${casualty.id}</strong>`,
          `분류: ${type.label} · ${type.classification}`,
          `좌표: ${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`,
          type.key === "white"
            ? "<small>White는 부상 상태가 확인되지 않은 RescueSim 확장 분류입니다. 자동 의학 분류가 아닙니다.</small>"
            : "<small>가상 실험 데이터이며 실제 의료 판단이 아닙니다.</small>",
        ];
        if (type.key === "white") {
          popup.push(
            '<div class="casualty-popup-actions" aria-label="White 객체를 가상으로 재분류">',
            '<button type="button" data-action="reclassify" data-casualty-id="' + casualty.id + '" data-type="red">Red</button>',
            '<button type="button" data-action="reclassify" data-casualty-id="' + casualty.id + '" data-type="yellow">Yellow</button>',
            '<button type="button" data-action="reclassify" data-casualty-id="' + casualty.id + '" data-type="green">Green</button>',
            '<button type="button" data-action="reclassify" data-casualty-id="' + casualty.id + '" data-type="black">Black</button>',
            "</div>",
          );
        }

        const marker = type.key === "white"
          ? L.marker(point, {
            pane: "casualtyPane",
            icon: L.divIcon({
              className: "casualty-marker-icon",
              html: '<span class="casualty-white-symbol" aria-label="White 상태 미확인">?</span>',
              iconSize: [18, 18],
              iconAnchor: [9, 9],
            }),
            title: `${casualty.id} · White · 상태 미확인`,
          })
          : L.circleMarker(point, {
            pane: "casualtyPane",
            radius: 5,
            color: type.key === "black" ? "#f5f8f8" : "#172127",
            weight: type.key === "black" ? 1.6 : 1.25,
            fillColor: type.color,
            fillOpacity: 0.96,
            title: `${casualty.id} · ${type.label}`,
          });
        marker.bindPopup(popup.join("<br>"));
        marker.bindTooltip(casualty.id, {
          permanent: casualtyIdVisibility,
          direction: "top",
          className: "map-id-tooltip casualty-id-tooltip",
        });
        marker.options.rescueSimCasualtyType = type.key;
        typeLayer.addLayer(marker);
      });

    layersByType[type.key] = typeLayer;
    if (casualtyTypeVisibility[type.key]) {
      casualtyOverlay.addLayer(typeLayer);
    }
  });
  return layersByType;
}

// Situation의 반경 원과 번호를 그린 뒤 안정적인 부상자 레코드로 마커를 만듭니다.
function createSituationLayers(situation) {
  const situationLayers = L.layerGroup();
  function situationPopup() {
    const analysis = window.RescueSimAnalysis;
    const metrics = analysis.calculateSituationMetrics({ id: situation.id, counts: getCasualtyCounts(situation) });
    const content = document.createElement("div");
    content.dataset.situationStats = situation.id;
    const heading = document.createElement("strong");
    heading.textContent = situation.id;
    content.append(heading);
    const lines = [
      `반경 ${SITUATION_RADIUS_METERS} m · 가상 부상자 ${metrics.total}명`,
      ...CASUALTY_TYPES.map(({ key, label }) =>
        `${label} ${metrics.counts[key]}명 (${(metrics.composition[key] * 100).toFixed(1)}%)`),
      `가상 기대 생존자 ${metrics.expectedSurvivors.toFixed(2)}명`,
      `평균 가상 생존확률 ${analysis.formatSurvivalRate(metrics.averageSurvivalPercent)}`,
      `밀집도 ${metrics.densityPerThousandSquareMeters.toFixed(2)}명/1,000m²`,
      "White는 상태 미확인입니다. 확률은 사용자 지정 가정값입니다.",
    ];
    for (const line of lines) {
      const row = document.createElement("div");
      row.textContent = line;
      content.append(row);
    }
    return content;
  }

  L.circle(situation.center, {
    radius: SITUATION_RADIUS_METERS,
    color: "#65c8e8",
    weight: 2,
    opacity: 0.9,
    fillColor: "#65c8e8",
    fillOpacity: 0.08,
  })
    .bindPopup(situationPopup)
    .addTo(situationLayers);

  const marker = L.marker(situation.center, {
    pane: "situationLabelPane",
    icon: L.divIcon({
      className: "situation-number-icon",
      html: `<span>${situation.id}</span>`,
      iconSize: [52, 24],
      iconAnchor: [26, 64],
    }),
    title: situation.id,
    bubblingMouseEvents: true,
  })
    .bindPopup(situationPopup)
    .addTo(situationLayers);

  situationOverlay.addLayer(situationLayers);
  return {
    situation: situationLayers,
    marker,
    casualties: createCasualtyLayers(situation),
  };
}

// 열려 있는 정보 팝업을 닫고 Situation의 지도 레이어를 모두 제거합니다.
function removeSituationLayers(situation) {
  const groups = [
    situation.layers.situation,
    ...Object.values(situation.layers.casualties),
  ];
  groups.forEach(function (group) {
    group.eachLayer(function (layer) {
      if (typeof layer.isPopupOpen === "function" && layer.isPopupOpen()) {
        layer.closePopup();
      }
    });
  });
  situationOverlay.removeLayer(situation.layers.situation);
  Object.values(situation.layers.casualties).forEach(function (group) {
    casualtyOverlay.removeLayer(group);
  });
}

// Situation별 부상자 수와 밀집도를 화면에 반영하고 상단 합계를 갱신합니다.
function updateSituationStatistics(situation) {
  const counts = getCasualtyCounts(situation);
  const total = situation.casualties.length;
  const densityPerSquareMeter = total / SITUATION_AREA_SQUARE_METERS;
  const densityPerThousandSquareMeters = densityPerSquareMeter * 1000;
  const section = situationList.querySelector(`[data-situation-id="${situation.id}"]`);
  section.querySelector(".situation-state").textContent = "적용됨";
  section.querySelector(".situation-state").classList.add("is-applied");
  section.querySelector(".situation-statistics").textContent =
    `전체 ${total.toLocaleString()}명 · ${densityPerSquareMeter.toFixed(6)}명/m² · ` +
    `${densityPerThousandSquareMeters.toFixed(2)}명/1,000m²`;
  CASUALTY_TYPES.forEach(function (type) {
    section.querySelector(`input[name="${type.key}"]`).value = String(counts[type.key]);
  });

  updateOverallStatistics();
}

// 적용된 Situation 전체의 색상별 및 총 인원을 다시 합산합니다.
function updateOverallStatistics() {
  const totals = Object.fromEntries(CASUALTY_TYPES.map((type) => [type.key, 0]));
  let situationCount = 0;
  situations.forEach(function (current) {
    situationCount += 1;
    const counts = getCasualtyCounts(current);
    CASUALTY_TYPES.forEach(function (type) {
      totals[type.key] += counts[type.key];
    });
  });
  const total = CASUALTY_TYPES.reduce((sum, type) => sum + totals[type.key], 0);
  const confirmed = totals.red + totals.yellow + totals.green + totals.black;
  const unknown = totals.white;
  document.getElementById("total-red").textContent = totals.red.toLocaleString();
  document.getElementById("total-yellow").textContent = totals.yellow.toLocaleString();
  document.getElementById("total-green").textContent = totals.green.toLocaleString();
  document.getElementById("total-black").textContent = totals.black.toLocaleString();
  document.getElementById("total-white").textContent = totals.white.toLocaleString();
  document.getElementById("total-casualties").textContent = total.toLocaleString();
  document.getElementById("total-confirmed").textContent = confirmed.toLocaleString();
  document.getElementById("total-unknown").textContent = unknown.toLocaleString();
  document.getElementById("confirmed-rate").textContent =
    total === 0 ? "계산 불가" : `${((confirmed / total) * 100).toFixed(1)}%`;
  document.getElementById("unknown-rate").textContent =
    total === 0 ? "계산 불가" : `${((unknown / total) * 100).toFixed(1)}%`;
  document.getElementById("total-density").textContent =
    situationCount === 0
      ? "계산 불가"
      : `${((total / (situationCount * SITUATION_AREA_SQUARE_METERS)) * 1000).toFixed(2)}`;
  window.dispatchEvent(new Event("rescue-sim-data-changed"));
}

// 통계 분석 모듈이 적용된 Situation을 읽고 초기화할 수 있도록 API를 제공합니다.
window.RescueSimSituations = {
  radiusMeters: SITUATION_RADIUS_METERS,
  focusOnMap: function (id) {
    const situation = situations.get(id);
    if (!situation) {
      return false;
    }
    window.RescueSimMap.setOverlayVisibility("situations", true);
    document.querySelectorAll('[data-map-layer="situations"]').forEach(control => { control.checked = true; });
    situationMap.setView(situation.center, Math.max(17, situationMap.getZoom()), { animate: false });
    situation.layers.marker.openPopup();
    return true;
  },
  casualtyTypes: CASUALTY_TYPES.map((type) => Object.assign({}, type)),
  setTypeVisibility: function (typeKey, visible) {
    if (!Object.prototype.hasOwnProperty.call(casualtyTypeVisibility, typeKey)) {
      return false;
    }
    casualtyTypeVisibility[typeKey] = Boolean(visible);
    situations.forEach(function (situation) {
      const group = situation.layers.casualties[typeKey];
      if (casualtyTypeVisibility[typeKey]) {
        casualtyOverlay.addLayer(group);
        if (casualtyIdVisibility) {
          group.eachLayer((marker) => marker.openTooltip());
        }
      } else {
        casualtyOverlay.removeLayer(group);
      }
    });
    document.querySelectorAll(`[data-casualty-filter="${typeKey}"]`).forEach(function (input) {
      input.checked = Boolean(visible);
    });
    return true;
  },
  setIdVisibility: function (visible) {
    casualtyIdVisibility = Boolean(visible);
    situations.forEach(function (situation) {
      Object.values(situation.layers.casualties).forEach(function (group) {
        group.eachLayer(function (marker) {
          if (casualtyIdVisibility && marker._map) {
            marker.openTooltip();
          } else {
            marker.closeTooltip();
          }
        });
      });
    });
  },
  getAll: function () {
    return Array.from(situations.values()).map(function (situation) {
      return {
        id: situation.id,
        center: { lat: situation.center.lat, lng: situation.center.lng },
        counts: getCasualtyCounts(situation),
        casualties: situation.casualties.map(function (casualty) {
          return {
            id: casualty.id,
            type: casualty.type,
            position: { lat: casualty.position.lat, lng: casualty.position.lng },
          };
        }),
      };
    });
  },
  reclassifyCasualty: reclassifyCasualty,
  clearAll: function () {
    window.RescueSimMap.cancelLocationPick();
    situations.forEach(removeSituationLayers);
    situations.clear();
    situationList.innerHTML = "";
    nextSituationNumber = 1;
    nextCasualtyNumber = 1;
    updateOverallStatistics();
  },
  replaceAll: function (records) {
    const casualtyIds = new Set();
    for (const record of records) {
      if (!Array.isArray(record.casualties)) {
        continue;
      }
      for (const casualty of record.casualties) {
        if (!casualty || typeof casualty.id !== "string" ||
          !/^C\d{6,}$/.test(casualty.id) || casualtyIds.has(casualty.id)) {
          throw new Error("가상 부상자 ID가 잘못되었거나 중복되었습니다.");
        }
        casualtyIds.add(casualty.id);
      }
    }
    this.clearAll();
    for (const record of records) {
      const card = addSituation(record.id);
      if (!card) {
        throw new Error(`Situation ${record.id} 입력 카드를 만들지 못했습니다.`);
      }
      const form = card.querySelector(".situation-form");
      form.elements.namedItem("latitude").value = String(record.center.lat);
      form.elements.namedItem("longitude").value = String(record.center.lng);
      CASUALTY_TYPES.forEach(function (type) {
        form.elements.namedItem(type.key).value = String(record.counts[type.key]);
      });
      if (!applySituation(form, record.casualties)) {
        throw new Error(`Situation ${record.id} 적용에 실패했습니다.`);
      }
    }
    return true;
  },
};

// 유효한 폼 값만 저장하고 Situation의 지도 레이어와 통계를 교체합니다.
function applySituation(form, preservedCasualties) {
  const id = form.dataset.situationId;
  const latitude = Number(form.elements.namedItem("latitude").value);
  const longitude = Number(form.elements.namedItem("longitude").value);
  const coordinateError = window.RescueSimMap.validateCoordinates(latitude, longitude);
  if (coordinateError) {
    window.RescueSimMap.setStatus(`${id}: ${coordinateError}`, "error");
    return false;
  }

  if (!window.RescueSimMap.isAnalysisAreaApplied()) {
    window.RescueSimMap.setStatus("Situation을 적용하기 전에 반경 200m 분석 영역을 먼저 적용하세요.", "error");
    return false;
  }

  const center = L.latLng(latitude, longitude);
  const analysisCenter = window.RescueSimMap.getAnalysisCenter();
  const distanceFromAnalysisCenter = window.RescueSimMap.map.distance(center, analysisCenter);
  if (distanceFromAnalysisCenter + SITUATION_RADIUS_METERS > window.RescueSimMap.analysisRadiusMeters + 0.01) {
    window.RescueSimMap.setStatus(
      `${id}: Situation의 반경 30m 전체가 반경 200m 분석 영역 안에 들어와야 합니다.`,
      "error",
    );
    return false;
  }

  const counts = {};
  for (const type of CASUALTY_TYPES) {
    const result = readCasualtyCount(form, type.key);
    if (result.error) {
      window.RescueSimMap.setStatus(`${id}: ${result.error}`, "error");
      return false;
    }
    counts[type.key] = result.value;
  }

  const previous = situations.get(id);
  const centerChanged = previous &&
    window.RescueSimMap.map.distance(previous.center, center) > 0.01;
  let casualties = [];
  if (Array.isArray(preservedCasualties)) {
    const importedCounts = Object.fromEntries(
      CASUALTY_TYPES.map((type) => [type.key, 0]),
    );
    for (const casualty of preservedCasualties) {
      if (!CASUALTY_TYPES.some((type) => type.key === casualty.type) ||
        !casualty.position || !Number.isFinite(casualty.position.lat) ||
        !Number.isFinite(casualty.position.lng)) {
        window.RescueSimMap.setStatus(`${id}: 저장된 가상 부상자 데이터가 유효하지 않습니다.`, "error");
        return false;
      }
      const point = L.latLng(casualty.position.lat, casualty.position.lng);
      if (window.RescueSimMap.map.distance(point, center) > SITUATION_RADIUS_METERS + 0.01) {
        window.RescueSimMap.setStatus(`${id}: 저장된 부상자 위치가 반경 30m 밖에 있습니다.`, "error");
        return false;
      }
      importedCounts[casualty.type] += 1;
      const casualtyNumber = Number(casualty.id.slice(1));
      nextCasualtyNumber = Math.max(nextCasualtyNumber, casualtyNumber + 1);
      casualties.push({ id: casualty.id, type: casualty.type, position: point });
    }
    if (CASUALTY_TYPES.some((type) => importedCounts[type.key] !== counts[type.key])) {
      window.RescueSimMap.setStatus(`${id}: 저장된 부상자 객체 수가 분류별 인원 설정과 일치하지 않습니다.`, "error");
      return false;
    }
  } else {
    CASUALTY_TYPES.forEach(function (type) {
      const existing = previous && !centerChanged
        ? previous.casualties.filter((casualty) => casualty.type === type.key)
        : [];
      const retained = existing.slice(0, counts[type.key]);
      casualties.push(...retained);
      for (let index = retained.length; index < counts[type.key]; index += 1) {
        casualties.push(createCasualty(type.key, randomPointWithinSituation(center)));
      }
    });
  }

  if (previous) {
    removeSituationLayers(previous);
  }
  const situation = { id: id, center: center, casualties: casualties, layers: null };
  situation.layers = createSituationLayers(situation);
  situations.set(id, situation);
  updateSituationStatistics(situation);
  window.RescueSimMap.setStatus(`${id} 설정과 가상 부상자 표시를 적용했습니다.`, "success");
  return true;
}

// 분석 영역을 이동할 때 적용된 Situation이 새 반경 안에 유지되는지 확인합니다.
window.RescueSimMap.setAreaChangeValidator(function (latitude, longitude) {
  const candidateCenter = L.latLng(latitude, longitude);
  const invalidIds = [];
  situations.forEach(function (situation) {
    const distance = window.RescueSimMap.map.distance(situation.center, candidateCenter);
    if (distance + SITUATION_RADIUS_METERS > window.RescueSimMap.analysisRadiusMeters + 0.01) {
      invalidIds.push(situation.id);
    }
  });

  if (invalidIds.length > 0) {
    return `새 분석 영역에서 ${invalidIds.join(", ")}의 반경 30m 영역이 벗어납니다. Situation을 수정하거나 삭제한 뒤 다시 시도하세요.`;
  }
  return "";
});

// White만 사용자가 직접 재분류하며 레코드 ID와 좌표는 바꾸지 않습니다.
function reclassifyCasualty(casualtyId, nextType) {
  if (!["red", "yellow", "green", "black"].includes(nextType)) {
    return false;
  }
  let owner = null;
  let selected = null;
  situations.forEach(function (situation) {
    const casualty = situation.casualties.find((item) => item.id === casualtyId);
    if (casualty) {
      owner = situation;
      selected = casualty;
    }
  });
  if (!selected || selected.type !== "white" || !owner) {
    return false;
  }

  situationMap.closePopup();
  selected.type = nextType;
  Object.values(owner.layers.casualties).forEach(function (group) {
    casualtyOverlay.removeLayer(group);
  });
  owner.layers.casualties = createCasualtyLayers(owner);
  updateSituationStatistics(owner);
  window.RescueSimMap.setStatus(
    `${casualtyId}를 ${nextType.toUpperCase()}로 가상 재분류했습니다. 총 인원과 위치는 유지됩니다.`,
    "success",
  );
  return true;
}

// 지도 범례에서 고른 분류만 보이고 다른 분류는 지도 레이어에서 숨깁니다.
function applyCasualtyTypeFilters(changedControl) {
  const changedType = changedControl.dataset.casualtyFilter;
  casualtyTypeVisibility[changedType] = changedControl.checked;
  document.querySelectorAll(`[data-casualty-filter="${changedType}"]`).forEach(function (control) {
    control.checked = changedControl.checked;
  });
  situations.forEach(function (situation) {
    CASUALTY_TYPES.forEach(function (type) {
      const layer = situation.layers.casualties[type.key];
      casualtyOverlay.removeLayer(layer);
      if (casualtyTypeVisibility[type.key]) {
        casualtyOverlay.addLayer(layer);
      }
    });
  });
}

// Situation 추가, 삭제, 지도 좌표 선택 동작을 목록에서 처리합니다.
document.getElementById("add-situation").addEventListener("click", function () {
  addSituation();
});
document.querySelectorAll("[data-casualty-filter]").forEach(function (input) {
  input.addEventListener("change", function (event) {
    applyCasualtyTypeFilters(event.currentTarget);
  });
});
document.addEventListener("click", function (event) {
  const button = event.target.closest('[data-action="reclassify"]');
  if (button) {
    event.preventDefault();
    event.stopPropagation();
    reclassifyCasualty(button.dataset.casualtyId, button.dataset.type);
  }
});
window.addEventListener("rescue-sim-pick-cancelled", function () {
  if (!activePickerId) {
    return;
  }
  const activePicker = situationList.querySelector(
    `[data-situation-id="${activePickerId}"] .button-pick[data-picking="true"]`,
  );
  if (activePicker) {
    activePicker.removeAttribute("data-picking");
    activePicker.innerHTML = '<span aria-hidden="true">⌖</span> 지도에서 위치 선택';
  }
  activePickerId = null;
});

situationList.addEventListener("click", function (event) {
  const button = event.target.closest("[data-action]");
  if (!button) {
    return;
  }

  const section = button.closest(".situation-card");
  const id = section.dataset.situationId;
  if (button.dataset.action === "delete") {
    const situation = situations.get(id);
    if (situation) {
      removeSituationLayers(situation);
      situations.delete(id);
      updateOverallStatistics();
    }
    if (activePickerId === id) {
      window.RescueSimMap.cancelLocationPick();
      activePickerId = null;
    }
    section.remove();
    return;
  }

  if (button.dataset.action === "pick") {
    window.RescueSimMap.startLocationPick("Situation", function (latitude, longitude) {
      const form = section.querySelector(".situation-form");
      form.elements.namedItem("latitude").value = latitude.toFixed(6);
      form.elements.namedItem("longitude").value = longitude.toFixed(6);
      button.removeAttribute("data-picking");
      button.innerHTML = '<span aria-hidden="true">⌖</span> 지도에서 위치 선택';
      activePickerId = null;
      window.RescueSimMap.setStatus(`${id} 좌표를 입력했습니다. 설정 적용을 눌러 저장하세요.`, "success");
    });
    activePickerId = id;
    button.dataset.picking = "true";
    button.textContent = "지도에서 위치 선택 중…";
  }
});

// 상황 설정 폼의 제출을 가로채 유효성 검사 후 적용합니다.
situationList.addEventListener("submit", function (event) {
  if (!event.target.matches(".situation-form")) {
    return;
  }
  event.preventDefault();
  applySituation(event.target);
});

window.addEventListener("rescue-sim-analysis-updated", function () {
  if (activePopup?.getElement()?.querySelector("[data-situation-stats]")) {
    activePopup.update();
  }
});
