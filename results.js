"use strict";

(function () {
  const mapApi = window.RescueSimMap;
  const robotVisuals = window.RescueSimRobotVisuals;
  const results = [];
  const positionTypeVisibility = { A: true, B: true, C: true };
  let robotIdVisibility = true;
  const positionIndex = document.getElementById("results-position-index");
  const initialPositionLayer = mapApi.registerOverlay(
    "experimentInitialPositions",
    L.layerGroup(),
    false,
  );
  const finalPositionLayer = mapApi.getOverlayLayer("robotFinalPositions");
  const positionPane = mapApi.map.createPane("experimentPositionsPane");
  positionPane.style.zIndex = "695";
  const initialLayerControls = Array.from(document.querySelectorAll(
    '[data-map-layer="experimentInitialPositions"]',
  ));
  const finalLayerControls = Array.from(document.querySelectorAll(
    '[data-map-layer="robotFinalPositions"]',
  ));
  const robotTypeControls = Array.from(document.querySelectorAll("[data-robot-type-filter]"));
  const robotIdControls = Array.from(document.querySelectorAll("[data-robot-id-visibility]"));
  const casualtyIdControls = Array.from(document.querySelectorAll("[data-casualty-id-visibility]"));
  const downloadCsvButton = document.getElementById("download-results-csv");
  const downloadJsonButton = document.getElementById("download-results-json");

  function cloneValue(value) {
    if (Array.isArray(value)) {
      return value.map(cloneValue);
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
    }
    return value;
  }

  function freezeValue(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.keys(value).forEach(function (key) {
        freezeValue(value[key]);
      });
      Object.freeze(value);
    }
    return value;
  }

  let positionLayerResult = null;
  let latestResultInitialPositionsById = new Map();
  let latestResultFinalPositionsById = new Map();

  function describeResultPosition(robot) {
    const initial = latestResultInitialPositionsById.get(robot.id);
    const final = latestResultFinalPositionsById.get(robot.id);
    const formatCoordinates = (position) => position
      ? `${position.latitude.toFixed(6)}, ${position.longitude.toFixed(6)}`
      : "—";
    return `${robot.stationId} · ${robot.stationName || robot.stationId} · 1회 수용 ${robot.capacity}명
` +
      `시작 ${formatCoordinates(initial)}
종료 ${formatCoordinates(final)} · ${final?.status || robot.status}`;
  }

  const initialPositionGroups = robotVisuals.createPositionGroups(initialPositionLayer, {
    pane: "experimentPositionsPane",
    kind: "initial",
    title: "실험 시작 위치",
    describe: describeResultPosition,
  });
  const finalPositionGroups = robotVisuals.createPositionGroups(finalPositionLayer, {
    pane: "experimentPositionsPane",
    kind: "final",
    title: "실험 종료 위치",
    describe: describeResultPosition,
  });

  function setPositionControlsAvailable(available) {
    initialLayerControls.concat(finalLayerControls).forEach(function (control) {
      control.disabled = !available;
      control.parentElement.classList.toggle("layer-disabled", !available);
      control.checked = available && mapApi.isOverlayVisible(control.dataset.mapLayer);
    });
    if (!available) {
      mapApi.setOverlayVisibility("experimentInitialPositions", false);
      mapApi.setOverlayVisibility("robotFinalPositions", false);
    }
  }

  function appendTableRow(body, values) {
    const row = document.createElement("tr");
    values.forEach(function (value) {
      const cell = document.createElement("td");
      cell.textContent = value === null || value === undefined ? "—" : String(value);
      row.appendChild(cell);
    });
    body.appendChild(row);
  }

  function formatRate(rate) {
    return rate === null || rate === undefined
      ? "계산 불가"
      : `${(rate * 100).toFixed(1)}%`;
  }

  function renderExperimentDetails(latest) {
    const snapshot = latest.inputSnapshot;
    const analysis = snapshot.analysis;
    const totals = analysis.casualtyTotals || {};
    const nonBlack = analysis.totalCasualties - (totals.black || 0);
    const trials = latest.robotTrialResults || [];
    const participating = latest.mode === "fleet" ? trials.length : 1;
    const completionRate = participating ? latest.completedRobotCount / participating : null;
    const typeDurations = { A: [], B: [], C: [] };
    if (latest.mode === "fleet") {
      for (const trial of trials) {
        if (trial.finalStatus === "ARRIVED") {
          typeDurations[trial.type].push(trial.virtualElapsedSeconds);
        }
      }
    } else if (latest.arrived) {
      typeDurations[latest.selectedRobotType].push(latest.virtualElapsedSeconds);
    }
    for (const [type, durations] of Object.entries(typeDurations)) {
      const mean = durations.length ? durations.reduce((sum, seconds) => sum + seconds, 0) / durations.length : null;
      document.getElementById(`result-average-${type.toLowerCase()}`).textContent =
        mean === null ? "—" : `${mean.toFixed(2)} s · ${durations.length}대`;
    }

    document.getElementById("experiment-kpi-empty").hidden = false;
    document.getElementById("experiment-kpi-empty").textContent =
      `${latest.experimentId} · ${new Date(latest.endedAt).toLocaleString()}`;
    document.getElementById("experiment-kpi-grid").hidden = false;
    document.getElementById("phase7-casualty-total").textContent =
      `${analysis.totalCasualties.toLocaleString()}명`;
    document.getElementById("phase7-nonblack-count").textContent =
      `${nonBlack.toLocaleString()}명`;
    document.getElementById("phase7-unknown-count").textContent =
      `${(totals.white || 0).toLocaleString()}명`;
    document.getElementById("phase7-robot-total").textContent =
      `${latest.totalRobotCount.toLocaleString()}대`;
    document.getElementById("result-nonparticipating").textContent =
      `${Math.max(0, latest.totalRobotCount - participating).toLocaleString()}대`;
    document.getElementById("result-robot-count").textContent = `${participating.toLocaleString()}대`;
    document.getElementById("result-trial-type").textContent =
      latest.mode === "fleet" ? "Fleet 동시 시험" : `${latest.selectedRobotId} · Type ${latest.selectedRobotType}`;
    document.getElementById("phase7-robot-completed").textContent = `${latest.completedRobotCount.toLocaleString()}대`;
    document.getElementById("result-completed-robots").textContent =
      `완료율 ${formatRate(completionRate)}${latest.arrived ? "" : " · 수동 종료 포함"}`;
    document.getElementById("phase7-capacity").textContent =
      `${latest.capacity.toLocaleString()}명`;
    document.getElementById("phase7-capacity-deficit").textContent =
      `${latest.capacityDeficit.toLocaleString()}명`;
    document.getElementById("phase7-duration").textContent =
      `${latest.virtualElapsedSeconds.toFixed(2)} s`;
    document.getElementById("result-real-duration").textContent =
      `실제 실행 ${latest.realExecutionSeconds.toFixed(2)} s · 일시정지 포함 ${latest.wallElapsedSeconds.toFixed(2)} s`;
    document.getElementById("result-capacity-ratio").textContent =
      latest.totalCasualties ? `부상자 대비 ${latest.capacityRatio.toFixed(1)}%` : "부상자 대비 계산 불가";

    const snapshotNote = document.getElementById("experiment-snapshot-note");
    snapshotNote.hidden = false;
    snapshotNote.textContent =
      `현재 입력과 구분된 실험 시작 스냅샷 · 중심 ${snapshot.analysisCenter.latitude.toFixed(6)}, ` +
      `${snapshot.analysisCenter.longitude.toFixed(6)} · 확률 ${Object.entries(snapshot.probabilities)
        .map(([type, value]) => `${type.toUpperCase()} ${(value * 100).toFixed(1)}%`)
        .join(" / ")}`;

    const robotBody = document.getElementById("results-robot-table-body");
    robotBody.replaceChildren();
    const selected = latest.selectedRobotId;
    const robotTrials = new Map(
      (latest.robotTrialResults || []).map((trial) => [trial.robotId, trial]),
    );
    latest.finalRobotPositions.forEach(function (robot) {
      const isSelected = robot.id === selected;
      const trial = robotTrials.get(robot.id);
      const hasSingleTrial = latest.mode !== "fleet" && isSelected;
      appendTableRow(robotBody, [
        robot.id,
        `Type ${robot.type}`,
        `${robot.stationId} · ${robot.stationName || robot.stationId}`,
        `${robot.capacity}명`,
        trial ? trial.scenarioLabel : (hasSingleTrial ? latest.scenarioLabel : "시험 미실행"),
        trial
          ? `${trial.trialDistanceMeters.toFixed(2)}m`
          : (hasSingleTrial ? `${latest.trialDistanceMeters.toFixed(2)}m` : "시험 미실행"),
        trial || hasSingleTrial ? `${(trial?.virtualStartSeconds ?? 0).toFixed(2)} s` : "—",
        trial
          ? `${trial.expectedMotionSeconds.toFixed(2)}s`
          : (hasSingleTrial ? `${latest.expectedMotionSeconds.toFixed(2)}s` : "시험 미실행"),
        robot.status === "ARRIVED" && (trial || hasSingleTrial)
          ? `${(trial?.virtualElapsedSeconds ?? latest.virtualElapsedSeconds).toFixed(2)} s` : "—",
        trial
          ? `${trial.virtualElapsedSeconds.toFixed(2)}s`
          : (hasSingleTrial ? `${latest.virtualElapsedSeconds.toFixed(2)}s` : "시험 미실행"),
        trial
          ? `${trial.realExecutionSeconds.toFixed(2)}s`
          : (hasSingleTrial ? `${latest.realExecutionSeconds.toFixed(2)}s` : "시험 미실행"),
        trial || hasSingleTrial ? robot.status : "시험 미참여",
      ]);
    });
    if (latest.finalRobotPositions.length === 0) {
      appendTableRow(robotBody, ["실험 로봇 없음", ...Array(11).fill("—")]);
    }

    const situationBody = document.getElementById("results-situation-table-body");
    situationBody.replaceChildren();
    snapshot.analysis.situations.forEach(function (situation) {
      const counts = situation.counts;
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
      const confirmed = counts.red + counts.yellow + counts.green + counts.black;
      const density = (total / (Math.PI * 30 ** 2)) * 1000;
      appendTableRow(situationBody, [
        situation.id,
        counts.red,
        counts.yellow,
        counts.green,
        counts.black,
        counts.white,
        total,
        total === 0 ? "계산 불가" : `${((confirmed / total) * 100).toFixed(1)}%`,
        `${density.toFixed(2)}`,
      ]);
    });
    if (snapshot.analysis.situations.length === 0) {
      appendTableRow(situationBody, ["Situation 없음", "—", "—", "—", "—", "—", "—", "계산 불가", "계산 불가"]);
    }

    const stationBody = document.getElementById("results-station-table-body");
    stationBody.replaceChildren();
    snapshot.stations.forEach(function (station) {
      const total = station.counts.A + station.counts.B + station.counts.C;
      const capacity = station.counts.A + station.counts.B * 2 + station.counts.C * 4;
      appendTableRow(stationBody, [
        station.id,
        station.name || station.id,
        station.position.lat.toFixed(6),
        station.position.lng.toFixed(6),
        station.counts.A,
        station.counts.B,
        station.counts.C,
        total,
        `${capacity}명`,
      ]);
    });
    if (snapshot.stations.length === 0) {
      appendTableRow(stationBody, ["Station 없음", "—", "—", "—", "—", "—", "—", "—", "—"]);
    }
    downloadCsvButton.disabled = false;
    downloadJsonButton.disabled = false;
  }

  function buildExportData() {
    const latest = results.length ? results[results.length - 1] : null;
    if (!latest) {
      return null;
    }
    return {
      exportedAt: new Date().toISOString(),
      experiment: latest,
      independentMotionTests: window.RescueSimMotionTest.getHistory(),
      experimentMotionTestSnapshot: latest.motionTestSnapshot || [],
    };
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  const csvFormulaPrefix = /^[\t\r\n]|^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]*[=+@\uFF1D\uFF0B\uFF0D\uFF20-]/u;

  function csvCell(value) {
    const text = value === null || value === undefined ? "" : String(value);
    const escaped = typeof value === "string" && csvFormulaPrefix.test(text) ? "'" + text : text;
    return `"${escaped.replace(/"/g, '""')}"`;
  }

  function downloadCsv() {
    const data = buildExportData();
    if (!data) {
      throw new Error("CSV로 저장할 실험 결과가 없습니다.");
    }
    const latest = data.experiment;
    const analysis = latest.inputSnapshot.analysis;
    const rows = [
      ["구분", "항목", "값", "단위"],
      ["실험", "실험 ID", latest.experimentId, ""],
      ["실험", "실험 유형", latest.mode === "fleet" ? "복수 로봇 통합" : "단일 로봇", ""],
      ["실험", "시작 시각", latest.startedAt, ""],
      ["실험", "종료 시각", latest.endedAt, ""],
      ["실험", "Fleet 시험 모드", latest.mode === "fleet" ? window.RescueSimSimulation.describeFleetMode(latest.fleetMode ?? "mixed").label : "", ""],
      ["실험", "Fleet 공통 적용 회전반경", latest.fleetTurnRadiusMeters ?? "", "m"],
      ["실험", "가상 소요시간", latest.virtualElapsedSeconds, "s"],
      ["실험", "시나리오", latest.scenarioLabel, ""],
      ["실험", "시험거리", latest.trialDistanceMeters, "m"],
      ["실험", "회전각", latest.turnAngleDegrees, "deg"],
      ["실험", "회전반경", latest.turnRadiusMeters, "m"],
      ["실험", "초기 위치 위도", latest.initialPosition.latitude, "deg"],
      ["실험", "초기 위치 경도", latest.initialPosition.longitude, "deg"],
      ["실험", "최종 위치 위도", latest.finalPosition.latitude, "deg"],
      ["실험", "최종 위치 경도", latest.finalPosition.longitude, "deg"],
      ["설정", "분석 중심 위도", latest.inputSnapshot.analysisCenter.latitude, "deg"],
      ["설정", "분석 중심 경도", latest.inputSnapshot.analysisCenter.longitude, "deg"],
      ["설정", "분석 반경", latest.inputSnapshot.analysisRadiusMeters, "m"],
      ...Object.entries(latest.inputSnapshot.probabilities).map(([type, value]) => [
        "가상 확률", type.toUpperCase(), value * 100, "%",
      ]),
      ["통계", "전체 사상자", analysis.totalCasualties, "명"],
      ["통계", "Red", analysis.casualtyTotals.red, "명"],
      ["통계", "Yellow", analysis.casualtyTotals.yellow, "명"],
      ["통계", "Green", analysis.casualtyTotals.green, "명"],
      ["통계", "Black", analysis.casualtyTotals.black, "명"],
      ["통계", "White", analysis.casualtyTotals.white, "명"],
      ["통계", "상태 확인 인원", analysis.confirmedCasualties, "명"],
      ["통계", "상태 미확인 인원", analysis.unknownCasualties, "명"],
      ["통계", "상태 확인율", analysis.confirmedRate === null ? "계산 불가" : analysis.confirmedRate * 100, "%"],
      ["통계", "상태 미확인율", analysis.unknownRate === null ? "계산 불가" : analysis.unknownRate * 100, "%"],
      ["통계", "전체 밀집도", analysis.totalDensityPerThousandSquareMeters === null
        ? "계산 불가"
        : analysis.totalDensityPerThousandSquareMeters, "명/1,000m²"],
      ["통계", "전체 로봇", latest.totalRobotCount, "대"],
      ["통계", "실험 미참여 로봇", Math.max(0, latest.totalRobotCount - (latest.mode === "fleet" ? latest.robotTrialResults.length : 1)), "대"],
      ["통계", "실험 완료 로봇", latest.completedRobotCount, "대"],
      ["통계", "가상 1회 최대 수용 능력", latest.capacity, "명"],
      ["통계", "가상 수용 능력 부족", latest.capacityDeficit, "명"],
      ["통계", "가상 수용 능력 비율", latest.totalCasualties ? latest.capacityRatio : "계산 불가", "%"],
      ["통계", "가상 수용 능력 초과", Math.max(0, latest.capacity - latest.totalCasualties), "명"],
      ["로봇", "ID", "유형", "Station ID", "Station 이름", "수용 인원", "가상 시험", "시험 거리(m)", "예상 시간(s)", "가상 경과(s)", "실제 시험 시간(s)", "최종 상태", "가상 출발(s)", "가상 완료(s)"],
    ];
    const robotTrials = new Map(
      (latest.robotTrialResults || []).map((trial) => [trial.robotId, trial]),
    );
    latest.finalRobotPositions.forEach(function (robot) {
      const selected = robot.id === latest.selectedRobotId;
      const trial = robotTrials.get(robot.id);
      const hasSingleTrial = latest.mode !== "fleet" && selected;
      rows.push([
        "로봇",
        robot.id,
        `Type ${robot.type}`,
        robot.stationId,
        robot.stationName || robot.stationId,
        robot.capacity,
        trial ? trial.scenarioLabel : (hasSingleTrial ? latest.scenarioLabel : ""),
        trial ? trial.trialDistanceMeters.toFixed(3) : (hasSingleTrial ? latest.trialDistanceMeters.toFixed(3) : ""),
        trial ? trial.expectedMotionSeconds.toFixed(3) : (hasSingleTrial ? latest.expectedMotionSeconds.toFixed(3) : ""),
        trial ? trial.virtualElapsedSeconds.toFixed(3) : (hasSingleTrial ? latest.virtualElapsedSeconds.toFixed(3) : ""),
        trial ? trial.realExecutionSeconds.toFixed(3) : (hasSingleTrial ? latest.realExecutionSeconds.toFixed(3) : ""),
        robot.status,
        trial || hasSingleTrial ? (trial?.virtualStartSeconds ?? 0) : "",
        robot.status === "ARRIVED" && (trial || hasSingleTrial)
          ? (trial?.virtualElapsedSeconds ?? latest.virtualElapsedSeconds) : "",
      ]);
    });
    rows.push(["입력 로봇", "ID", "유형", "Station ID", "Station 이름", "위도", "경도", "수용 인원", "최대 속도(m/s)"]);
    latest.inputSnapshot.robots.forEach(function (robot) {
      rows.push([
        "입력 로봇",
        robot.id,
        `Type ${robot.type}`,
        robot.stationId,
        robot.stationName || robot.stationId,
        robot.latitude,
        robot.longitude,
        robot.capacity,
        robot.maxSpeedMps,
      ]);
    });
    rows.push(["Station", "ID", "이름", "위도", "경도", "Type A", "Type B", "Type C", "전체 로봇", "최대 수용 인원"]);
    latest.inputSnapshot.stations.forEach(function (station) {
      rows.push([
        "Station",
        station.id,
        station.name || station.id,
        station.position.lat,
        station.position.lng,
        station.counts.A,
        station.counts.B,
        station.counts.C,
        station.totalRobots,
        station.capacity,
      ]);
    });
    rows.push(["Situation", "ID", "Red", "Yellow", "Green", "Black", "White", "전체", "밀집도/1,000m²"]);
    analysis.situations.forEach(function (situation) {
      const counts = situation.counts;
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
      rows.push([
        "Situation",
        situation.id,
        counts.red,
        counts.yellow,
        counts.green,
        counts.black,
        counts.white,
        total,
        ((total / (Math.PI * 30 ** 2)) * 1000).toFixed(3),
      ]);
    });
    rows.push(["독립 주행시험", "유형", "시나리오", "거리(m)", "예상시간(s)", "경과시간(s)"]);
    data.independentMotionTests.forEach(function (trial) {
      rows.push([
        "독립 주행시험",
        trial.typeLabel,
        trial.scenarioLabel,
        trial.distanceMeters,
        trial.expectedTimeSeconds,
        trial.elapsedSeconds,
      ]);
    });
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    downloadFile(`${latest.experimentId}-results.csv`, csv, "text/csv;charset=utf-8");
  }

  function downloadJson() {
    const data = buildExportData();
    if (!data) {
      throw new Error("JSON으로 저장할 실험 결과가 없습니다.");
    }
    const latest = data.experiment;
    downloadFile(
      `${latest.experimentId}-results.json`,
      JSON.stringify(data, null, 2),
      "application/json;charset=utf-8",
    );
  }

  function renderPositionIndex(latest) {
    positionIndex.replaceChildren();
    if (!latest) {
      positionIndex.textContent = "저장된 실험 위치가 없습니다.";
      return;
    }
    const heading = document.createElement("strong");
    heading.textContent = "로봇 위치 빠른 찾기";
    positionIndex.appendChild(heading);
    latest.initialRobotPositions.forEach(function (position) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.positionKey = `initial:${position.id}`;
      button.textContent = `${position.id} · 시작 · ${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`;
      positionIndex.appendChild(button);
    });
    latest.finalRobotPositions.forEach(function (position) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.positionKey = `final:${position.id}`;
      button.textContent = `${position.id} · 종료 · ${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)} · ${position.status}`;
      positionIndex.appendChild(button);
    });
  }

  let renderedSummaryResult;

  // 최근 실행 결과를 Results 요약 패널과 실행 이력에 반영합니다.
  function renderResultSummary() {
    const latest = results.length > 0 ? results[results.length - 1] : null;
    if (renderedSummaryResult === latest) {
      return;
    }
    const empty = document.getElementById("simulation-result-empty");
    const content = document.getElementById("simulation-result-content");
    const historyMount = document.getElementById("simulation-result-history");
    historyMount.replaceChildren();

    if (!latest) {
      empty.hidden = false;
      content.hidden = true;
      document.getElementById("results-robot-position-note").textContent =
        "실험 실행 전에는 저장된 초기·최종 로봇 위치가 없습니다.";
      setPositionControlsAvailable(false);
      document.getElementById("experiment-kpi-empty").hidden = false;
      document.getElementById("experiment-kpi-empty").textContent =
        "실험을 실행하지 않아 저장된 결과가 없습니다.";
      document.getElementById("experiment-kpi-grid").hidden = true;
      document.getElementById("experiment-snapshot-note").hidden = true;
      downloadCsvButton.disabled = true;
      downloadJsonButton.disabled = true;
      document.getElementById("results-robot-table-body").innerHTML =
        '<tr><td colspan="10">실험 결과 없음</td></tr>';
      document.getElementById("results-situation-table-body").innerHTML =
        '<tr><td colspan="9">실험 결과 없음</td></tr>';
      document.getElementById("results-station-table-body").innerHTML =
        '<tr><td colspan="9">실험 결과 없음</td></tr>';
      renderPositionIndex(null);
      renderedSummaryResult = null;
      return;
    }

    renderExperimentDetails(latest);
    empty.hidden = true;
    content.hidden = false;
    const savedAnalysis = latest.inputSnapshot && latest.inputSnapshot.analysis;
    const casualtyTotals = savedAnalysis && savedAnalysis.casualtyTotals
      ? savedAnalysis.casualtyTotals
      : { red: 0, yellow: 0, green: 0, black: 0, white: 0 };
    document.getElementById("result-classification-counts").textContent =
      `분류별 스냅샷 — Red ${casualtyTotals.red || 0} · Yellow ${casualtyTotals.yellow || 0} · ` +
      `Green ${casualtyTotals.green || 0} · Black ${casualtyTotals.black || 0} · White ${casualtyTotals.white || 0}`;
    const confirmedRate = savedAnalysis ? savedAnalysis.confirmedRate : null;
    const unknownRate = savedAnalysis ? savedAnalysis.unknownRate : null;
    document.getElementById("result-classification-rates").textContent =
      `상태 확인율 ${confirmedRate === null || confirmedRate === undefined ? "계산 불가" : `${(confirmedRate * 100).toFixed(1)}%`} · ` +
      `상태 미확인율 ${unknownRate === null || unknownRate === undefined ? "계산 불가" : `${(unknownRate * 100).toFixed(1)}%`}`;
    const fleetMode = latest.mode === "fleet"
      ? window.RescueSimSimulation.describeFleetMode(latest.fleetMode ?? "mixed")
      : null;
    const commonConditions = latest.fleetTurnRadiusMeters === undefined
      ? fleetMode?.conditions
      : `회전각 ${latest.fleetMode === "uturn" ? 180 : 90}° · 공통 회전반경 ${latest.fleetTurnRadiusMeters} m`;
    const specifications = document.getElementById("result-fleet-specifications");
    specifications.hidden = !fleetMode;
    if (fleetMode) {
      const byType = new Map(latest.inputSnapshot.robots.map(robot => [robot.type, robot]));
      specifications.textContent = [...byType].sort(([a], [b]) => a.localeCompare(b)).map(([type, robot]) =>
        `Type ${type} · 최대속력 ${robot.maxSpeedMps} m/s · 가속 ${robot.accelerationMps2} m/s² · 감속 ${robot.decelerationMps2} m/s² · 회전 ${robot.turnRateDegPerSec}°/s · 최소 반경 ${robot.minimumTurnRadiusMeters} m`
      ).join(" / ");
    }
    document.getElementById("result-trial-summary").textContent =
      latest.mode === "fleet"
        ? `Fleet · ${fleetMode.label} · ${commonConditions}`
        : `${latest.scenarioLabel} · ${latest.trialDistanceMeters.toFixed(2)}m · ` +
          `예상 ${latest.expectedMotionSeconds.toFixed(2)}s · 회전 ${latest.turnAngleDegrees.toFixed(1)}°`;
    document.getElementById("simulation-result-meta").textContent =
      `실험 ID ${latest.experimentId} · 시작 ${new Date(latest.startedAt).toLocaleString()} · ` +
      `종료 ${new Date(latest.endedAt).toLocaleString()} · 로봇 상태 ${latest.finalStatus}`;
    document.getElementById("simulation-result-position-note").textContent =
      latest.mode === "fleet"
        ? "지도는 가상 좌표 사이를 보간하며, 지도상 거리와 운동학 시험 거리는 서로 다릅니다. 시험 속력은 독립 운동학 계산값입니다."
        : (latest.arrived
          ? "지정한 가상 종료 위치에 도착했습니다. 지도 좌표는 주행 가능한 도로나 실제 구조 완료를 의미하지 않습니다."
          : "실험을 수동 종료해 지정한 목표에 도착하지 않았을 수 있습니다. 지도 좌표는 실제 주행 경로가 아닙니다.");
    document.getElementById("results-robot-position-note").textContent =
      "점선 테두리는 시작, 실선 테두리는 종료 위치입니다. 숫자가 있는 마커를 열면 같은 좌표의 유형과 ID를 확인할 수 있습니다.";

    results.slice().reverse().forEach(function (result) {
      const item = document.createElement("article");
      item.className = "simulation-result-history-item";
      const heading = document.createElement("h3");
      heading.textContent =
        result.mode === "fleet"
          ? `${result.experimentId} · 복수 로봇 ${result.totalRobotCount.toLocaleString()}대`
          : `${result.experimentId} · ${result.selectedRobotId} · ${result.scenarioLabel}`;
      const details = document.createElement("p");
      details.textContent =
        `가상 ${result.virtualElapsedSeconds.toFixed(2)}초 · ` +
        (result.mode === "fleet"
          ? `완료 ${result.completedRobotCount.toLocaleString()}/${result.totalRobotCount.toLocaleString()}대 · `
          : `예상 주행 ${result.expectedMotionSeconds.toFixed(2)}초 · `) +
        `${result.arrived ? "도착" : "수동 종료"} · ` +
        (result.mode === "fleet" ? "공통 가상 시계" : `Type ${result.selectedRobotType}`) +
        ` · 수용 능력 ${result.capacity.toLocaleString()}명`;
      item.append(heading, details);
      historyMount.appendChild(item);
    });
    renderedSummaryResult = latest;
    setPositionControlsAvailable(true);
  }

  function renderLatestResultPositions() {
    const latest = results.length > 0 ? results[results.length - 1] : null;
    if (positionLayerResult === latest) {
      return;
    }
    positionLayerResult = latest;
    const initial = latest?.initialRobotPositions || [];
    const final = latest?.finalRobotPositions || [];
    latestResultInitialPositionsById = new Map(initial.map((position) => [position.id, position]));
    latestResultFinalPositionsById = new Map(final.map((position) => [position.id, position]));
    initialPositionGroups.replace(initial);
    finalPositionGroups.replace(final);
    renderPositionIndex(latest);
  }

  function setRobotTypeVisibility(type, visible) {
    if (!Object.prototype.hasOwnProperty.call(positionTypeVisibility, type)) {
      return false;
    }
    const nextVisibility = Boolean(visible);
    if (positionTypeVisibility[type] !== nextVisibility) {
      positionTypeVisibility[type] = nextVisibility;
      initialPositionGroups.setTypeVisibility(type, nextVisibility);
      finalPositionGroups.setTypeVisibility(type, nextVisibility);
    }
    robotTypeControls.forEach(function (control) {
      if (control.dataset.robotTypeFilter === type) {
        control.checked = Boolean(visible);
      }
    });
    return true;
  }

  function setRobotIdVisibility(visible) {
    const nextVisibility = Boolean(visible);
    if (robotIdVisibility !== nextVisibility) {
      robotIdVisibility = nextVisibility;
      initialPositionGroups.setIdVisibility(nextVisibility);
      finalPositionGroups.setIdVisibility(nextVisibility);
    }
    robotIdControls.forEach((control) => { control.checked = robotIdVisibility; });
  }

  function showPositionFromIndex(key) {
    const initial = key.startsWith("initial:");
    if (!initial && !key.startsWith("final:")) {
      return;
    }
    const positionsById = initial ? latestResultInitialPositionsById : latestResultFinalPositionsById;
    const robot = positionsById.get(key.slice(initial ? 8 : 6));
    if (!robot) {
      return;
    }
    if (!positionTypeVisibility[robot.type]) {
      setRobotTypeVisibility(robot.type, true);
      window.RescueSimStations.setRobotTypeVisibility(robot.type, true);
    }
    const layer = initial ? "experimentInitialPositions" : "robotFinalPositions";
    const controls = initial ? initialLayerControls : finalLayerControls;
    const positionGroups = initial ? initialPositionGroups : finalPositionGroups;
    mapApi.setOverlayVisibility(layer, true);
    controls.forEach((control) => { control.checked = true; });
    mapApi.map.setView([robot.latitude, robot.longitude], Math.max(mapApi.map.getZoom(), 17));
    window.setTimeout(() => positionGroups.openRobot(robot.id), 180);
  }

  // 새 실험 결과는 불변 복사본으로 보존하고 지도·화면에 최신 실행을 표시합니다.
  function save(result) {
    if (!result || !result.experimentId || !Array.isArray(result.initialRobotPositions)) {
      throw new Error("저장할 시뮬레이션 결과 형식이 유효하지 않습니다.");
    }
    const savedResult = freezeValue(cloneValue(result));
    results.push(savedResult);
    renderResultSummary();
    renderLatestResultPositions();
    mapApi.setOverlayVisibility("experimentInitialPositions", true);
    mapApi.setOverlayVisibility("robotFinalPositions", true);
    setPositionControlsAvailable(true);
    window.dispatchEvent(new Event("rescue-sim-results-updated"));
    return savedResult.experimentId;
  }

  function refresh() {
    renderResultSummary();
    renderLatestResultPositions();
  }

  // 로컬 저장 또는 JSON 파일에서 읽은 과거 실험 결과를 복원합니다.
  function replaceAll(records) {
    if (!Array.isArray(records) || records.some(function (record) {
      return !record || typeof record.experimentId !== "string" ||
        !record.inputSnapshot || !Array.isArray(record.initialRobotPositions) ||
        !Array.isArray(record.finalRobotPositions);
    })) {
      return false;
    }
    const restored = records.map((record) => freezeValue(cloneValue(record)));
    results.length = 0;
    restored.forEach((record) => results.push(record));
    refresh();
    window.dispatchEvent(new Event("rescue-sim-results-updated"));
    return true;
  }

  window.RescueSimResults = {
    save: save,
    refresh: refresh,
    setRobotTypeVisibility: setRobotTypeVisibility,
    setRobotIdVisibility: setRobotIdVisibility,
    showPositionFromIndex: showPositionFromIndex,
    getAll: function () {
      return results.slice();
    },
    getLatest: function () {
      return results.length > 0 ? results[results.length - 1] : null;
    },
    replaceAll: replaceAll,
  };

  downloadCsvButton.addEventListener("click", downloadCsv);
  downloadJsonButton.addEventListener("click", downloadJson);
  renderResultSummary();
  window.dispatchEvent(new Event("rescue-sim-results-ready"));
})();
