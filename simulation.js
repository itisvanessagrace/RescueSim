"use strict";

(function () {
  const mapApi = window.RescueSimMap;
  const robotApi = window.RescueSimRobots;
  const analysisApi = window.RescueSimAnalysis;
  const stationApi = window.RescueSimStations;
  const kinematics = window.RescueSimKinematics;
  const form = document.getElementById("simulation-form");
  const robotSelect = document.getElementById("simulation-robot");
  const scenarioSelect = document.getElementById("simulation-scenario");
  const statusElement = document.getElementById("simulation-status");
  const distanceReadout = document.getElementById("simulation-distance-readout");
  const speedSelect = document.getElementById("simulation-playback-speed");
  const fleetStartButton = document.getElementById("simulation-start-fleet");
  const fleetLaunchStatus = document.getElementById("simulation-fleet-launch-status");
  const typeCountLabel = document.getElementById("simulation-type-counts");
  const speedLabel = document.getElementById("simulation-speed-current");
  const modeLabel = document.getElementById("simulation-run-mode");
  const registeredCountLabel = document.getElementById("simulation-total-robots");
  const startFields = [
    document.getElementById("simulation-start-latitude"),
    document.getElementById("simulation-start-longitude"),
  ];
  const endFields = [
    document.getElementById("simulation-end-latitude"),
    document.getElementById("simulation-end-longitude"),
  ];
  const scenarioLabels = {
    straight: "직선 주행",
    curve: "곡선 주행",
    turn90: "90도 방향 전환",
    uturn: "180도 U턴",
    inPlace: "제자리 회전",
  };
  const fleetModeSelect = document.getElementById("simulation-fleet-mode");
  const fleetModeNote = document.getElementById("simulation-fleet-mode-note");
  const fleetPresets = new Map([
    ["straight", { label: "동일 직선 시험", conditions: "직선 12 m" }],
    ["curve", { label: "동일 곡선 90° 시험", conditions: "회전각 90°, 기준 반경 2 m" }],
    ["turn90", { label: "동일 90° 방향 전환 시험", conditions: "회전각 90°, 기준 반경 2 m" }],
    ["uturn", { label: "동일 U턴 180° 시험", conditions: "회전각 180°, 기준 반경 2 m" }],
    ["mixed", { label: "기존 혼합 시험", conditions: "배열 순서에 따라 직선·곡선·90° 전환·U턴을 반복 배정" }],
  ]);
  function describeFleetMode(mode) {
    const preset = fleetPresets.get(mode);
    if (!preset) {
      return null;
    }
    return {
      label: preset.label,
      conditions: mode === "straight" || mode === "mixed" ? preset.conditions
        : `${preset.conditions} · 동일 회전 시험은 참여 제원 중 가장 큰 최소 회전반경을 모두에게 적용 (최소 2 m)`,
    };
  }

  function renderFleetModeNote() {
    fleetModeNote.textContent = describeFleetMode(fleetModeSelect.value).conditions;
  }

  const robotStatusLabels = {
    IDLE: "대기",
    MOVING: "이동 중",
    TURNING: "회전 중",
    ARRIVED: "도착",
    FINISHED: "실험 종료",
  };
  const fleetMapPane = mapApi.map.createPane("fleetRuntimePane");
  fleetMapPane.style.zIndex = "700";
  mapApi.registerOverlay("fleetRuntimePositions", L.layerGroup(), false);
  const fleetMapGroups = window.RescueSimRobotVisuals.createPositionGroups(
    mapApi.getOverlayLayer("fleetRuntimePositions"),
    {
      pane: "fleetRuntimePane",
      kind: "live",
      title: "Fleet 가상 위치",
      trackMovement: true,
      describe: (robot) => `${robot.stationId} · ${robotStatusLabels[robot.status]} · ${robot.latitude.toFixed(6)}, ${robot.longitude.toFixed(6)}`,
    },
  );
  let mapViewVisible = false;
  let displayedFleet = null;
  let lastMapUpdate = -Infinity;

  let simulationState = "idle";
  let runtime = null;
  let animationFrameId = null;
  let lastFrameTimestamp = null;
  let experimentSequence = 1;
  let activePicker = null;
  let sourceRobots = [];

  // 현재 데이터와 실험 스냅샷 사이의 참조 공유를 막습니다.
  function cloneValue(value) {
    if (Array.isArray(value)) {
      return value.map(cloneValue);
    }
    if (value && typeof value === "object") {
      const copy = {};
      Object.keys(value).forEach(function (key) {
        copy[key] = cloneValue(value[key]);
      });
      return copy;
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

  // 숫자 좌표 입력을 확인하고 지도 모듈의 대한민국 범위 검증을 재사용합니다.
  function readPosition(fields, label) {
    const latitudeText = fields[0].value.trim();
    const longitudeText = fields[1].value.trim();
    const latitude = Number(latitudeText);
    const longitude = Number(longitudeText);
    if (
      latitudeText === "" ||
      longitudeText === "" ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      return { error: `${label} 위도와 경도를 유효한 숫자로 입력해 주세요.` };
    }

    const error = mapApi.validateCoordinates(latitude, longitude);
    if (error) {
      return { error: `${label}: ${error}` };
    }
    if (!mapApi.isAnalysisAreaApplied()) {
      return { error: "먼저 Input 탭에서 반경 200m 분석 영역을 적용해 주세요." };
    }
    const center = mapApi.getAnalysisCenter();
    const distance = mapApi.map.distance(
      L.latLng(latitude, longitude),
      center,
    );
    if (distance > mapApi.analysisRadiusMeters + 0.01) {
      return { error: `${label}는 반경 200m 분석 영역 안에 있어야 합니다.` };
    }
    return { value: { latitude: latitude, longitude: longitude } };
  }

  function readPositiveNumber(input, label, min, max) {
    const raw = input.value.trim();
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < min || value > max) {
      return { error: `${label}은 ${min}~${max} 범위의 유한한 숫자여야 합니다.` };
    }
    return { value: value };
  }

  function setStatus(message, state) {
    statusElement.textContent = message;
    statusElement.dataset.state = state || "";
  }

  function setFleetLaunchStatus(message, state) {
    fleetLaunchStatus.textContent = message;
    fleetLaunchStatus.dataset.state = state || "";
  }

  // 선택 로봇의 기본 출발점과 분석 중심 목표점을 입력 폼에 채웁니다.
  function populateRobotCoordinates(robotId) {
    const robot = robotApi.getAllRobots().find(function (item) {
      return item.id === robotId;
    });
    if (!robot) {
      return;
    }

    startFields[0].value = robot.latitude.toFixed(6);
    startFields[1].value = robot.longitude.toFixed(6);
    const center = mapApi.getAnalysisCenter();
    endFields[0].value = center.lat.toFixed(6);
    endFields[1].value = center.lng.toFixed(6);
    if (scenarioSelect.value === "inPlace") {
      copyStartToEnd();
    }
    refreshPreview();
  }

  function copyStartToEnd() {
    endFields[0].value = startFields[0].value;
    endFields[1].value = startFields[1].value;
  }

  // 현재 입력에 맞춰 로봇 선택 항목을 갱신하되 실행 중인 스냅샷은 건드리지 않습니다.
  function refreshRobotOptions() {
    if (simulationState === "running" || simulationState === "paused") {
      return;
    }

    sourceRobots = robotApi.getAllRobots().map(cloneValue);
    const selectedId = robotSelect.value;
    robotSelect.replaceChildren();
    sourceRobots.forEach(function (robot) {
      const option = document.createElement("option");
      option.value = robot.id;
      option.textContent = `${robot.id} · Type ${robot.type} · ${robot.stationId}`;
      robotSelect.appendChild(option);
    });

    if (sourceRobots.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "등록된 로봇 없음";
      robotSelect.appendChild(option);
      setStatus("Simulation을 시작하려면 Input 탭에서 Station과 로봇을 먼저 등록하세요.", "error");
      if (!mapApi.isAnalysisAreaApplied()) {
        setFleetLaunchStatus("중심 좌표를 입력하거나 지도에서 선택한 뒤 분석 영역을 적용하세요.", "");
      } else if (stationApi.getSummary().stationCount === 0) {
        setFleetLaunchStatus("Station을 추가하고 위치와 유형별 로봇 대수를 적용하세요.", "");
      } else {
        setFleetLaunchStatus("Station에 Type A, B, C 중 하나 이상의 로봇 대수를 입력하고 적용하세요.", "");
      }
      updateControlAvailability();
      refreshPreview();
      return;
    }
    if (!mapApi.isAnalysisAreaApplied()) {
      setFleetLaunchStatus("Input 탭에서 분석 영역을 먼저 적용하세요.", "");
    } else {
      setFleetLaunchStatus(
        `${sourceRobots.length.toLocaleString()}대 등록됨 · Simulation에서 전체 Fleet 시험을 시작할 수 있습니다.`,
        "success",
      );
    }

    if (
      simulationState !== "running" &&
      simulationState !== "paused" &&
      statusElement.textContent.startsWith("Simulation을 시작하려면")
    ) {
      setStatus("가상 로봇이 준비되었습니다. 실험 조건을 확인하고 시작하세요.", "");
    }

    const nextId = sourceRobots.some((robot) => robot.id === selectedId)
      ? selectedId
      : sourceRobots[0].id;
    robotSelect.value = nextId;
    if (nextId !== selectedId || !startFields[0].value) {
      populateRobotCoordinates(nextId);
    } else {
      refreshPreview();
    }
    updateControlAvailability();
  }

  // 선택 로봇의 제원과 시작·목표 좌표로 기존 운동학 계산기를 호출합니다.
  function readConfiguration() {
    const robot = sourceRobots.find((item) => item.id === robotSelect.value);
    if (!robot) {
      return { error: "실험할 가상 로봇을 선택해 주세요." };
    }
    const startResult = readPosition(startFields, "시작 위치");
    if (startResult.error) {
      return startResult;
    }
    const endResult = readPosition(endFields, "종료 위치");
    if (endResult.error) {
      return endResult;
    }

    const scenario = scenarioSelect.value;
    if (
      scenario === "inPlace" &&
      (
        startResult.value.latitude !== endResult.value.latitude ||
        startResult.value.longitude !== endResult.value.longitude
      )
    ) {
      return { error: "제자리 회전은 이동하지 않으므로 종료 좌표를 시작 좌표와 같게 설정해 주세요." };
    }

    const mapDistanceMeters = mapApi.map.distance(
      L.latLng(startResult.value.latitude, startResult.value.longitude),
      L.latLng(endResult.value.latitude, endResult.value.longitude),
    );
    const values = {
      distanceMeters: scenario === "straight" ? mapDistanceMeters : 0,
      turnAngleDegrees: 0,
      turnRadiusMeters: 0,
    };

    if (scenario !== "straight") {
      const angle = readPositiveNumber(
        document.getElementById("simulation-angle"),
        "회전 각도",
        0.01,
        kinematics.maxAngleDegrees,
      );
      if (angle.error) {
        return angle;
      }
      values.turnAngleDegrees = angle.value;
    }
    if (scenario !== "straight" && scenario !== "inPlace") {
      const radius = readPositiveNumber(
        document.getElementById("simulation-radius"),
        "회전반경",
        0.01,
        kinematics.maxRadiusMeters,
      );
      if (radius.error) {
        return radius;
      }
      values.turnRadiusMeters = radius.value;
    }

    const specification = {
      maxSpeedMps: robot.maxSpeedMps,
      accelerationMps2: robot.accelerationMps2,
      decelerationMps2: robot.decelerationMps2,
      turnRateDegPerSec: robot.turnRateDegPerSec,
      minimumTurnRadiusMeters: robot.minimumTurnRadiusMeters,
      canRotateInPlace: robot.canRotateInPlace,
    };
    const trial = kinematics.buildTrial(specification, scenario, values);
    if (trial.error) {
      return trial;
    }
    return {
      robot: robot,
      startPosition: startResult.value,
      targetPosition: endResult.value,
      mapDistanceMeters: mapDistanceMeters,
      scenario: scenario,
      specification: specification,
      trial: trial,
    };
  }

  // 입력 시나리오를 기존 운동학 모델로 미리 계산하고 Canvas에 준비 상태를 그립니다.
  function refreshPreview() {
    const configuration = readConfiguration();
    if (configuration.error) {
      distanceReadout.textContent = configuration.error;
      window.RescueSimSimulationView.draw(null, null);
      return;
    }

    const modelDistance = configuration.trial.distanceMeters;
    const endpointDistance = configuration.mapDistanceMeters;
    distanceReadout.textContent = configuration.scenario === "straight"
      ? `직선 등가거리 ${modelDistance.toFixed(2)}m · 예상 ${configuration.trial.expectedTimeSeconds.toFixed(2)}초`
      : `운동학 거리 ${modelDistance.toFixed(2)}m · 지도 좌표 간 ${endpointDistance.toFixed(2)}m · 예상 ${configuration.trial.expectedTimeSeconds.toFixed(2)}초`;
    window.RescueSimSimulationView.draw(null, {
      robot: configuration.robot,
      trial: configuration.trial,
    });
    document.getElementById("simulation-selected-robot").textContent =
      `${configuration.robot.id} · Type ${configuration.robot.type}`;
  }

  // 회전 환경별 입력과 실행 중 설정 잠금 상태를 동기화합니다.
  function updateControlAvailability() {
    const locked = simulationState === "running" || simulationState === "paused";
    const hasRobots = sourceRobots.length > 0;
    const scenario = scenarioSelect.value;
    const isInPlace = scenario === "inPlace";

    robotSelect.disabled = locked || !hasRobots;
    startFields.concat(endFields).forEach((input) => {
      input.disabled = locked || (isInPlace && endFields.includes(input));
    });
    document.getElementById("simulation-pick-start").disabled = locked || !hasRobots;
    document.getElementById("simulation-pick-end").disabled = locked || !hasRobots || isInPlace;
    scenarioSelect.disabled = locked || !hasRobots;
    document.getElementById("simulation-angle").disabled =
      locked || scenario === "straight" || !hasRobots;
    document.getElementById("simulation-radius").disabled =
      locked || scenario === "straight" || isInPlace || !hasRobots;
    document.getElementById("simulation-start").disabled =
      locked || !hasRobots;
    document.getElementById("simulation-pause").disabled = simulationState !== "running";
    document.getElementById("simulation-resume").disabled = simulationState !== "paused";
    document.getElementById("simulation-end").disabled =
      simulationState !== "running" && simulationState !== "paused";
    document.getElementById("simulation-reset").disabled = false;
    fleetStartButton.disabled = locked || !hasRobots || !mapApi.isAnalysisAreaApplied();
  }

  // 실행 도중 복사된 로봇에만 상태와 보간 위치를 갱신합니다.
  function setRuntimeRobot(robotId, status, position, speedMps, headingDeg) {
    const robot = runtime.robotStateById.get(robotId);
    if (!robot) {
      return;
    }
    robot.status = status;
    robot.latitude = position.latitude;
    robot.longitude = position.longitude;
    robot.speedMps = speedMps;
    robot.headingDeg = headingDeg;
    robotApi.updateRuntimeState(robotId, {
      status: status,
      latitude: position.latitude,
      longitude: position.longitude,
      speedMps: speedMps,
      headingDeg: headingDeg,
    });
  }

  function getCurrentProgress() {
    if (!runtime) {
      return 0;
    }
    if (runtime.virtualDurationSeconds === 0) {
      return simulationState === "completed" ? 1 : 0;
    }
    return Math.min(1, runtime.virtualElapsedSeconds / runtime.virtualDurationSeconds);
  }

  // 지정된 가상시간의 위치·속도·상태를 계산해 화면과 로봇 객체에 반영합니다.
  function updateRuntimeSample(realDeltaSeconds) {
    if (!runtime) {
      return;
    }
    if (runtime.mode === "fleet") {
      runtime.robotTrials.forEach(function (plan) {
        const robot = runtime.robotStateById.get(plan.robotId);
        if (!robot || robot.status === "ARRIVED" || robot.status === "FINISHED") {
          return;
        }
        plan.realExecutionSeconds += realDeltaSeconds || 0;
        plan.virtualElapsedSeconds = Math.min(
          runtime.virtualElapsedSeconds,
          plan.expectedMotionSeconds,
        );
        const sample = kinematics.sampleTrial(plan.trial, plan.virtualElapsedSeconds);
        const progress = plan.expectedMotionSeconds === 0
          ? 1
          : Math.min(1, plan.virtualElapsedSeconds / plan.expectedMotionSeconds);
        const position = {
          latitude: plan.startPosition.latitude +
            (plan.targetPosition.latitude - plan.startPosition.latitude) * progress,
          longitude: plan.startPosition.longitude +
            (plan.targetPosition.longitude - plan.startPosition.longitude) * progress,
        };
        const status = progress >= 1
          ? "ARRIVED"
          : (plan.scenario === "inPlace" || sample.angularRateDegPerSec > 0
            ? "TURNING"
            : "MOVING");
        plan.speedMps = status === "ARRIVED" ? 0 : sample.speedMps;
        setRuntimeRobot(
          plan.robotId,
          status,
          position,
          plan.speedMps,
          sample.turnAngleDegrees,
        );
        plan.status = status;
        plan.turnAngleDegrees = sample.turnAngleDegrees;
      });
      recordTimelineSample(false);
      return;
    }

    const sample = kinematics.sampleTrial(runtime.trial, runtime.virtualElapsedSeconds);
    const progress = runtime.trial.distanceMeters === 0
      ? (runtime.trial.expectedTimeSeconds === 0 ? 1 : 0)
      : Math.min(1, sample.distanceMeters / runtime.trial.distanceMeters);
    const start = runtime.startPosition;
    const target = runtime.targetPosition;
    const currentPosition = {
      latitude: start.latitude + (target.latitude - start.latitude) * progress,
      longitude: start.longitude + (target.longitude - start.longitude) * progress,
    };
    const turning = runtime.scenario === "inPlace" ||
      sample.angularRateDegPerSec > 0;
    const status = turning ? "TURNING" : "MOVING";
    const heading = runtime.initialHeadingDeg + sample.turnAngleDegrees;
    setRuntimeRobot(runtime.selectedRobotId, status, currentPosition, sample.speedMps, heading);
    runtime.currentSample = sample;
    recordTimelineSample(false);
  }

  // 그래프용 시계열은 실제 가상시간 구간별로 제한해 결과 데이터 크기를 관리합니다.
  function recordTimelineSample(force) {
    if (!runtime) {
      return;
    }
    const timeline = runtime.virtualTimeline;
    const last = timeline[timeline.length - 1];
    const intervalSeconds = Math.max(0.1, runtime.virtualDurationSeconds / 300);
    const sameTime = last && last.virtualElapsedSeconds === runtime.virtualElapsedSeconds;
    if (!sameTime && !force && last &&
      runtime.virtualElapsedSeconds - last.virtualElapsedSeconds < intervalSeconds) {
      return;
    }
    const averageSpeed = runtime.mode === "fleet"
      ? runtime.robotTrials.reduce((sum, plan) => sum + plan.speedMps, 0) /
        Math.max(1, runtime.robotTrials.length)
      : runtime.robotStateById.get(runtime.selectedRobotId).speedMps;
    if (sameTime) {
      last.completedRobotCount = runtime.robotStates.filter((robot) =>
        robot.status === "ARRIVED" || robot.status === "FINISHED",
      ).length;
      last.speedMps = averageSpeed;
      return;
    }
    timeline.push({
      virtualElapsedSeconds: runtime.virtualElapsedSeconds,
      completedRobotCount: runtime.robotStates.filter((robot) =>
        robot.status === "ARRIVED" || robot.status === "FINISHED",
      ).length,
      speedMps: averageSpeed,
    });
  }

  const robotStatusList = document.getElementById("simulation-robot-status-list");
  const robotStatusRows = [];
  let robotStatusNote = robotStatusList.firstElementChild;

  function renderRobotStatusList(robots) {
    const count = Math.min(robots.length, 200);
    for (let index = robotStatusRows.length - 1; index >= count; index -= 1) {
      robotStatusRows.pop().item.remove();
    }
    for (let index = robotStatusRows.length; index < count; index += 1) {
      const item = document.createElement("li");
      const identity = document.createElement("span");
      const status = document.createElement("strong");
      item.append(identity, status);
      robotStatusList.insertBefore(item, robotStatusNote);
      robotStatusRows.push({ item, identity, status });
    }
    for (let index = 0; index < count; index += 1) {
      const robot = robots[index];
      const row = robotStatusRows[index];
      const plan = runtime?.robotTrialsById?.get(robot.id);
      const identity = plan
        ? `${robot.id} · Type ${robot.type} · ${plan.scenarioLabel}`
        : `${robot.id} · Type ${robot.type}`;
      if (row.identity.textContent !== identity) {
        row.item.dataset.robotId = robot.id;
        row.identity.textContent = identity;
      }
      const status = runtime?.mode === "single" && robot.id !== runtime.selectedRobotId
        ? "NOT_PARTICIPATING" : robot.status;
      if (row.currentStatus !== status) {
        row.currentStatus = status;
        row.status.className = `robot-status robot-status-${status.toLowerCase()}`;
        row.status.textContent = status === "NOT_PARTICIPATING"
          ? "시험 미참여" : (robotStatusLabels[status] || status);
      }
    }
    if (count === 0 || robots.length > count) {
      if (!robotStatusNote) {
        robotStatusNote = document.createElement("li");
        robotStatusList.appendChild(robotStatusNote);
      }
      robotStatusNote.className = count === 0 ? "" : "simulation-robot-list-note";
      const message = count === 0
        ? "Input 탭에서 Station과 로봇을 추가하세요."
        : `상태 합계는 전체 ${robots.length.toLocaleString()}대를 기준으로 계산됩니다. 목록은 처음 ${count}대만 표시합니다.`;
      if (robotStatusNote.textContent !== message) {
        robotStatusNote.textContent = message;
      }
    } else if (robotStatusNote) {
      robotStatusNote.remove();
      robotStatusNote = null;
    }
  }

  function getFleetViewState() {
    return {
      virtualElapsedSeconds: runtime.virtualElapsedSeconds,
      realExecutionSeconds: runtime.realExecutionSeconds,
      robots: runtime.robotTrials,
    };
  }

  function setMapViewVisible(visible) {
    mapViewVisible = visible;
    if (!visible) {
      mapApi.setOverlayVisibility("fleetRuntimePositions", false);
    }
  }

  function renderFleetMap(force) {
    if (runtime?.mode !== "fleet") {
      if (displayedFleet) {
        fleetMapGroups.replace([]);
        displayedFleet = null;
        mapApi.setOverlayVisibility("fleetRuntimePositions", false);
      }
      return;
    }
    if (!mapViewVisible) {
      return;
    }
    const now = performance.now();
    const firstDisplay = displayedFleet !== runtime;
    if (!force && !firstDisplay && now - lastMapUpdate < 100) {
      return;
    }
    const positions = runtime.robotStates.filter(
      (robot) => !mapApi.validateCoordinates(robot.latitude, robot.longitude),
    );
    fleetMapGroups.replace(positions);
    mapApi.setOverlayVisibility("fleetRuntimePositions", true);
    if (firstDisplay && positions.length) {
      const bounds = L.latLngBounds(positions.map((robot) => [robot.latitude, robot.longitude]));
      for (const plan of runtime.robotTrials) {
        const { latitude, longitude } = plan.targetPosition;
        if (!mapApi.validateCoordinates(latitude, longitude)) {
          bounds.extend([latitude, longitude]);
        }
      }
      mapApi.map.invalidateSize({ animate: false, debounceMoveend: true });
      mapApi.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 17, animate: false });
    }
    displayedFleet = runtime;
    lastMapUpdate = now;
  }

  // 현재 입력 스냅샷 기준으로 실시간 통계와 로봇 상태 목록을 갱신합니다.
  function renderRuntime(updateControls = true) {
    const robotStates = runtime
      ? runtime.robotStates
      : robotApi.getAllRobots().map(function (robot) {
        return Object.assign({}, robot, { status: robot.currentStatus });
      });
    const counts = { IDLE: 0, MOVING: 0, TURNING: 0, ARRIVED: 0, FINISHED: 0 };
    robotStates.forEach(robot => { counts[robot.status] += 1; });
    if (updateControls) {
      const { totalRobots, robotCounts: types } = stationApi.getSummary();
      registeredCountLabel.textContent = totalRobots.toLocaleString();
      typeCountLabel.textContent = `A ${types.A} · B ${types.B} · C ${types.C}`;
      modeLabel.textContent = runtime
        ? (runtime.mode === "fleet" ? "Fleet 시험" : "단일 로봇 시험")
        : "시험 대기";
    }
    const speedText = `${speedSelect.value}×`;
    if (speedLabel.textContent !== speedText) {
      speedLabel.textContent = speedText;
    }
    const idle = counts.IDLE;
    const active = counts.MOVING + counts.TURNING;
    const completed = counts.ARRIVED + counts.FINISHED;
    const participating = runtime
      ? (runtime.mode === "fleet" ? runtime.robotStates.length : 1)
      : 0;
    const progress = getCurrentProgress();

    document.getElementById("simulation-participating-robots").textContent =
      participating.toLocaleString();
    document.getElementById("simulation-idle-robots").textContent = idle.toLocaleString();
    document.getElementById("simulation-active-robots").textContent = active.toLocaleString();
    document.getElementById("simulation-completed-robots").textContent = completed.toLocaleString();
    const completion = participating ? `${((completed / participating) * 100).toFixed(0)}%` : "—";
    const completionLabel = document.getElementById("simulation-completion-rate");
    const completionText = `대 · 완료율 ${completion}`;
    if (completionLabel.textContent !== completionText) {
      completionLabel.textContent = completionText;
    }
    const progressElement = document.getElementById("simulation-progress");
    progressElement.value = progress * 100;
    progressElement.textContent = `${(progress * 100).toFixed(1)}%`;
    document.getElementById("simulation-progress-text").textContent =
      `${(progress * 100).toFixed(1)}%`;
    document.getElementById("simulation-elapsed").textContent =
      `${runtime ? runtime.virtualElapsedSeconds.toFixed(2) : "0.00"} s`;
    document.getElementById("simulation-real-elapsed").textContent =
      `실제 실행 ${runtime ? runtime.realExecutionSeconds.toFixed(2) : "0.00"} s`;

    renderRobotStatusList(robotStates);
    renderFleetMap(updateControls);

    if (runtime && runtime.mode === "fleet") {
      document.getElementById("simulation-selected-robot").textContent =
        `전체 로봇 · ${runtime.robotTrials.length.toLocaleString()}대 동시 시험`;
      window.RescueSimSimulationView.drawFleet(getFleetViewState());
    } else if (runtime && runtime.robotStates.length > 0) {
      const selectedRobot = runtime.robotStateById.get(runtime.selectedRobotId);
      document.getElementById("simulation-selected-robot").textContent =
        `${selectedRobot.id} · Type ${selectedRobot.type} · ${robotStatusLabels[selectedRobot.status]}`;
      window.RescueSimSimulationView.draw({
        robot: selectedRobot,
        trial: runtime.trial,
        virtualElapsedSeconds: runtime.virtualElapsedSeconds,
        realExecutionSeconds: runtime.realExecutionSeconds,
        status: selectedRobot.status,
      }, null);
    } else {
      refreshPreview();
    }
    if (updateControls) {
      updateControlAvailability();
    }
  }

  // 한 시뮬레이션 시작 시 입력값과 전체 로봇 상태를 독립 복사본으로 고정합니다.
  function createInputSnapshot() {
    const analysis = cloneValue(analysisApi.getSnapshot());
    const robots = robotApi.getAllRobots().map(function (robot) {
      return {
        id: robot.id,
        type: robot.type,
        stationId: robot.stationId,
        stationName: robot.stationName || robot.stationId,
        latitude: robot.latitude,
        longitude: robot.longitude,
        capacity: robot.capacity,
        onboardPassengers: robot.onboardPassengers,
        maxSpeedMps: robot.maxSpeedMps,
        accelerationMps2: robot.accelerationMps2,
        decelerationMps2: robot.decelerationMps2,
        turnRateDegPerSec: robot.turnRateDegPerSec,
        minimumTurnRadiusMeters: robot.minimumTurnRadiusMeters,
        canRotateInPlace: robot.canRotateInPlace,
        headingDeg: robot.headingDeg,
        currentStatus: robot.currentStatus,
      };
    });
    return freezeValue({
      capturedAt: new Date().toISOString(),
      analysisCenter: (function () {
        const center = mapApi.getAnalysisCenter();
        return { latitude: center.lat, longitude: center.lng };
      })(),
      analysisRadiusMeters: mapApi.analysisRadiusMeters,
      analysisAreaApplied: mapApi.isAnalysisAreaApplied(),
      analysis: analysis,
      probabilities: cloneValue(analysisApi.getProbabilities()),
      stations: cloneValue(stationApi.getAll()),
      robots: robots,
    });
  }

  // 실행 속도와 시험 조건을 고정하고 복수 실행이 겹치지 않게 시작합니다.
  function startSimulation() {
    if (simulationState === "running" || simulationState === "paused") {
      return;
    }
    if (robotApi.getAllRobots().length === 0) {
      setStatus("실험할 로봇이 없습니다. Input 탭에서 Station에 로봇을 추가하세요.", "error");
      refreshRobotOptions();
      return;
    }

    const configuration = readConfiguration();
    if (configuration.error) {
      setStatus(configuration.error, "error");
      return;
    }

    const inputSnapshot = createInputSnapshot();
    const robotSnapshot = inputSnapshot.robots.find((robot) =>
      robot.id === configuration.robot.id,
    );
    if (!robotSnapshot) {
      setStatus("선택한 로봇이 입력 데이터에서 변경되었습니다. 선택을 다시 확인해 주세요.", "error");
      refreshRobotOptions();
      return;
    }

    const selectedId = robotSnapshot.id;
    const initialRobotPositions = inputSnapshot.robots.map(function (robot) {
      return {
        id: robot.id,
        type: robot.type,
        stationId: robot.stationId,
        stationName: robot.stationName || robot.stationId,
        capacity: robot.capacity,
        latitude: robot.id === selectedId
          ? configuration.startPosition.latitude
          : robot.latitude,
        longitude: robot.id === selectedId
          ? configuration.startPosition.longitude
          : robot.longitude,
        status: "IDLE",
      };
    });
    const initialState = initialRobotPositions.find((robot) => robot.id === selectedId);
    const startDate = new Date();
    const trialSnapshot = freezeValue(cloneValue(configuration.trial));
    runtime = {
      mode: "single",
      experimentId: `RS-${startDate.getTime()}-${experimentSequence}`,
      startedAt: startDate.toISOString(),
      startedWallTime: startDate.getTime(),
      inputSnapshot: inputSnapshot,
      initialRobotPositions: initialRobotPositions,
      robotStates: initialRobotPositions.map(function (position) {
        return Object.assign({}, position, {
          speedMps: 0,
          headingDeg: position.id === selectedId
            ? robotSnapshot.headingDeg
            : 0,
        });
      }),
      selectedRobotId: selectedId,
      robot: Object.assign({}, robotSnapshot, {
        latitude: configuration.startPosition.latitude,
        longitude: configuration.startPosition.longitude,
      }),
      startPosition: cloneValue(configuration.startPosition),
      targetPosition: cloneValue(configuration.targetPosition),
      initialHeadingDeg: robotSnapshot.headingDeg,
      scenario: configuration.scenario,
      trial: trialSnapshot,
      virtualDurationSeconds: trialSnapshot.expectedTimeSeconds,
      robotTrials: [],
      mapDistanceMeters: configuration.mapDistanceMeters,
      playbackSpeed: Number(speedSelect.value),
      speedChanges: [{
        virtualElapsedSeconds: 0,
        realExecutionSeconds: 0,
        playbackSpeed: Number(speedSelect.value),
      }],
      virtualTimeline: [{
        virtualElapsedSeconds: 0,
        completedRobotCount: 0,
        speedMps: 0,
      }],
      virtualElapsedSeconds: 0,
      realExecutionSeconds: 0,
      wallElapsedSeconds: 0,
      currentSample: kinematics.sampleTrial(trialSnapshot, 0),
    };
    runtime.robotStateById = new Map(
      runtime.robotStates.map((robot) => [robot.id, robot]),
    );
    runtime.initialPositionsById = new Map(
      runtime.initialRobotPositions.map((position) => [position.id, position]),
    );
    experimentSequence += 1;
    robotApi.resetRuntimeStates();
    simulationState = "running";
    lastFrameTimestamp = null;
    setConfigurationLocked(true);
    setStatus(
      `${runtime.robot.id}의 독립 가상 실험을 시작했습니다. 입력 조건 스냅샷은 이 실행이 끝날 때까지 유지됩니다.`,
      "success",
    );
    if (runtime.trial.expectedTimeSeconds === 0) {
      finishSimulation("ARRIVED");
      return;
    }
    scheduleFrame();
    renderRuntime();
  }

  function makeFleetTargetPosition(center, index, total) {
    const angle = (2 * Math.PI * index) / Math.max(1, total);
    const radiusMeters = 12;
    const latitude = Math.max(
      33.000001,
      Math.min(38.999999, center.lat + (radiusMeters * Math.cos(angle)) / 111320),
    );
    const longitudeScale = 111320 * Math.cos(center.lat * Math.PI / 180);
    const longitude = Math.max(
      124.000001,
      Math.min(
        131.999999,
        center.lng + (radiusMeters * Math.sin(angle)) / Math.max(1, longitudeScale),
      ),
    );
    return { latitude: latitude, longitude: longitude };
  }

  function createFleetRoutePlans(inputSnapshot, fleetMode) {
    const center = mapApi.getAnalysisCenter();
    const scenarios = ["straight", "curve", "turn90", "uturn"];
    const labels = {
      straight: "직선 가상 경로",
      curve: "곡선 가상 경로",
      turn90: "90도 전환 경로",
      uturn: "U턴 가상 경로",
    };
    const mixed = fleetMode === "mixed";
    const commonTurnRadiusMeters = !mixed && fleetMode !== "straight"
      ? inputSnapshot.robots.reduce((radius, robot) =>
        Math.max(radius, robot.minimumTurnRadiusMeters), 2)
      : null;
    const plans = [];
    for (let index = 0; index < inputSnapshot.robots.length; index += 1) {
      const robot = inputSnapshot.robots[index];
      const scenario = mixed ? scenarios[index % scenarios.length] : fleetMode;
      const specification = {
        maxSpeedMps: robot.maxSpeedMps,
        accelerationMps2: robot.accelerationMps2,
        decelerationMps2: robot.decelerationMps2,
        turnRateDegPerSec: robot.turnRateDegPerSec,
        minimumTurnRadiusMeters: robot.minimumTurnRadiusMeters,
        canRotateInPlace: robot.canRotateInPlace,
      };
      const trial = kinematics.buildTrial(specification, scenario, {
        distanceMeters: mixed ? 12 + (index % 4) * 2 : 12,
        turnAngleDegrees: scenario === "uturn" ? 180 : 90,
        turnRadiusMeters: commonTurnRadiusMeters ?? Math.max(2, robot.minimumTurnRadiusMeters),
      });
      if (trial.error) {
        return { error: `${robot.id}: ${trial.error}` };
      }
      plans.push({
        robotId: robot.id,
        type: robot.type,
        stationId: robot.stationId,
        stationName: robot.stationName || robot.stationId,
        scenario: scenario,
        scenarioLabel: labels[scenario],
        trial: freezeValue(cloneValue(trial)),
        trialDistanceMeters: trial.distanceMeters,
        expectedMotionSeconds: trial.expectedTimeSeconds,
        virtualElapsedSeconds: 0,
        realExecutionSeconds: 0,
        speedMps: 0,
        turnAngleDegrees: 0,
        status: "IDLE",
        startPosition: {
          latitude: robot.latitude,
          longitude: robot.longitude,
        },
        targetPosition: makeFleetTargetPosition(center, index, inputSnapshot.robots.length),
      });
    }
    return { plans, commonTurnRadiusMeters };
  }

  function startFleetSimulation() {
    if (simulationState === "running" || simulationState === "paused") {
      return;
    }
    if (!mapApi.isAnalysisAreaApplied()) {
      setFleetLaunchStatus("Input 탭에서 분석 영역을 먼저 적용하세요.", "error");
      return;
    }
    const inputSnapshot = createInputSnapshot();
    if (inputSnapshot.robots.length === 0) {
      setFleetLaunchStatus("실험할 로봇이 없습니다. Station을 추가하고 로봇 대수를 설정하세요.", "error");
      return;
    }

    const fleetMode = fleetModeSelect.value;
    const routeResult = createFleetRoutePlans(inputSnapshot, fleetMode);
    if (routeResult.error) {
      setFleetLaunchStatus(`가상 경로를 구성하지 못했습니다: ${routeResult.error}`, "error");
      return;
    }
    const robotTrials = routeResult.plans;
    const firstPlan = robotTrials[0];
    const sourceRobotsById = new Map(inputSnapshot.robots.map((robot) => [robot.id, robot]));
    const firstRobot = sourceRobotsById.get(firstPlan.robotId);
    const initialRobotPositions = inputSnapshot.robots.map(function (robot) {
      return {
        id: robot.id,
        type: robot.type,
        stationId: robot.stationId,
        stationName: robot.stationName || robot.stationId,
        capacity: robot.capacity,
        latitude: robot.latitude,
        longitude: robot.longitude,
        status: "IDLE",
      };
    });
    const startDate = new Date();
    runtime = {
      mode: "fleet",
      fleetMode: fleetMode,
      commonTurnRadiusMeters: routeResult.commonTurnRadiusMeters,
      experimentId: `RS-${startDate.getTime()}-${experimentSequence}`,
      startedAt: startDate.toISOString(),
      startedWallTime: startDate.getTime(),
      inputSnapshot: inputSnapshot,
      initialRobotPositions: initialRobotPositions,
      robotStates: initialRobotPositions.map(function (position) {
        const source = sourceRobotsById.get(position.id);
        return Object.assign({}, position, {
          speedMps: 0,
          headingDeg: source ? source.headingDeg : 0,
        });
      }),
      robotTrials: robotTrials,
      selectedRobotId: firstRobot.id,
      robot: Object.assign({}, firstRobot, {
        latitude: firstPlan.startPosition.latitude,
        longitude: firstPlan.startPosition.longitude,
      }),
      startPosition: cloneValue(firstPlan.startPosition),
      targetPosition: cloneValue(firstPlan.targetPosition),
      initialHeadingDeg: firstRobot.headingDeg,
      scenario: firstPlan.scenario,
      trial: firstPlan.trial,
      virtualDurationSeconds: Math.max(...robotTrials.map((plan) => plan.expectedMotionSeconds)),
      mapDistanceMeters: mapApi.map.distance(
        [firstPlan.startPosition.latitude, firstPlan.startPosition.longitude],
        [firstPlan.targetPosition.latitude, firstPlan.targetPosition.longitude],
      ),
      playbackSpeed: Number(speedSelect.value),
      speedChanges: [{
        virtualElapsedSeconds: 0,
        realExecutionSeconds: 0,
        playbackSpeed: Number(speedSelect.value),
      }],
      virtualTimeline: [{
        virtualElapsedSeconds: 0,
        completedRobotCount: 0,
        speedMps: 0,
      }],
      virtualElapsedSeconds: 0,
      realExecutionSeconds: 0,
      wallElapsedSeconds: 0,
      currentSample: kinematics.sampleTrial(firstPlan.trial, 0),
    };
    runtime.robotStateById = new Map(
      runtime.robotStates.map((robot) => [robot.id, robot]),
    );
    runtime.robotTrialsById = new Map(
      robotTrials.map((plan) => [plan.robotId, plan]),
    );
    runtime.initialPositionsById = new Map(
      runtime.initialRobotPositions.map((position) => [position.id, position]),
    );
    experimentSequence += 1;
    robotApi.resetRuntimeStates();
    simulationState = "running";
    lastFrameTimestamp = null;
    setConfigurationLocked(true);
    setFleetLaunchStatus(
      `${robotTrials.length.toLocaleString()}대의 가상 로봇이 공통 가상 시계로 동시에 시작했습니다.`,
      "success",
    );
    setStatus(
      `복수 로봇 통합 실험을 시작했습니다. 각 Station 로봇은 저장된 입력 스냅샷의 독립 가상 경로를 주행합니다.`,
      "success",
    );
    window.RescueSimTabs.setView("simulation");
    scheduleFrame();
    renderRuntime();
  }

  function setConfigurationLocked(locked) {
    fleetModeSelect.disabled = locked;
    form.querySelectorAll("input, select, button").forEach(function (control) {
      if (control === robotSelect) {
        control.disabled = locked || sourceRobots.length === 0;
      } else {
        control.disabled = locked;
      }
    });
    updateControlAvailability();
  }

  // 애니메이션 프레임은 단일 requestAnimationFrame 루프만 유지합니다.
  function scheduleFrame() {
    if (simulationState === "running" && animationFrameId === null) {
      animationFrameId = window.requestAnimationFrame(updateFrame);
    }
  }

  // 실제 프레임 시간을 재생 배율로 변환해 가상시간과 운동학을 진행합니다.
  function updateFrame(timestamp) {
    animationFrameId = null;
    if (simulationState !== "running" || !runtime) {
      return;
    }
    let deltaSeconds = 0;
    if (lastFrameTimestamp !== null) {
      deltaSeconds = Math.max(0, (timestamp - lastFrameTimestamp) / 1000);
      runtime.realExecutionSeconds += deltaSeconds;
      runtime.virtualElapsedSeconds = Math.min(
        runtime.virtualDurationSeconds,
        runtime.virtualElapsedSeconds + deltaSeconds * runtime.playbackSpeed,
      );
    }
    lastFrameTimestamp = timestamp;
    runtime.wallElapsedSeconds = Math.max(
      0,
      (Date.now() - runtime.startedWallTime) / 1000,
    );

    updateRuntimeSample(deltaSeconds);
    renderRuntime(false);
    if (runtime.virtualElapsedSeconds >= runtime.virtualDurationSeconds) {
      finishSimulation("ARRIVED");
      return;
    }
    scheduleFrame();
  }

  // 실행을 일시정지하거나 다시 시작할 때 누적 가상·실제 시간을 보존합니다.
  function pauseSimulation() {
    if (simulationState !== "running" || !runtime) {
      return;
    }
    simulationState = "paused";
    if (animationFrameId !== null) {
      window.cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    lastFrameTimestamp = null;
    setStatus("일시정지했습니다. 재개를 누르면 저장된 가상시간부터 계속됩니다.", "");
    renderRuntime();
  }

  function resumeSimulation() {
    if (simulationState !== "paused" || !runtime) {
      return;
    }
    simulationState = "running";
    lastFrameTimestamp = null;
    setStatus("가상 실험을 재개했습니다.", "success");
    renderRuntime();
    scheduleFrame();
  }

  // 종료 또는 도착 시 결과 스냅샷을 저장하고 실행 프레임을 정리합니다.
  function finishSimulation(finalStatus) {
    if (!runtime || simulationState === "completed") {
      return;
    }
    if (animationFrameId !== null) {
      window.cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    if (finalStatus === "ARRIVED") {
      runtime.virtualElapsedSeconds = runtime.virtualDurationSeconds;
      updateRuntimeSample(0);
    }

    const selected = runtime.robotStateById.get(runtime.selectedRobotId);
    if (runtime.mode === "fleet") {
      runtime.robotStates.forEach(function (robot) {
        if (robot.status !== "ARRIVED" && robot.status !== "FINISHED") {
          robot.status = finalStatus;
        }
        robot.speedMps = 0;
        runtime.robotTrialsById.get(robot.id).status = robot.status;
        robotApi.updateRuntimeState(robot.id, {
          status: robot.status,
          latitude: robot.latitude,
          longitude: robot.longitude,
          speedMps: 0,
          headingDeg: robot.headingDeg,
        });
      });
    } else {
      selected.status = finalStatus;
      robotApi.updateRuntimeState(selected.id, {
        status: finalStatus,
        latitude: selected.latitude,
        longitude: selected.longitude,
        speedMps: 0,
        headingDeg: selected.headingDeg,
      });
      selected.speedMps = 0;
    }
    recordTimelineSample(true);
    runtime.endedAt = new Date().toISOString();
    runtime.wallElapsedSeconds = Math.max(
      0,
      (Date.now() - runtime.startedWallTime) / 1000,
    );
    simulationState = "completed";
    lastFrameTimestamp = null;
    setConfigurationLocked(false);
    setStatus(
      runtime.mode === "fleet"
        ? (finalStatus === "ARRIVED"
          ? `전체 로봇 ${runtime.robotTrials.length.toLocaleString()}대의 가상 경로 시험이 완료되어 결과를 저장했습니다.`
          : `복수 로봇 실험을 종료했습니다. 각 로봇의 종료 시점 결과를 저장했습니다.`)
        : (finalStatus === "ARRIVED"
          ? `${selected.id}가 지정한 가상 종료 위치에 도착했습니다. 결과를 저장했습니다.`
          : `${selected.id} 실험을 종료했습니다. 종료 시점의 위치와 상태를 결과로 저장했습니다.`),
      "success",
    );
    const result = createResultRecord(finalStatus);
    window.RescueSimResults.save(result);
    renderRuntime();
  }

  // 실험 시작 입력, 모든 로봇 좌표와 계산 결과를 결과 객체로 저장합니다.
  function createResultRecord(finalStatus) {
    const snapshot = runtime.inputSnapshot;
    const analysis = snapshot.analysis;
    const finalRobotPositions = runtime.robotStates.map(function (robot) {
      return {
        id: robot.id,
        type: robot.type,
        stationId: robot.stationId,
        stationName: robot.stationName || robot.stationId,
        capacity: robot.capacity,
        latitude: robot.latitude,
        longitude: robot.longitude,
        status: robot.status,
      };
    });
    const selected = runtime.robotStateById.get(runtime.selectedRobotId);

    const result = {
      experimentId: runtime.experimentId,
      mode: runtime.mode,
      startedAt: runtime.startedAt,
      endedAt: runtime.endedAt,
      virtualElapsedSeconds: runtime.virtualElapsedSeconds,
      realExecutionSeconds: runtime.realExecutionSeconds,
      wallElapsedSeconds: runtime.wallElapsedSeconds,
      speedChanges: cloneValue(runtime.speedChanges),
      virtualTimeline: cloneValue(runtime.virtualTimeline),
      motionTestSnapshot: cloneValue(window.RescueSimMotionTest.getHistory()),
      inputSnapshot: snapshot,
      totalRobotCount: snapshot.robots.length,
      completedRobotCount: runtime.robotStates.filter((robot) =>
        robot.status === "ARRIVED" || robot.status === "FINISHED",
      ).length,
      totalCasualties: analysis.totalCasualties,
      capacity: analysis.capacity,
      capacityRatio: analysis.capacityRatio,
      capacityDeficit: analysis.capacityDeficit,
      initialRobotPositions: cloneValue(runtime.initialRobotPositions),
      finalRobotPositions: finalRobotPositions,
      selectedRobotId: runtime.selectedRobotId,
      selectedRobotType: runtime.robot.type,
      selectedRobotStationId: runtime.robot.stationId,
      initialPosition: cloneValue(runtime.startPosition),
      targetPosition: cloneValue(runtime.targetPosition),
      finalPosition: {
        latitude: selected.latitude,
        longitude: selected.longitude,
      },
      finalStatus: finalStatus,
      arrived: finalStatus === "ARRIVED",
      scenario: runtime.scenario,
      scenarioLabel: scenarioLabels[runtime.scenario],
      trialDistanceMeters: runtime.trial.distanceMeters,
      mapEndpointDistanceMeters: runtime.mapDistanceMeters,
      expectedMotionSeconds: runtime.trial.expectedTimeSeconds,
      turnAngleDegrees: runtime.trial.turnAngleDegrees,
      turnRadiusMeters: runtime.trial.turnRadiusMeters,
      trial: cloneValue(runtime.trial),
      selectedRobot: cloneValue(runtime.robot),
    };
    if (runtime.mode === "fleet") {
      result.fleetMode = runtime.fleetMode;
      if (runtime.commonTurnRadiusMeters !== null) {
        result.fleetTurnRadiusMeters = runtime.commonTurnRadiusMeters;
      }
      result.robotTrialResults = runtime.robotTrials.map(function (plan) {
        const robot = runtime.robotStateById.get(plan.robotId);
        return {
          robotId: plan.robotId,
          type: plan.type,
          stationId: plan.stationId,
          scenario: plan.scenario,
          scenarioLabel: plan.scenarioLabel,
          trialDistanceMeters: plan.trialDistanceMeters,
          virtualStartSeconds: 0,
          expectedMotionSeconds: plan.expectedMotionSeconds,
          virtualElapsedSeconds: plan.virtualElapsedSeconds,
          realExecutionSeconds: plan.realExecutionSeconds,
          finalStatus: robot.status,
        };
      });
    }
    return result;
  }

  // 사용자가 명시적으로 종료한 경우에도 현재 상태를 저장합니다.
  function endSimulation() {
    if (simulationState !== "running" && simulationState !== "paused") {
      return;
    }
    if (simulationState === "running" && lastFrameTimestamp !== null) {
      const now = performance.now();
      const deltaSeconds = Math.max(0, (now - lastFrameTimestamp) / 1000);
      runtime.realExecutionSeconds += deltaSeconds;
      runtime.virtualElapsedSeconds = Math.min(
        runtime.virtualDurationSeconds,
        runtime.virtualElapsedSeconds + deltaSeconds * runtime.playbackSpeed,
      );
      runtime.wallElapsedSeconds = Math.max(
        0,
        (Date.now() - runtime.startedWallTime) / 1000,
      );
      lastFrameTimestamp = now;
      updateRuntimeSample(deltaSeconds);
    }
    finishSimulation("FINISHED");
  }

  // 현재 실행만 중지하고 로봇을 대기 상태로 돌립니다. 과거 결과는 보존합니다.
  function resetSimulation() {
    if (animationFrameId !== null) {
      window.cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    if (runtime) {
      runtime.robotStates.forEach(function (robot) {
        const original = runtime.initialPositionsById.get(robot.id);
        if (original) {
          robot.latitude = original.latitude;
          robot.longitude = original.longitude;
          robot.status = "IDLE";
          robot.speedMps = 0;
          robot.headingDeg = original.id === runtime.selectedRobotId
            ? runtime.initialHeadingDeg
            : robot.headingDeg;
          robotApi.updateRuntimeState(robot.id, {
            status: "IDLE",
            latitude: original.latitude,
            longitude: original.longitude,
            speedMps: 0,
            headingDeg: robot.headingDeg,
          });
        }
      });
    }
    runtime = null;
    simulationState = "idle";
    lastFrameTimestamp = null;
    setConfigurationLocked(false);
    setStatus("현재 실행을 초기화했습니다. 저장된 Results 이력은 유지됩니다.", "");
    refreshRobotOptions();
    renderRuntime();
  }

  function setScenarioInputs() {
    const defaultAngles = {
      straight: 0,
      curve: 90,
      turn90: 90,
      uturn: 180,
      inPlace: 90,
    };
    const scenario = scenarioSelect.value;
    document.getElementById("simulation-angle").value = String(defaultAngles[scenario]);
    if (scenario === "inPlace") {
      copyStartToEnd();
    }
    updateControlAvailability();
    refreshPreview();
  }

  // 지도에서 선택한 시작·종료 좌표를 해당 입력칸에 반영합니다.
  function pickPosition(kind) {
    const button = document.getElementById(
      kind === "start" ? "simulation-pick-start" : "simulation-pick-end",
    );
    activePicker = kind;
    button.dataset.picking = "true";
    button.textContent = "지도에서 위치를 선택하세요…";
    mapApi.startLocationPick(
      kind === "start" ? "가상 로봇 시작" : "가상 실험 종료",
      function (latitude, longitude) {
        const fields = kind === "start" ? startFields : endFields;
        fields[0].value = latitude.toFixed(6);
        fields[1].value = longitude.toFixed(6);
        if (kind === "start" && scenarioSelect.value === "inPlace") {
          copyStartToEnd();
        }
        activePicker = null;
        button.removeAttribute("data-picking");
        button.textContent = kind === "start"
          ? "지도에서 시작 위치 선택"
          : "지도에서 종료 위치 선택";
        setStatus("선택한 좌표를 입력했습니다. 실행 조건을 확인하세요.", "");
        refreshPreview();
      },
    );
  }

  // 재생 배율은 가상 시계만 조절하고 운동학 예상값은 바꾸지 않습니다.
  function changePlaybackSpeed() {
    const nextSpeed = Number(speedSelect.value);
    if (!Number.isFinite(nextSpeed) || nextSpeed <= 0) {
      setStatus("재생 속도를 확인할 수 없습니다. 목록의 배율을 선택해 주세요.", "error");
      return;
    }
    speedLabel.textContent = `${nextSpeed}×`;
    if (runtime && (simulationState === "running" || simulationState === "paused")) {
      runtime.playbackSpeed = nextSpeed;
      runtime.speedChanges.push({
        virtualElapsedSeconds: runtime.virtualElapsedSeconds,
        realExecutionSeconds: runtime.realExecutionSeconds,
        playbackSpeed: nextSpeed,
      });
    }
  }

  // Input 탭에서 로봇 구성이 바뀌면 다음 실행의 선택지를 갱신합니다.
  window.addEventListener("rescue-sim-data-changed", function () {
    refreshRobotOptions();
    renderRuntime();
  });
  window.addEventListener("rescue-sim-analysis-updated", renderRuntime);
  window.addEventListener("rescue-sim-pick-cancelled", function () {
    if (!activePicker) {
      return;
    }
    const button = document.getElementById(
      activePicker === "start" ? "simulation-pick-start" : "simulation-pick-end",
    );
    button.removeAttribute("data-picking");
    button.textContent = activePicker === "start"
      ? "지도에서 시작 위치 선택"
      : "지도에서 종료 위치 선택";
    activePicker = null;
  });

  robotSelect.addEventListener("change", function () {
    populateRobotCoordinates(robotSelect.value);
    updateControlAvailability();
  });
  scenarioSelect.addEventListener("change", setScenarioInputs);
  form.addEventListener("input", function (event) {
    if (event.target === startFields[0] || event.target === startFields[1]) {
      if (scenarioSelect.value === "inPlace") {
        copyStartToEnd();
      }
    }
    refreshPreview();
  });
  document.getElementById("simulation-pick-start").addEventListener("click", function () {
    pickPosition("start");
  });
  document.getElementById("simulation-pick-end").addEventListener("click", function () {
    pickPosition("end");
  });
  document.getElementById("simulation-start").addEventListener("click", startSimulation);
  fleetStartButton.addEventListener("click", startFleetSimulation);
  document.getElementById("simulation-pause").addEventListener("click", pauseSimulation);
  document.getElementById("simulation-resume").addEventListener("click", resumeSimulation);
  document.getElementById("simulation-end").addEventListener("click", endSimulation);
  document.getElementById("simulation-reset").addEventListener("click", resetSimulation);
  speedSelect.addEventListener("change", changePlaybackSpeed);
  fleetModeSelect.addEventListener("change", renderFleetModeNote);
  renderFleetModeNote();

  // Simulation 탭 전환 후 Canvas 크기와 시험 미리보기를 다시 계산합니다.
  window.addEventListener("rescue-sim-tab-changed", function (event) {
    if (event.detail && event.detail.view === "simulation") {
      if (runtime && runtime.mode === "fleet") {
        window.RescueSimSimulationView.drawFleet(getFleetViewState());
      } else {
        window.RescueSimSimulationView.draw(
          runtime ? {
          robot: runtime.robotStates.find((robot) => robot.id === runtime.selectedRobotId),
          trial: runtime.trial,
          virtualElapsedSeconds: runtime.virtualElapsedSeconds,
          realExecutionSeconds: runtime.realExecutionSeconds,
          status: runtime.robotStates.find((robot) => robot.id === runtime.selectedRobotId).status,
          } : null,
          null,
        );
        if (!runtime) {
          refreshPreview();
        }
      }
    }
  });

  window.RescueSimSimulation = {
    start: startSimulation,
    describeFleetMode,
    getFleetMode: () => fleetModeSelect.value,
    setFleetMode: function (mode) {
      fleetModeSelect.value = mode;
      renderFleetModeNote();
    },
    startFleetExperiment: startFleetSimulation,
    pause: pauseSimulation,
    resume: resumeSimulation,
    end: endSimulation,
    reset: resetSimulation,
    refresh: renderRuntime,
    setMapViewVisible,
    setMapRobotTypeVisibility: fleetMapGroups.setTypeVisibility,
    setMapRobotIdVisibility: fleetMapGroups.setIdVisibility,
    getState: function () {
      return simulationState;
    },
    getActiveSnapshot: function () {
      return runtime ? runtime.inputSnapshot : null;
    },
    getExpectedTimeSeconds: function () {
      return runtime ? runtime.virtualDurationSeconds : null;
    },
    getConfiguration: function () {
      return {
        robotId: robotSelect.value,
        startLatitude: startFields[0].value,
        startLongitude: startFields[1].value,
        endLatitude: endFields[0].value,
        endLongitude: endFields[1].value,
        scenario: scenarioSelect.value,
        turnAngleDegrees: document.getElementById("simulation-angle").value,
        turnRadiusMeters: document.getElementById("simulation-radius").value,
        playbackSpeed: speedSelect.value,
      };
    },
    setConfiguration: function (configuration) {
      if (simulationState === "running" || simulationState === "paused") {
        return false;
      }
      const validScenarios = ["straight", "curve", "turn90", "uturn", "inPlace"];
      const validSpeeds = ["0.5", "1", "2", "5", "10"];
      if (!configuration || !validScenarios.includes(configuration.scenario) ||
        !validSpeeds.includes(String(configuration.playbackSpeed))) {
        return false;
      }
      if (configuration.robotId &&
        !sourceRobots.some((robot) => robot.id === configuration.robotId)) {
        return false;
      }
      robotSelect.value = configuration.robotId || robotSelect.value;
      scenarioSelect.value = configuration.scenario;
      setScenarioInputs();
      startFields[0].value = String(configuration.startLatitude);
      startFields[1].value = String(configuration.startLongitude);
      endFields[0].value = String(configuration.endLatitude);
      endFields[1].value = String(configuration.endLongitude);
      document.getElementById("simulation-angle").value =
        String(configuration.turnAngleDegrees);
      document.getElementById("simulation-radius").value =
        String(configuration.turnRadiusMeters);
      speedSelect.value = String(configuration.playbackSpeed);
      updateControlAvailability();
      refreshPreview();
      return true;
    },
  };

  refreshRobotOptions();
  renderRuntime();
})();
