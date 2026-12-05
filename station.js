"use strict";

(function () {
  // Station 설정과 연결된 로봇은 브라우저 메모리에서 관리합니다.
  const stations = new Map();
  let nextStationNumber = 1;
  let activePickerId = null;
  const mapApi = window.RescueSimMap;
  const map = mapApi.map;
  const robotApi = window.RescueSimRobots;
  const robotVisuals = window.RescueSimRobotVisuals;
  const stationPane = map.createPane("stationPane");
  stationPane.style.zIndex = "680";
  const robotPane = map.createPane("robotPane");
  robotPane.style.zIndex = "690";
  const stationLayerGroup = mapApi.registerOverlay("stations", L.layerGroup(), true);
  const robotLayerGroup = mapApi.registerOverlay("robots", L.layerGroup(), true);
  mapApi.registerOverlay("robotFinalPositions", L.layerGroup(), false);
  const stationRobotPositions = new Map();
  const robotPositionGroups = robotVisuals.createPositionGroups(robotLayerGroup, {
    pane: "robotPane",
    kind: "station",
    title: "Station 보유 로봇",
    describe: (robot) =>
      `${robot.stationId} · ${robot.stationName || robot.stationId} · 1회 수용 ${robot.capacity}명`,
  });
  const stationList = document.getElementById("station-list");

  // 팝업과 지도 아이콘에 사용자 입력 이름을 안전하게 표시합니다.
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
      }[character];
    });
  }

  // 분석 중심 좌표를 기본값으로 사용하는 Station 입력 카드를 추가합니다.
  function addStation(requestedId, requestedName) {
    const id = typeof requestedId === "string"
      ? requestedId
      : `ST${String(nextStationNumber).padStart(3, "0")}`;
    if (!/^ST\d{3,}$/.test(id) || stations.has(id) ||
      stationList.querySelector(`[data-station-id="${id}"]`)) {
      return null;
    }
    const number = Number(id.slice(2));
    nextStationNumber = Math.max(nextStationNumber, number + 1);
    const center = mapApi.getAnalysisCenter();
    const card = document.createElement("article");
    card.className = "station-card";
    card.dataset.stationId = id;
    card.innerHTML = `
      <div class="station-card-heading">
        <div>
          <span class="station-id">${id}</span>
          <span class="station-state">미적용</span>
        </div>
        <button class="icon-button danger-button" type="button" data-action="delete" aria-label="${id} 삭제" title="Station 삭제">×</button>
      </div>
      <form class="station-form" data-station-id="${id}" novalidate>
        <label class="station-name-field">
          <span>Station 이름</span>
          <input name="name" type="text" maxlength="80" required autocomplete="off" />
        </label>
        <div class="station-coordinate-fields">
          <label>
            <span>위도</span>
            <input name="latitude" type="number" min="33" max="39" step="any" required value="${center.lat.toFixed(6)}" autocomplete="off" />
          </label>
          <label>
            <span>경도</span>
            <input name="longitude" type="number" min="124" max="132" step="any" required value="${center.lng.toFixed(6)}" autocomplete="off" />
          </label>
        </div>
        <button class="button button-pick station-pick" type="button" data-action="pick">
          <span aria-hidden="true">⌖</span> 지도에서 위치 선택
        </button>
        <div class="station-count-fields">
          <label>
            <span>Type A <small>1명 수용</small></span>
            <input name="typeA" type="number" min="0" step="1" required value="0" inputmode="numeric" />
          </label>
          <label>
            <span>Type B <small>2명 수용</small></span>
            <input name="typeB" type="number" min="0" step="1" required value="0" inputmode="numeric" />
          </label>
          <label>
            <span>Type C <small>4명 수용</small></span>
            <input name="typeC" type="number" min="0" step="1" required value="0" inputmode="numeric" />
          </label>
        </div>
        <button class="button button-primary station-apply" type="submit">Station 설정 적용</button>
      </form>
      <div class="station-statistics" aria-live="polite">
        적용된 로봇 및 수용 인원이 여기에 표시됩니다.
      </div>
    `;
    stationList.appendChild(card);
    card.querySelector('input[name="name"]').value =
      typeof requestedName === "string" ? requestedName : `Station ${number}`;
    card.querySelector('input[name="latitude"]').focus();
    return card;
  }

  // 로봇 대수 입력이 비어 있지 않은 0 이상의 정수인지 검사합니다.
  function readRobotCount(form, fieldName, typeLabel) {
    const rawValue = form.elements.namedItem(fieldName).value.trim();
    if (!/^\d+$/.test(rawValue)) {
      return { error: `${typeLabel} 개수는 0 이상의 정수로 입력해 주세요.` };
    }

    const count = Number(rawValue);
    if (!Number.isSafeInteger(count)) {
      return { error: `${typeLabel} 개수가 안전한 정수 범위를 벗어났습니다.` };
    }

    return { value: count };
  }

  // 한 Station에 보관된 로봇 수용 인원을 계산합니다.
  function calculateCapacity(counts) {
    return (
      counts.A * robotApi.types.A.capacity +
      counts.B * robotApi.types.B.capacity +
      counts.C * robotApi.types.C.capacity
    );
  }

  // Station 위치와 로봇 수를 보여주는 파란 지도 마커를 만듭니다.
  function createStationMarker(station) {
    const robotCount = robotApi.getStationRobots(station.id).length;
    const capacity = calculateCapacity(station.counts);
    const typeACapacity = robotApi.types.A.capacity;
    const typeBCapacity = robotApi.types.B.capacity;
    const typeCCapacity = robotApi.types.C.capacity;
    const safeName = escapeHtml(station.name);
    const popup = `
      <strong>${escapeHtml(station.id)} · ${safeName}</strong><br>
      Type A: ${station.counts.A}대 (수용 ${station.counts.A * typeACapacity}명)<br>
      Type B: ${station.counts.B}대 (수용 ${station.counts.B * typeBCapacity}명)<br>
      Type C: ${station.counts.C}대 (수용 ${station.counts.C * typeCCapacity}명)<br>
      전체 로봇: ${robotCount}대<br>
      최대 수용 인원: ${capacity}명
    `;
    const marker = L.marker(station.position, {
      pane: "stationPane",
      icon: L.divIcon({
        className: "station-map-icon",
        html:
          '<span class="station-marker-symbol" aria-hidden="true"></span>' +
          `<span class="station-marker-label"><b>${escapeHtml(station.id)}</b><small>${robotCount.toLocaleString()} ROBOTS</small></span>`,
        iconSize: [132, 38],
        iconAnchor: [15, 19],
      }),
      title: `${station.id} ${station.name}, ${robotCount}대`,
      bubblingMouseEvents: true,
    });
    marker.bindPopup(popup);
    return marker.addTo(stationLayerGroup);
  }

  // 보유 현황은 등록된 Station에 표시합니다. 주행 중 갱신되는 로봇 좌표는 그대로 둡니다.
  function snapshotStationRobots(station) {
    stationRobotPositions.set(
      station.id,
      robotApi.getStationRobots(station.id).map((robot) => ({
        ...robot,
        latitude: station.position.lat,
        longitude: station.position.lng,
      })),
    );
  }

  function refreshRobotMarkers() {
    robotPositionGroups.replace(Array.from(stationRobotPositions.values()).flat());
  }

  // 전체 Station, 유형별 로봇 수, 로봇 수용 능력을 상단에 합산합니다.
  function updateFleetSummary() {
    const robotSummary = robotApi.getSummary();
    document.getElementById("total-stations").textContent = stations.size.toLocaleString();
    document.getElementById("total-type-a").textContent = robotSummary.A.toLocaleString();
    document.getElementById("total-type-b").textContent = robotSummary.B.toLocaleString();
    document.getElementById("total-type-c").textContent = robotSummary.C.toLocaleString();
    document.getElementById("total-robots").textContent = robotSummary.total.toLocaleString();
    document.getElementById("total-capacity").textContent = robotSummary.capacity.toLocaleString();
    window.dispatchEvent(new Event("rescue-sim-data-changed"));
  }

  // Station 상세 통계를 카드에 표시합니다.
  function updateStationCard(station) {
    const card = stationList.querySelector(`[data-station-id="${station.id}"]`);
    const robotCount = robotApi.getStationRobots(station.id).length;
    const capacity = calculateCapacity(station.counts);
    const state = card.querySelector(".station-state");
    state.textContent = "적용됨";
    state.classList.add("is-applied");
    card.querySelector(".station-statistics").textContent =
      `로봇 ${robotCount.toLocaleString()}대 · 최대 수용 ${capacity.toLocaleString()}명`;
  }

  // 유효한 폼 값만 적용해 Station 마커, 로봇 객체, 통계를 동기화합니다.
  function applyStation(form, restoring = false) {
    const id = form.dataset.stationId;
    const name = form.elements.namedItem("name").value.trim();
    if (!name || name.length > 80) {
      mapApi.setStatus(`${id}: Station 이름을 1~80자로 입력해 주세요.`, "error");
      return false;
    }
    const latitude = Number(form.elements.namedItem("latitude").value);
    const longitude = Number(form.elements.namedItem("longitude").value);
    const coordinateError = mapApi.validateCoordinates(latitude, longitude);
    if (coordinateError) {
      mapApi.setStatus(`${id}: ${coordinateError}`, "error");
      return false;
    }

    if (!mapApi.isAnalysisAreaApplied()) {
      mapApi.setStatus("Station을 적용하기 전에 반경 200m 분석 영역을 먼저 적용하세요.", "error");
      return false;
    }

    const position = L.latLng(latitude, longitude);
    const distance = map.distance(position, mapApi.getAnalysisCenter());
    if (distance > mapApi.analysisRadiusMeters + 0.01) {
      mapApi.setStatus(`${id}: Station은 반경 200m 분석 영역 안에 있어야 합니다.`, "error");
      return false;
    }

    const counts = {};
    for (const [type, fieldName] of [
      ["A", "typeA"],
      ["B", "typeB"],
      ["C", "typeC"],
    ]) {
      const result = readRobotCount(form, fieldName, `Type ${type}`);
      if (result.error) {
        mapApi.setStatus(`${id}: ${result.error}`, "error");
        return false;
      }
      counts[type] = result.value;
    }

    const previous = stations.get(id);
    const newRobotCount = counts.A + counts.B + counts.C;
    const existingRobotCount = robotApi.getAllRobots().length -
      (previous ? robotApi.getStationRobots(id).length : 0);
    if (
      !Number.isSafeInteger(newRobotCount) ||
      existingRobotCount + newRobotCount > robotApi.maxRobots
    ) {
      mapApi.setStatus(
        `전체 가상 로봇 수는 브라우저 안정성을 위해 ${robotApi.maxRobots.toLocaleString()}대까지 설정할 수 있습니다.`,
        "error",
      );
      return false;
    }

    if (previous && previous.marker.isPopupOpen()) {
      previous.marker.closePopup();
    }
    if (previous) {
      stationLayerGroup.removeLayer(previous.marker);
    }

    const station = {
      id: id,
      name: name,
      position: position,
      counts: counts,
      marker: null,
    };
    robotApi.syncStationRobots(id, position, counts, name);
    station.marker = createStationMarker(station);
    if (!restoring) {
      snapshotStationRobots(station);
      refreshRobotMarkers();
    }
    stations.set(id, station);
    updateStationCard(station);
    if (!restoring) {
      updateFleetSummary();
    }
    mapApi.setStatus(`${id} 설정과 가상 로봇을 적용했습니다.`, "success");
    return true;
  }

  // 통계 분석과 전체 데이터 초기화에서 사용할 Station API를 제공합니다.
  window.RescueSimStations = {
    getAll: function () {
      return Array.from(stations.values()).map(function (station) {
        return {
          id: station.id,
          name: station.name,
          position: { lat: station.position.lat, lng: station.position.lng },
          counts: { A: station.counts.A, B: station.counts.B, C: station.counts.C },
          totalRobots: station.counts.A + station.counts.B + station.counts.C,
          capacity: calculateCapacity(station.counts),
          robots: robotApi.getStationRobots(station.id).map(function (robot) {
            return {
              id: robot.id,
              stationId: robot.stationId,
              stationName: robot.stationName,
              type: robot.type,
              latitude: robot.latitude,
              longitude: robot.longitude,
              capacity: robot.capacity,
              onboardPassengers: robot.onboardPassengers,
              speedMps: robot.speedMps,
              headingDeg: robot.headingDeg,
              currentStatus: robot.currentStatus,
            };
          }),
        };
      });
    },
    getSummary: function () {
      const robotSummary = robotApi.getSummary();
      return {
        stationCount: stations.size,
        robotCounts: { A: robotSummary.A, B: robotSummary.B, C: robotSummary.C },
        totalRobots: robotSummary.total,
        capacity: robotSummary.capacity,
      };
    },
    replaceAll: function (records) {
      this.clearAll(false);
      const savedRobots = [];
      for (const record of records) {
        const card = addStation(record.id, record.name);
        if (!card) {
          throw new Error(`Station ${record.id} 입력 카드를 만들지 못했습니다.`);
        }
        const form = card.querySelector(".station-form");
        form.elements.namedItem("latitude").value = String(record.position.lat);
        form.elements.namedItem("longitude").value = String(record.position.lng);
        form.elements.namedItem("typeA").value = String(record.counts.A);
        form.elements.namedItem("typeB").value = String(record.counts.B);
        form.elements.namedItem("typeC").value = String(record.counts.C);
        if (!applyStation(form, true)) {
          throw new Error(`Station ${record.id} 적용에 실패했습니다.`);
        }
        if (Array.isArray(record.robots)) {
          savedRobots.push(...record.robots);
        }
      }
      if (savedRobots.length > 0) {
        if (!robotApi.restoreRobots(savedRobots)) {
          throw new Error("저장된 개별 로봇 ID 또는 좌표를 복원하지 못했습니다.");
        }
      }
      stations.forEach(function (station) {
        snapshotStationRobots(station);
      });
      refreshRobotMarkers();
      updateFleetSummary();
      return true;
    },
    setRobotTypeVisibility: robotPositionGroups.setTypeVisibility,
    setRobotIdVisibility: robotPositionGroups.setIdVisibility,
    clearAll: function (notify = true) {
      mapApi.cancelLocationPick();
      stations.forEach(function (station) {
        if (station.marker.isPopupOpen()) {
          station.marker.closePopup();
        }
        stationLayerGroup.removeLayer(station.marker);
      });
      stations.clear();
      stationRobotPositions.clear();
      refreshRobotMarkers();
      stationList.innerHTML = "";
      nextStationNumber = 1;
      robotApi.resetAll();
      if (notify) {
        updateFleetSummary();
      }
    },
  };

  // 분석 영역을 바꿀 때 기존 Station 위치가 새 원 안에 남는지 검사합니다.
  mapApi.setAreaChangeValidator(function (latitude, longitude) {
    const candidateCenter = L.latLng(latitude, longitude);
    const outsideIds = [];
    stations.forEach(function (station) {
      if (map.distance(station.position, candidateCenter) > mapApi.analysisRadiusMeters + 0.01) {
        outsideIds.push(station.id);
      }
    });
    if (outsideIds.length > 0) {
      return `새 분석 영역에서 ${outsideIds.join(", ")}의 위치가 벗어납니다. Station을 수정하거나 삭제한 뒤 다시 시도하세요.`;
    }
    return "";
  });

  // Station 추가와 지도 선택 모드 종료 시 카드 버튼 표시를 동기화합니다.
  document.getElementById("add-station").addEventListener("click", function () {
    addStation();
  });
  window.addEventListener("rescue-sim-pick-cancelled", function () {
    if (!activePickerId) {
      return;
    }
    const activePicker = stationList.querySelector(
      `[data-station-id="${activePickerId}"] .station-pick[data-picking="true"]`,
    );
    if (activePicker) {
      activePicker.removeAttribute("data-picking");
      activePicker.innerHTML = '<span aria-hidden="true">⌖</span> 지도에서 위치 선택';
    }
    activePickerId = null;
  });

  stationList.addEventListener("click", function (event) {
    const button = event.target.closest("[data-action]");
    if (!button) {
      return;
    }

    const card = button.closest(".station-card");
    const id = card.dataset.stationId;
    if (button.dataset.action === "delete") {
      const station = stations.get(id);
      if (station) {
        if (station.marker.isPopupOpen()) {
          station.marker.closePopup();
        }
        stationLayerGroup.removeLayer(station.marker);
        stationRobotPositions.delete(id);
        robotApi.removeStationRobots(id);
        refreshRobotMarkers();
        stations.delete(id);
        updateFleetSummary();
      }
      if (activePickerId === id) {
        mapApi.cancelLocationPick();
      }
      card.remove();
      return;
    }

    if (button.dataset.action === "pick") {
      mapApi.startLocationPick(`Station ${id}`, function (latitude, longitude) {
        const form = card.querySelector(".station-form");
        form.elements.namedItem("latitude").value = latitude.toFixed(6);
        form.elements.namedItem("longitude").value = longitude.toFixed(6);
        button.removeAttribute("data-picking");
        button.innerHTML = '<span aria-hidden="true">⌖</span> 지도에서 위치 선택';
        activePickerId = null;
        mapApi.setStatus(`${id} 좌표를 입력했습니다. 설정 적용을 눌러 저장하세요.`, "success");
      });
      activePickerId = id;
      button.dataset.picking = "true";
      button.textContent = "지도에서 위치 선택 중…";
    }
  });

  // Station 설정 폼을 검증한 다음 적용합니다.
  stationList.addEventListener("submit", function (event) {
    if (!event.target.matches(".station-form")) {
      return;
    }
    event.preventDefault();
    applyStation(event.target);
  });
})();
