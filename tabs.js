"use strict";

(function () {
  const mapApi = window.RescueSimMap;
  const mapPanel = document.querySelector(".map-panel");
  const mapHome = document.querySelector(".workspace");
  const inputView = document.getElementById("input-view");
  const simulationView = document.getElementById("simulation-view");
  const resultsView = document.getElementById("results-view");
  const robotSettingsView = document.getElementById("robot-settings-view");
  const motionView = document.getElementById("motion-test-view");
  const motionResultsSection = motionView.querySelector(".motion-results-section");
  const summaryBars = Array.from(document.querySelectorAll(".summary-bar"));
  const tabs = Array.from(document.querySelectorAll(".view-tab"));
  const views = {
    input: inputView,
    simulation: simulationView,
    results: resultsView,
    "robot-settings": robotSettingsView,
  };

  const inputSteps = document.querySelector(".input-steps");

  function updateInputSteps() {
    const areaApplied = mapApi.isAnalysisAreaApplied();
    const { situationCount, stationCount, totalRobots, robotCounts } = window.RescueSimAnalysis.getSnapshot();
    const steps = [
      ["area", areaApplied, areaApplied ? "200m 적용" : "중심 좌표 적용 필요"],
      ["situation", situationCount > 0, situationCount ? `${situationCount.toLocaleString()}곳 적용` : "선택 사항"],
      ["station", stationCount > 0, stationCount ? `${stationCount.toLocaleString()}곳 적용` : "Station 추가·적용 필요"],
      ["robots", totalRobots > 0, totalRobots
        ? `A ${robotCounts.A} · B ${robotCounts.B} · C ${robotCounts.C}`
        : "Station에 대수 입력"],
    ];
    for (const [key, ready, text] of steps) {
      const status = document.getElementById(`input-step-${key}`);
      if (status.textContent !== text) {
        status.textContent = text;
      }
      status.dataset.ready = String(ready);
    }
  }

  inputSteps.addEventListener("click", function (event) {
    const link = event.target.closest("a");
    if (!link) {
      return;
    }
    event.preventDefault();
    const heading = document.getElementById(link.hash.slice(1));
    if (link.hasAttribute("data-open-robot-settings")) {
      setView("robot-settings");
    }
    const disclosure = heading.closest("details");
    if (disclosure) {
      disclosure.open = true;
    }
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start" });
  });
  window.addEventListener("rescue-sim-data-changed", updateInputSteps);

  // 기존 DOM 노드를 이동해 Leaflet·Chart.js 인스턴스와 입력 상태를 보존합니다.
  summaryBars.forEach(function (bar) {
    const mount = bar.matches(".fleet-summary-bar, .resource-summary-bar")
      ? "current-resource-mount" : "results-kpi-mount";
    document.getElementById(mount).appendChild(bar);
  });
  document.getElementById("robot-settings-mount").appendChild(motionView);
  document.getElementById("results-motion-section-mount").appendChild(motionResultsSection);

  // 실제 완료된 시험만 최신 결과와 이력 목록에 표시합니다.
  function updateMotionResults() {
    const history = window.RescueSimMotionTest.getHistory();
    const latestTime = document.getElementById("results-motion-time");
    const latestLabel = document.getElementById("results-motion-label");
    const historyMount = document.getElementById("results-motion-history");
    historyMount.replaceChildren();

    if (history.length === 0) {
      latestTime.textContent = "결과 없음";
      latestLabel.textContent = "완료된 독립 주행 시험 기록이 없습니다.";
      historyMount.textContent = "완료된 시험 기록이 없습니다.";
      window.RescueSimResults.refresh();
      window.RescueSimCharts.refreshResults();
      return;
    }

    const latest = history[history.length - 1];
    latestTime.textContent = `${latest.elapsedSeconds.toFixed(2)} s`;
    latestLabel.textContent =
      `${latest.typeLabel} · ${latest.scenarioLabel} · 완료된 독립 시험의 시뮬레이션 경과 시간`;

    history.slice().reverse().forEach(function (entry, index) {
      const item = document.createElement("article");
      item.className = "motion-history-item";
      const heading = document.createElement("h3");
      heading.textContent = `시험 ${history.length - index} · ${entry.typeLabel} · ${entry.scenarioLabel}`;
      const details = document.createElement("p");
      details.textContent =
        `주행 거리 ${entry.distanceMeters.toFixed(2)} m · ` +
        `회전 ${entry.turnAngleDegrees.toFixed(1)}° · ` +
        `예상 ${entry.expectedTimeSeconds.toFixed(2)} s · ` +
        `경과 ${entry.elapsedSeconds.toFixed(2)} s`;
      item.append(heading, details);
      historyMount.appendChild(item);
    });
    window.RescueSimResults.refresh();
    window.RescueSimCharts.refreshResults();
  }

  // 레이어 체크박스는 입력·Simulation·Results가 공유하는 지도 객체를 제어합니다.
  function syncLayerControls() {
    document.querySelectorAll("[data-map-layer]").forEach(function (control) {
      const key = control.dataset.mapLayer;
      control.checked = mapApi.isOverlayVisible(key);
    });
  }

  // 첫 화면의 헤더와 입력 소개가 차지하는 높이를 제외합니다.
  function sizeInputMap() {
    if (!inputView.hidden) {
      const top = mapHome.getBoundingClientRect().top + window.scrollY;
      mapHome.style.setProperty("--input-workspace-top", `${Math.ceil(top)}px`);
    }
  }

  window.addEventListener("resize", sizeInputMap);

  // 탭 전환 때 공유 지도를 한 위치에만 표시하고 크기와 입력 모드를 갱신합니다.
  function setView(viewName) {
    const selectedView = views[viewName];
    if (!selectedView) {
      return;
    }

    Object.keys(views).forEach(function (key) {
      views[key].hidden = key !== viewName;
    });
    tabs.forEach(function (tab) {
      const selected = tab.dataset.view === viewName;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-current", selected ? "page" : "false");
    });

    if (viewName === "input") {
      mapHome.appendChild(mapPanel);
    } else if (viewName === "simulation") {
      document.getElementById("simulation-map-mount").appendChild(mapPanel);
    } else if (viewName === "results") {
      document.getElementById("results-map-mount").appendChild(mapPanel);
    }
    mapHome.classList.toggle("map-detached", viewName !== "input");

    motionView.hidden = viewName !== "robot-settings";
    mapApi.setCoordinatePickEnabled(viewName === "input");
    const simulationVisible = viewName === "simulation";
    mapApi.setOverlaySuspended("experimentInitialPositions", simulationVisible);
    mapApi.setOverlaySuspended("robotFinalPositions", simulationVisible);
    window.RescueSimSimulation.setMapViewVisible(simulationVisible);
    syncLayerControls();
    updateMotionResults();
    if (viewName === "simulation") {
      window.RescueSimSimulation.refresh();
    } else if (viewName === "results") {
      window.RescueSimResults.refresh();
    }
    window.dispatchEvent(new CustomEvent("rescue-sim-tab-changed", {
      detail: { view: viewName },
    }));

    window.requestAnimationFrame(function () {
      sizeInputMap();
      if (viewName !== "robot-settings") {
        mapApi.map.invalidateSize();
      }
      window.RescueSimCharts.resize();
      window.RescueSimMotionTest.resize();
    });
  }

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      setView(tab.dataset.view);
    });
  });

  document.querySelectorAll("[data-map-layer]").forEach(function (control) {
    control.addEventListener("change", function () {
      if (!mapApi.setOverlayVisibility(control.dataset.mapLayer, control.checked)) {
        control.checked = false;
        throw new Error(`지도 레이어를 찾을 수 없습니다: ${control.dataset.mapLayer}`);
      }
      document.querySelectorAll(`[data-map-layer="${control.dataset.mapLayer}"]`)
        .forEach(function (matchingControl) {
          matchingControl.checked = control.checked;
        });
    });
  });

  document.querySelectorAll("[data-casualty-filter]").forEach(function (control) {
    control.addEventListener("change", function () {
      if (!window.RescueSimSituations.setTypeVisibility(
        control.dataset.casualtyFilter,
        control.checked,
      )) {
        throw new Error(`부상자 분류를 찾을 수 없습니다: ${control.dataset.casualtyFilter}`);
      }
    });
  });

  document.querySelectorAll("[data-robot-type-filter]").forEach(function (control) {
    control.addEventListener("change", function () {
      const type = control.dataset.robotTypeFilter;
      const visible = control.checked;
      const stationUpdated = window.RescueSimStations.setRobotTypeVisibility(type, visible);
      const resultUpdated = window.RescueSimResults.setRobotTypeVisibility(type, visible);
      window.RescueSimSimulation.setMapRobotTypeVisibility(type, visible);
      if (!stationUpdated || !resultUpdated) {
        throw new Error(`로봇 유형을 찾을 수 없습니다: ${type}`);
      }
      document.querySelectorAll(`[data-robot-type-filter="${type}"]`)
        .forEach((matchingControl) => { matchingControl.checked = visible; });
    });
  });

  document.querySelectorAll("[data-robot-id-visibility]").forEach(function (control) {
    control.addEventListener("change", function () {
      window.RescueSimStations.setRobotIdVisibility(control.checked);
      window.RescueSimResults.setRobotIdVisibility(control.checked);
      window.RescueSimSimulation.setMapRobotIdVisibility(control.checked);
      document.querySelectorAll("[data-robot-id-visibility]")
        .forEach((matchingControl) => { matchingControl.checked = control.checked; });
    });
  });

  document.querySelectorAll("[data-casualty-id-visibility]").forEach(function (control) {
    control.addEventListener("change", function () {
      window.RescueSimSituations.setIdVisibility(control.checked);
      document.querySelectorAll("[data-casualty-id-visibility]")
        .forEach((matchingControl) => { matchingControl.checked = control.checked; });
    });
  });

  document.getElementById("results-position-index").addEventListener("click", function (event) {
    const button = event.target.closest("[data-position-key]");
    if (button) {
      window.RescueSimResults.showPositionFromIndex(button.dataset.positionKey);
    }
  });

  document.getElementById("simulation-show-result-table").addEventListener("click", function () {
    setView("results");
    document.getElementById("results-details").open = true;
    document.getElementById("robot-result-table-heading").focus();
  });

  window.addEventListener("rescue-sim-motion-history-updated", updateMotionResults);

  window.RescueSimTabs = {
    setView: setView,
  };

  updateMotionResults();
  syncLayerControls();
  updateInputSteps();
  setView("input");
})();
