"use strict";

(function () {
  const STORAGE_KEY = "rescuesim.workspace.v1";
  const fileInput = document.getElementById("scenario-file");
  const status = document.getElementById("scenario-file-status");
  const mapApi = window.RescueSimMap;
  const situationApi = window.RescueSimSituations;
  const stationApi = window.RescueSimStations;
  const robotApi = window.RescueSimRobots;
  const analysisApi = window.RescueSimAnalysis;
  const simulationApi = window.RescueSimSimulation;
  const resultsApi = window.RescueSimResults;
  const motionApi = window.RescueSimMotionTest;
  let isRestoring = false;
  let saveTimer = null;
  let workspaceLoadSequence = 0;

  // 저장·복원 상태를 파일 패널에 명시합니다.
  function setStatus(message, state) {
    status.textContent = message;
    status.dataset.state = state || "";
  }

  // 분석 원, 입력 데이터, 객체 식별자와 현재 가상 제원을 포함합니다.
  function createInputSnapshot() {
    const center = mapApi.getAnalysisCenter();
    return {
      analysisArea: {
        center: { lat: center.lat, lng: center.lng },
        radiusMeters: mapApi.analysisRadiusMeters,
        applied: mapApi.isAnalysisAreaApplied(),
      },
      probabilities: analysisApi.getProbabilities(),
      robotSpecifications: {
        A: robotApi.getTypeSpecifications("A"),
        B: robotApi.getTypeSpecifications("B"),
        C: robotApi.getTypeSpecifications("C"),
      },
      situations: situationApi.getAll(),
      stations: stationApi.getAll(),
      simulationConfiguration: simulationApi.getConfiguration(),
      motionTestConfiguration: motionApi.getConfiguration(),
    };
  }

  // 입력 스냅샷, 독립시험 이력, 과거 실험 결과를 한 파일로 묶습니다.
  function createWorkspace() {
    return {
      format: "rescuesim-workspace",
      version: 1,
      savedAt: new Date().toISOString(),
      input: createInputSnapshot(),
      experimentResults: resultsApi.getAll(),
      independentMotionTests: motionApi.getHistory(),
    };
  }

  // 좌표가 대한민국 범위의 유한한 숫자인지 확인합니다.
  function validateCoordinatePair(position, label) {
    if (!position || typeof position !== "object" ||
      !Number.isFinite(position.lat) || !Number.isFinite(position.lng)) {
      return `${label} 위도·경도는 유한한 숫자여야 합니다.`;
    }
    const coordinateError = mapApi.validateCoordinates(position.lat, position.lng);
    return coordinateError ? `${label}: ${coordinateError}` : "";
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function hasFiniteNumbers(value, fields) {
    return isRecord(value) && fields.every((field) => Number.isFinite(value[field]));
  }

  function hasFiniteOrNullNumbers(value, fields) {
    return isRecord(value) && fields.every((field) =>
      value[field] === null || Number.isFinite(value[field]),
    );
  }

  function isNumberInRange(value, minimum, maximum) {
    if ((typeof value !== "number" && typeof value !== "string") ||
      (typeof value === "string" && value.trim() === "")) {
      return false;
    }
    const number = Number(value);
    return Number.isFinite(number) && number >= minimum && number <= maximum;
  }

  function validateMotionHistory(records) {
    if (!Array.isArray(records)) {
      return false;
    }
    return records.every(function (entry) {
      return entry &&
        ["A", "B", "C"].includes(entry.type) &&
        typeof entry.typeLabel === "string" &&
        typeof entry.scenarioLabel === "string" &&
        ["straight", "curve", "turn90", "uturn", "inPlace"].includes(entry.scenario) &&
        ["distanceMeters", "turnAngleDegrees", "expectedTimeSeconds", "elapsedSeconds"]
          .every((field) => Number.isFinite(entry[field]) && entry[field] >= 0);
    });
  }

  function validateRobotPositions(positions) {
    if (!Array.isArray(positions)) {
      return false;
    }
    const ids = new Set();
    return positions.every(function (robot) {
      if (!robot || typeof robot.id !== "string" || ids.has(robot.id) ||
        !["A", "B", "C"].includes(robot.type) ||
        typeof robot.stationId !== "string" ||
        (robot.stationName !== undefined && typeof robot.stationName !== "string") ||
        !Number.isFinite(robot.capacity) || robot.capacity < 0 ||
        !Number.isFinite(robot.latitude) || !Number.isFinite(robot.longitude) ||
        !["IDLE", "MOVING", "TURNING", "ARRIVED", "FINISHED"].includes(robot.status)) {
        return false;
      }
      ids.add(robot.id);
      return !validateCoordinatePair(
        { lat: robot.latitude, lng: robot.longitude },
        robot.id,
      );
    });
  }

  function validateExperimentResult(result) {
    const numericFields = [
      "virtualElapsedSeconds",
      "realExecutionSeconds",
      "wallElapsedSeconds",
      "totalRobotCount",
      "completedRobotCount",
      "totalCasualties",
      "capacity",
      "capacityRatio",
      "capacityDeficit",
      "trialDistanceMeters",
      "expectedMotionSeconds",
      "turnAngleDegrees",
      "turnRadiusMeters",
      "mapEndpointDistanceMeters",
    ];
    if (!result || typeof result.experimentId !== "string" ||
      !result.experimentId || !hasFiniteNumbers(result, numericFields) ||
      (result.mode !== undefined && !["single", "fleet"].includes(result.mode)) ||
      numericFields.some((field) => result[field] < 0) ||
      typeof result.startedAt !== "string" || !Number.isFinite(Date.parse(result.startedAt)) ||
      typeof result.endedAt !== "string" || !Number.isFinite(Date.parse(result.endedAt)) ||
      typeof result.scenarioLabel !== "string" ||
      !["straight", "curve", "turn90", "uturn", "inPlace"].includes(result.scenario) ||
      !["ARRIVED", "FINISHED"].includes(result.finalStatus) ||
      typeof result.arrived !== "boolean" ||
      result.arrived !== (result.finalStatus === "ARRIVED") ||
      typeof result.selectedRobotId !== "string" ||
      !["A", "B", "C"].includes(result.selectedRobotType) ||
      !Number.isSafeInteger(result.totalRobotCount) || result.totalRobotCount < 1 ||
      !Number.isSafeInteger(result.completedRobotCount) ||
      result.completedRobotCount > result.totalRobotCount ||
      !Number.isSafeInteger(result.totalCasualties) ||
      !Number.isSafeInteger(result.capacity) ||
      !Number.isSafeInteger(result.capacityDeficit) ||
      !validateRobotPositions(result.initialRobotPositions) ||
      !validateRobotPositions(result.finalRobotPositions) ||
      result.initialRobotPositions.length !== result.totalRobotCount ||
      result.finalRobotPositions.length !== result.totalRobotCount ||
      !result.initialRobotPositions.some((robot) => robot.id === result.selectedRobotId) ||
      !result.finalRobotPositions.some((robot) => robot.id === result.selectedRobotId) ||
      !hasFiniteNumbers(result.initialPosition, ["latitude", "longitude"]) ||
      !hasFiniteNumbers(result.targetPosition, ["latitude", "longitude"]) ||
      !hasFiniteNumbers(result.finalPosition, ["latitude", "longitude"])) {
      return false;
    }
    if ([result.initialPosition, result.targetPosition, result.finalPosition].some((position) =>
      validateCoordinatePair(
        { lat: position.latitude, lng: position.longitude },
        "저장된 실험 위치",
      ),
    )) {
      return false;
    }

    const snapshot = result.inputSnapshot;
    const analysis = snapshot && snapshot.analysis;
    const totals = analysis && analysis.casualtyTotals;
    if (!snapshot || !hasFiniteNumbers(snapshot.analysisCenter, ["latitude", "longitude"]) ||
      validateCoordinatePair(
        { lat: snapshot.analysisCenter.latitude, lng: snapshot.analysisCenter.longitude },
        "저장된 실험 중심",
      ) ||
      !Number.isFinite(snapshot.analysisRadiusMeters) ||
      snapshot.analysisRadiusMeters !== mapApi.analysisRadiusMeters ||
      snapshot.analysisAreaApplied !== true ||
      !snapshot.probabilities ||
      ["red", "yellow", "green", "white"].some((type) =>
        !Number.isFinite(snapshot.probabilities[type]) ||
        snapshot.probabilities[type] < 0 || snapshot.probabilities[type] > 1,
      ) ||
      snapshot.probabilities.black !== 0 ||
      !Array.isArray(snapshot.robots) || !Array.isArray(snapshot.stations) ||
      !analysis || !hasFiniteNumbers(analysis, [
        "totalCasualties",
        "confirmedCasualties",
        "unknownCasualties",
        "totalRobots",
        "capacity",
        "capacityRatio",
        "capacityDeficit",
      ]) ||
      !hasFiniteOrNullNumbers(analysis, [
        "confirmedRate",
        "unknownRate",
        "totalDensityPerThousandSquareMeters",
      ]) ||
      !hasFiniteNumbers(totals, ["red", "yellow", "green", "black", "white"]) ||
      ["red", "yellow", "green", "black", "white"].some((type) =>
        !Number.isSafeInteger(totals[type]) || totals[type] < 0,
      ) ||
      totals.red + totals.yellow + totals.green + totals.black + totals.white !==
        analysis.totalCasualties ||
      !Array.isArray(analysis.situations) ||
      !analysis.situations.every((situation) =>
        situation && typeof situation.id === "string" &&
        hasFiniteNumbers(situation.counts, ["red", "yellow", "green", "black", "white"]) &&
        ["red", "yellow", "green", "black", "white"].every((type) =>
          Number.isSafeInteger(situation.counts[type]) && situation.counts[type] >= 0,
        ),
      ) ||
      !snapshot.stations.every((station) =>
        station && typeof station.id === "string" &&
        (station.name === undefined || typeof station.name === "string") &&
        hasFiniteNumbers(station.counts, ["A", "B", "C"]) &&
        ["A", "B", "C"].every((type) =>
          Number.isSafeInteger(station.counts[type]) && station.counts[type] >= 0,
        ) &&
        station.position && Number.isFinite(station.position.lat) &&
        Number.isFinite(station.position.lng) &&
        !validateCoordinatePair(station.position, station.id),
      ) ||
      !snapshot.robots.every((robot) =>
        robot && typeof robot.id === "string" &&
        ["A", "B", "C"].includes(robot.type) &&
        typeof robot.stationId === "string" &&
        (robot.stationName === undefined || typeof robot.stationName === "string") &&
        hasFiniteNumbers(robot, ["latitude", "longitude", "capacity", "maxSpeedMps"]) &&
        robot.capacity === robotApi.types[robot.type].capacity &&
        !validateCoordinatePair({ lat: robot.latitude, lng: robot.longitude }, robot.id),
      ) ||
      snapshot.robots.length !== result.totalRobotCount ||
      analysis.totalRobots !== result.totalRobotCount ||
      analysis.totalCasualties !== result.totalCasualties ||
      analysis.capacity !== result.capacity) {
      return false;
    }

    const timeline = result.virtualTimeline;
    if (!Array.isArray(timeline) || timeline.length === 0 ||
      !Array.isArray(result.speedChanges) || result.speedChanges.length === 0) {
      return false;
    }
    const initialById = new Map(result.initialRobotPositions.map((robot) => [robot.id, robot]));
    const finalById = new Map(result.finalRobotPositions.map((robot) => [robot.id, robot]));
    if (!result.initialRobotPositions.every((robot) => {
      const final = finalById.get(robot.id);
      return final && final.type === robot.type && final.stationId === robot.stationId &&
        final.capacity === robot.capacity;
    }) ||
      result.finalRobotPositions.filter((robot) =>
        robot.status === "ARRIVED" || robot.status === "FINISHED",
      ).length !== result.completedRobotCount) {
      return false;
    }
    if (result.mode === "fleet" && !Array.isArray(result.robotTrialResults)) {
      return false;
    }
    if (result.robotTrialResults !== undefined) {
      const trialIds = new Set();
      if (!Array.isArray(result.robotTrialResults) ||
        result.robotTrialResults.length !== result.totalRobotCount ||
        !result.robotTrialResults.every(function (trial) {
          if (!trial || typeof trial.robotId !== "string" ||
            trialIds.has(trial.robotId) ||
            !["A", "B", "C"].includes(trial.type) ||
            typeof trial.stationId !== "string" ||
            !["straight", "curve", "turn90", "uturn", "inPlace"].includes(trial.scenario) ||
            typeof trial.scenarioLabel !== "string" ||
            !hasFiniteNumbers(trial, [
              "trialDistanceMeters",
              "expectedMotionSeconds",
              "virtualElapsedSeconds",
              "realExecutionSeconds",
            ]) ||
            ["trialDistanceMeters", "expectedMotionSeconds", "virtualElapsedSeconds", "realExecutionSeconds"]
              .some((field) => trial[field] < 0) ||
            trial.virtualElapsedSeconds > trial.expectedMotionSeconds + 0.001 ||
            !["ARRIVED", "FINISHED"].includes(trial.finalStatus)) {
            return false;
          }
          const initial = initialById.get(trial.robotId);
          const final = finalById.get(trial.robotId);
          if (!initial || !final || initial.type !== trial.type ||
            final.type !== trial.type || initial.stationId !== trial.stationId ||
            final.stationId !== trial.stationId || final.status !== trial.finalStatus) {
            return false;
          }
          trialIds.add(trial.robotId);
          return true;
        })) {
        return false;
      }
    }
    let previousElapsed = -1;
    if (!timeline.every(function (sample) {
      if (!hasFiniteNumbers(sample, [
        "virtualElapsedSeconds",
        "completedRobotCount",
        "speedMps",
      ]) ||
        sample.virtualElapsedSeconds < previousElapsed ||
        sample.completedRobotCount < 0 ||
        sample.completedRobotCount > result.totalRobotCount ||
        sample.speedMps < 0) {
        return false;
      }
      previousElapsed = sample.virtualElapsedSeconds;
      return true;
    })) {
      return false;
    }

    let previousSpeedChangeElapsed = -1;
    if (!result.speedChanges.every((change) => {
      if (!hasFiniteNumbers(change, [
        "virtualElapsedSeconds",
        "realExecutionSeconds",
        "playbackSpeed",
      ]) ||
        change.virtualElapsedSeconds < previousSpeedChangeElapsed ||
        change.virtualElapsedSeconds < 0 ||
        change.realExecutionSeconds < 0 ||
        !["0.5", "1", "2", "5", "10"].includes(String(change.playbackSpeed))) {
        return false;
      }
      previousSpeedChangeElapsed = change.virtualElapsedSeconds;
      return true;
    }) ||
      (result.motionTestSnapshot !== undefined &&
        !validateMotionHistory(result.motionTestSnapshot))) {
      return false;
    }
    return true;
  }

  // 가상 주행 설정의 좌표가 저장된 분석 원에 포함되는지 확인합니다.
  function validateTravelCoordinate(latitude, longitude, center, label) {
    if (latitude === "" || longitude === "") {
      return "";
    }
    const point = { lat: Number(latitude), lng: Number(longitude) };
    const coordinateError = validateCoordinatePair(point, label);
    if (coordinateError) {
      return coordinateError;
    }
    const distance = mapApi.map.distance(
      [center.lat, center.lng],
      [point.lat, point.lng],
    );
    return distance > mapApi.analysisRadiusMeters + 0.01
      ? `${label}는 분석 영역 안에 있어야 합니다.`
      : "";
  }

  // 파일 전체를 적용하기 전에 입력, 부상자·로봇 ID, 좌표와 수량을 검증합니다.
  function validateWorkspace(workspace) {
    if (!workspace || workspace.format !== "rescuesim-workspace" ||
      workspace.version !== 1 || !workspace.input) {
      return "지원하지 않는 RescueSim 시나리오 파일 형식 또는 버전입니다.";
    }
    const input = workspace.input;
    const area = input.analysisArea;
    if (!area || area.radiusMeters !== mapApi.analysisRadiusMeters) {
      return `분석 영역 반경은 ${mapApi.analysisRadiusMeters}m이어야 합니다.`;
    }
    if (area.applied !== undefined && typeof area.applied !== "boolean") {
      return "분석 영역 적용 상태가 유효하지 않습니다.";
    }
    const centerError = validateCoordinatePair(area.center, "분석 영역 중심");
    if (centerError) {
      return centerError;
    }
    if (!Array.isArray(input.situations) || !Array.isArray(input.stations)) {
      return "Situation과 Station은 배열 형식이어야 합니다.";
    }

    if (area.applied === false && (input.situations.length > 0 || input.stations.length > 0)) {
      return "Situation 또는 Station이 있으면 분석 영역이 적용되어 있어야 합니다.";
    }

    const casualtyTypes = ["red", "yellow", "green", "black", "white"];
    const situationIds = new Set();
    const casualtyIds = new Set();
    for (const situation of input.situations) {
      if (!situation || typeof situation.id !== "string" ||
        !/^S\d{3,}$/.test(situation.id) || situationIds.has(situation.id)) {
        return "Situation ID가 잘못되었거나 중복되었습니다.";
      }
      situationIds.add(situation.id);
      const positionError = validateCoordinatePair(situation.center, situation.id);
      if (positionError) {
        return positionError;
      }
      const centerDistance = mapApi.map.distance(
        [area.center.lat, area.center.lng],
        [situation.center.lat, situation.center.lng],
      );
      if (centerDistance + situationApi.radiusMeters > mapApi.analysisRadiusMeters + 0.01) {
        return `${situation.id}: 반경 30m 구역 전체가 분석 영역 안에 있어야 합니다.`;
      }
      if (!situation.counts || typeof situation.counts !== "object") {
        return `${situation.id}: 분류별 인원 설정이 없습니다.`;
      }
      const countByType = Object.fromEntries(casualtyTypes.map((type) => [type, 0]));
      for (const type of casualtyTypes) {
        if (!Number.isSafeInteger(situation.counts[type]) || situation.counts[type] < 0) {
          return `${situation.id}: ${type.toUpperCase()} 인원수는 0 이상의 정수여야 합니다.`;
        }
      }
      if (!Array.isArray(situation.casualties)) {
        return `${situation.id}: 가상 부상자 ID와 좌표가 포함되지 않았습니다.`;
      }
      for (const casualty of situation.casualties) {
        if (!casualty || typeof casualty.id !== "string" ||
          !/^C\d{6,}$/.test(casualty.id) || casualtyIds.has(casualty.id) ||
          !casualtyTypes.includes(casualty.type)) {
          return "가상 부상자 ID가 잘못되었거나 중복되었습니다.";
        }
        casualtyIds.add(casualty.id);
        const casualtyPositionError = validateCoordinatePair(casualty.position, casualty.id);
        if (casualtyPositionError) {
          return casualtyPositionError;
        }
        if (mapApi.map.distance(
          [situation.center.lat, situation.center.lng],
          [casualty.position.lat, casualty.position.lng],
        ) > situationApi.radiusMeters + 0.01) {
          return `${casualty.id}: 저장된 위치가 ${situation.id} 반경 30m 밖에 있습니다.`;
        }
        countByType[casualty.type] += 1;
      }
      if (casualtyTypes.some((type) => countByType[type] !== situation.counts[type])) {
        return `${situation.id}: 가상 부상자 객체와 분류별 인원수가 일치하지 않습니다.`;
      }
    }

    const stationIds = new Set();
    const robotIds = new Set();
    let robotTotal = 0;
    for (const station of input.stations) {
      if (!station || typeof station.id !== "string" ||
        !/^ST\d{3,}$/.test(station.id) || stationIds.has(station.id)) {
        return "Station ID가 잘못되었거나 중복되었습니다.";
      }
      stationIds.add(station.id);
      if (typeof station.name !== "string" ||
        station.name.trim().length === 0 || station.name.trim().length > 80) {
        return `${station.id}: Station 이름은 1~80자로 입력해야 합니다.`;
      }
      const positionError = validateCoordinatePair(station.position, station.id);
      if (positionError) {
        return positionError;
      }
      if (mapApi.map.distance(
        [area.center.lat, area.center.lng],
        [station.position.lat, station.position.lng],
      ) > mapApi.analysisRadiusMeters + 0.01) {
        return `${station.id}: Station은 분석 영역 안에 있어야 합니다.`;
      }
      if (!station.counts || typeof station.counts !== "object") {
        return `${station.id}: 로봇 대수 설정이 없습니다.`;
      }
      for (const type of ["A", "B", "C"]) {
        const count = station.counts[type];
        if (!Number.isSafeInteger(count) || count < 0) {
          return `${station.id}: Type ${type} 대수는 0 이상의 정수여야 합니다.`;
        }
        robotTotal += count;
        if (!Number.isSafeInteger(robotTotal) || robotTotal > robotApi.maxRobots) {
          return `전체 로봇 수는 ${robotApi.maxRobots.toLocaleString()}대 이하여야 합니다.`;
        }
      }
      if (station.robots !== undefined) {
        if (!Array.isArray(station.robots)) {
          return `${station.id}: 로봇 레코드 형식이 잘못되었습니다.`;
        }
        const robotCountByType = { A: 0, B: 0, C: 0 };
        for (const robot of station.robots) {
          if (!robot || robot.stationId !== station.id ||
            !["A", "B", "C"].includes(robot.type) ||
            typeof robot.id !== "string" || !/^RB\d{4,}$/.test(robot.id) ||
            robotIds.has(robot.id) ||
            robot.capacity !== robotApi.types[robot.type].capacity) {
            return `${station.id}: 저장된 로봇 ID 또는 Station 관계가 유효하지 않습니다.`;
          }
          robotIds.add(robot.id);
          robotCountByType[robot.type] += 1;
          const robotPositionError = validateCoordinatePair(
            { lat: robot.latitude, lng: robot.longitude },
            robot.id,
          );
          if (robotPositionError) {
            return robotPositionError;
          }
          if (mapApi.map.distance(
            [area.center.lat, area.center.lng],
            [robot.latitude, robot.longitude],
          ) > mapApi.analysisRadiusMeters + 0.01) {
            return `${robot.id}: 저장된 로봇 좌표가 분석 영역 밖에 있습니다.`;
          }
        }
        if (["A", "B", "C"].some((type) =>
          robotCountByType[type] !== station.counts[type],
        )) {
          return `${station.id}: 로봇 레코드와 유형별 보유 대수가 일치하지 않습니다.`;
        }
      }
    }

    const probabilities = input.probabilities;
    if (!probabilities || ["red", "yellow", "green", "white"].some(function (type) {
      return !Number.isFinite(probabilities[type]) ||
        probabilities[type] < 0 || probabilities[type] > 1;
    }) || probabilities.black !== 0) {
      return "가상 확률은 0~1 범위여야 하며 Black은 0으로 고정해야 합니다.";
    }

    const specs = input.robotSpecifications;
    if (!specs || ["A", "B", "C"].some(function (type) {
      const value = specs[type];
      return !value ||
        !Number.isFinite(value.maxSpeedMps) || value.maxSpeedMps < 0.01 || value.maxSpeedMps > 100 ||
        !Number.isFinite(value.accelerationMps2) || value.accelerationMps2 < 0.01 || value.accelerationMps2 > 20 ||
        !Number.isFinite(value.decelerationMps2) || value.decelerationMps2 < 0.01 || value.decelerationMps2 > 20 ||
        !Number.isFinite(value.turnRateDegPerSec) || value.turnRateDegPerSec < 0.1 || value.turnRateDegPerSec > 360 ||
        !Number.isFinite(value.minimumTurnRadiusMeters) || value.minimumTurnRadiusMeters < 0.05 || value.minimumTurnRadiusMeters > 100 ||
        typeof value.canRotateInPlace !== "boolean";
    })) {
      return "Type A/B/C 제원은 화면에서 허용하는 유한한 범위의 값이어야 합니다.";
    }

    const simulation = input.simulationConfiguration;
    if (simulation) {
      if (!["straight", "curve", "turn90", "uturn", "inPlace"].includes(simulation.scenario) ||
        !["0.5", "1", "2", "5", "10"].includes(String(simulation.playbackSpeed)) ||
        (simulation.robotId && !robotIds.has(simulation.robotId)) ||
        !isNumberInRange(simulation.turnAngleDegrees, 0.01, 720) ||
        !isNumberInRange(simulation.turnRadiusMeters, 0.01, 10000)) {
        return "통합 시뮬레이션 설정이 유효하지 않습니다.";
      }
      for (const [lat, lng, label] of [
        [simulation.startLatitude, simulation.startLongitude, "가상 시작 위치"],
        [simulation.endLatitude, simulation.endLongitude, "가상 종료 위치"],
      ]) {
        const travelError = validateTravelCoordinate(lat, lng, area.center, label);
        if (travelError) {
          return travelError;
        }
      }
    }
    const motion = input.motionTestConfiguration;
    if (motion && (!["A", "B", "C"].includes(motion.type) ||
      !["straight", "curve", "turn90", "uturn", "inPlace"].includes(motion.scenario) ||
      !isNumberInRange(motion.distanceMeters, 0, 100000) ||
      !isNumberInRange(motion.turnAngleDegrees, 0, 720) ||
      !isNumberInRange(motion.turnRadiusMeters, 0.01, 10000))) {
      return "독립 주행시험 입력 설정이 유효하지 않습니다.";
    }

    if (workspace.experimentResults !== undefined &&
      (!Array.isArray(workspace.experimentResults) ||
        workspace.experimentResults.some((result) => !validateExperimentResult(result)))) {
      return "저장된 과거 실험 결과 형식이 잘못되었습니다.";
    }
    if (workspace.independentMotionTests !== undefined &&
      !validateMotionHistory(workspace.independentMotionTests)) {
      return "독립 주행시험 이력 형식이 잘못되었습니다.";
    }
    return "";
  }

  // 입력 스냅샷을 적용하고, 파일에 포함된 경우에만 과거 기록도 교체합니다.
  function applyWorkspace(workspace) {
    const input = workspace.input;
    simulationApi.reset();
    motionApi.reset();
    situationApi.clearAll();
    stationApi.clearAll();
    document.getElementById("latitude").value = input.analysisArea.center.lat.toFixed(6);
    document.getElementById("longitude").value = input.analysisArea.center.lng.toFixed(6);
    const { center, applied } = input.analysisArea;
    if (!mapApi.applyAnalysisArea(center.lat, center.lng, applied !== false)) {
      throw new Error("분석 영역을 적용할 수 없습니다.");
    }

    for (const type of ["A", "B", "C"]) {
      if (!robotApi.setTypeSpecifications(type, input.robotSpecifications[type])) {
        throw new Error(`Type ${type} 제원을 적용할 수 없습니다.`);
      }
    }
    motionApi.refreshSpecifications();
    if (!analysisApi.setProbabilities(input.probabilities)) {
      throw new Error("가상 확률을 적용할 수 없습니다.");
    }
    situationApi.replaceAll(input.situations);
    stationApi.replaceAll(input.stations);
    window.dispatchEvent(new Event("rescue-sim-data-changed"));

    if (input.simulationConfiguration &&
      !simulationApi.setConfiguration(input.simulationConfiguration)) {
      throw new Error("통합 시뮬레이션 입력 설정을 복원하지 못했습니다.");
    }
    if (input.motionTestConfiguration &&
      !motionApi.setConfiguration(input.motionTestConfiguration)) {
      throw new Error("독립 주행시험 입력 설정을 복원하지 못했습니다.");
    }
    if (workspace.experimentResults !== undefined &&
      !resultsApi.replaceAll(workspace.experimentResults)) {
      throw new Error("저장된 실험 이력을 복원하지 못했습니다.");
    }
    if (workspace.independentMotionTests !== undefined &&
      !motionApi.replaceHistory(workspace.independentMotionTests)) {
      throw new Error("독립 주행시험 이력을 복원하지 못했습니다.");
    }
  }

  function applyWorkspaceTransaction(workspace, successMessage, errorPrefix, commit) {
    const previousWorkspace = createWorkspace();
    isRestoring = true;
    let applied = false;
    try {
      applyWorkspace(workspace);
      commit?.();
      applied = true;
      setStatus(successMessage, "success");
    } catch (error) {
      try {
        applyWorkspace(previousWorkspace);
        setStatus(`${errorPrefix}${error.message} 기존 워크스페이스를 복원했습니다.`, "error");
      } catch (rollbackError) {
        setStatus(
          `${errorPrefix}${error.message} 기존 워크스페이스 복원에도 실패했습니다: ${rollbackError.message}`,
          "error",
        );
      }
    } finally {
      isRestoring = false;
    }
    return applied;
  }

  // 변경 이벤트를 묶어 localStorage에 현재 입력과 결과 스냅샷을 자동 저장합니다.
  function scheduleAutosave() {
    if (isRestoring) {
      return;
    }
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(createWorkspace()));
        setStatus(`자동 저장 완료 · ${new Date().toLocaleTimeString()}`, "success");
      } catch (error) {
        setStatus(`자동 저장에 실패했습니다: ${error.message}`, "error");
      }
    }, 250);
  }

  // 브라우저 다운로드 API로 전체 워크스페이스 JSON 파일을 저장합니다.
  function saveWorkspace() {
    const workspace = createWorkspace();
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `rescuesim-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    setStatus("현재 입력, 가상 객체 ID·좌표, 제원과 과거 실험 이력을 JSON으로 저장했습니다.", "success");
  }

  function isExperimentActive() {
    return ["running", "paused"].includes(simulationApi.getState()) ||
      motionApi.getState() === "running";
  }

  function deleteLocalWorkspace() {
    if (isExperimentActive()) {
      setStatus("실험 실행 또는 일시정지 중에는 데이터를 삭제할 수 없습니다. 시험을 먼저 종료하세요.", "error");
      return;
    }
    const confirmed = window.confirm(
      "현재 입력과 이 브라우저에 자동 저장된 RescueSim 입력·제원·시험 이력을 모두 삭제할까요? " +
      "필요한 데이터는 먼저 JSON으로 백업하고 같은 주소의 다른 RescueSim 탭을 닫으세요.",
    );
    if (!confirmed) {
      return;
    }
    applyWorkspaceTransaction(
      initialWorkspace,
      "RescueSim 로컬 데이터와 현재 작업공간을 삭제했습니다.",
      "데이터를 삭제하지 못했습니다: ",
      function () {
        localStorage.removeItem(STORAGE_KEY);
        window.clearTimeout(saveTimer);
        workspaceLoadSequence += 1;
      },
    );
  }

  // JSON 파일 또는 자동 저장 데이터를 검증한 다음 현재 상태에 복원합니다.
  async function loadWorkspaceFile(file) {
    if (!file) {
      return;
    }
    if (isExperimentActive()) {
      setStatus("실험 실행 중에는 시나리오를 불러올 수 없습니다. 진행 중인 시험을 먼저 종료하세요.", "error");
      return;
    }

    const sequence = ++workspaceLoadSequence;
    let workspace;
    try {
      const contents = await file.text();
      if (sequence !== workspaceLoadSequence) {
        return;
      }
      workspace = JSON.parse(contents);
    } catch {
      if (sequence === workspaceLoadSequence) {
        setStatus("JSON 파일을 읽지 못했습니다. 올바른 워크스페이스 JSON 파일인지 확인하세요.", "error");
      }
      return;
    }
    if (isExperimentActive()) {
      setStatus("파일을 읽는 동안 실험이 시작되었습니다. 시험 종료 후 다시 불러오세요.", "error");
      return;
    }
    const validationError = validateWorkspace(workspace);
    if (validationError) {
      setStatus(`시나리오를 적용하지 않았습니다. ${validationError}`, "error");
      return;
    }

    const applied = applyWorkspaceTransaction(
      workspace,
      "시나리오와 저장된 실험 이력을 복원했습니다.",
      "시나리오 적용 중 오류가 발생했습니다: ",
    );
    if (applied) {
      window.clearTimeout(saveTimer);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(createWorkspace()));
      } catch (error) {
        setStatus(`시나리오는 불러왔지만 자동 저장에 실패했습니다: ${error.message}`, "error");
      }
    }
  }

  // 반복 발표·검증에 사용할 고정 좌표와 ID의 예제 데이터를 생성합니다.
  function createPresentationExample() {
    const center = { lat: 36.5, lng: 127.8 };
    const defaultMotion = robotApi.motionDefaults;
    const exampleSpecifications = ["A", "B", "C"].reduce(function (specifications, type) {
      specifications[type] = {
        maxSpeedMps: defaultMotion.speedMps,
        accelerationMps2: defaultMotion.accelerationMps2,
        decelerationMps2: defaultMotion.decelerationMps2,
        turnRateDegPerSec: defaultMotion.turnRateDegPerSec,
        minimumTurnRadiusMeters: defaultMotion.minimumTurnRadiusMeters,
        canRotateInPlace: defaultMotion.canRotateInPlace,
      };
      return specifications;
    }, {});
    const situationSpecs = [
      {
        id: "S001",
        center: { lat: 36.5004, lng: 127.7996 },
        types: ["red", "red", "yellow", "green", "white"],
      },
      {
        id: "S002",
        center: { lat: 36.4996, lng: 127.8004 },
        types: ["yellow", "green", "green", "black", "white"],
      },
    ];
    let casualtyNumber = 1;
    const situations = situationSpecs.map(function (item) {
      const counts = { red: 0, yellow: 0, green: 0, black: 0, white: 0 };
      const casualties = item.types.map(function (type, index) {
        counts[type] += 1;
        const offset = (index - 2) * 0.000025;
        return {
          id: `C${String(casualtyNumber++).padStart(6, "0")}`,
          type: type,
          position: {
            lat: item.center.lat + offset,
            lng: item.center.lng + offset,
          },
        };
      });
      return { id: item.id, center: item.center, counts: counts, casualties: casualties };
    });
    const stationSpecs = [
      { id: "ST001", name: "북부 가상 보관소", position: { lat: 36.5008, lng: 127.8 }, counts: { A: 1, B: 1, C: 0 } },
      { id: "ST002", name: "남부 가상 보관소", position: { lat: 36.4992, lng: 127.8 }, counts: { A: 0, B: 1, C: 1 } },
    ];
    let robotNumber = 1;
    const stations = stationSpecs.map(function (station) {
      const robots = [];
      for (const type of ["A", "B", "C"]) {
        for (let index = 0; index < station.counts[type]; index += 1) {
          robots.push({
            id: `RB${String(robotNumber++).padStart(4, "0")}`,
            stationId: station.id,
            stationName: station.name,
            type: type,
            latitude: station.position.lat,
            longitude: station.position.lng,
            capacity: robotApi.types[type].capacity,
            onboardPassengers: 0,
            speedMps: exampleSpecifications[type].maxSpeedMps,
            headingDeg: 0,
            currentStatus: "IDLE",
          });
        }
      }
      return Object.assign({}, station, {
        totalRobots: robots.length,
        capacity: station.counts.A + station.counts.B * 2 + station.counts.C * 4,
        robots: robots,
      });
    });

    return {
      format: "rescuesim-workspace",
      version: 1,
      savedAt: new Date().toISOString(),
      input: {
        analysisArea: {
          center: center,
          radiusMeters: mapApi.analysisRadiusMeters,
          applied: true,
        },
        probabilities: { red: 0.5, yellow: 0.8, green: 0.95, black: 0, white: 0.5 },
        robotSpecifications: exampleSpecifications,
        situations: situations,
        stations: stations,
        simulationConfiguration: {
          robotId: "RB0001",
          startLatitude: "36.500800",
          startLongitude: "127.800000",
          endLatitude: "36.500000",
          endLongitude: "127.800000",
          scenario: "straight",
          turnAngleDegrees: "90",
          turnRadiusMeters: "2",
          playbackSpeed: "1",
        },
        motionTestConfiguration: {
          type: "A",
          scenario: "straight",
          distanceMeters: "10",
          turnAngleDegrees: "90",
          turnRadiusMeters: "2",
        },
      },
    };
  }

  // 발표 예제를 적용해도 기존에 저장된 실험 결과는 지우지 않습니다.
  function loadPresentationExample() {
    if (isExperimentActive()) {
      setStatus("실험 실행 중에는 예제 시나리오를 불러올 수 없습니다.", "error");
      return;
    }
    workspaceLoadSequence += 1;
    const workspace = createPresentationExample();
    const validationError = validateWorkspace(workspace);
    if (validationError) {
      setStatus(`예제 시나리오 검증 실패: ${validationError}`, "error");
      return;
    }
    const applied = applyWorkspaceTransaction(
      workspace,
      "고정된 발표용 예제 시나리오를 불러왔습니다. 과거 실험 결과는 유지됩니다.",
      "예제 시나리오 적용 중 오류가 발생했습니다: ",
    );
    if (applied) {
      scheduleAutosave();
    }
  }

  // 이전 세션의 자동 저장 데이터를 검증해 새로고침 후 복원합니다.
  function restoreAutosave() {
    let saved;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      setStatus(`브라우저 자동 저장소에 접근할 수 없습니다: ${error.message}`, "error");
      return;
    }
    if (!saved) {
      return;
    }
    let workspace;
    try {
      workspace = JSON.parse(saved);
    } catch {
      setStatus("자동 저장 데이터를 읽지 못했습니다. 백업한 워크스페이스 JSON이 있으면 복원할 수 있습니다.", "error");
      return;
    }
    const validationError = validateWorkspace(workspace);
    if (validationError) {
      setStatus(`자동 저장 데이터를 복원하지 않았습니다. ${validationError}`, "error");
      return;
    }
    applyWorkspaceTransaction(
      workspace,
      `이전 입력과 실험 결과를 자동 복원했습니다 · ${new Date(workspace.savedAt).toLocaleString()}`,
      "자동 복원 중 오류가 발생했습니다: ",
    );
  }

  const initialWorkspace = createWorkspace();
  document.getElementById("scenario-save").addEventListener("click", saveWorkspace);
  document.getElementById("scenario-delete-local").addEventListener("click", deleteLocalWorkspace);
  document.getElementById("scenario-load").addEventListener("click", function () {
    fileInput.click();
  });
  document.getElementById("scenario-load-demo").addEventListener("click", loadPresentationExample);
  fileInput.addEventListener("change", function () {
    loadWorkspaceFile(fileInput.files && fileInput.files[0]);
    fileInput.value = "";
  });
  [
    "rescue-sim-data-changed",
    "rescue-sim-analysis-updated",
    "rescue-sim-results-updated",
    "rescue-sim-motion-history-updated",
  ].forEach((eventName) => window.addEventListener(eventName, scheduleAutosave));
  ["simulation-form", "motion-test-form"].forEach(function (formId) {
    const form = document.getElementById(formId);
    form.addEventListener("input", scheduleAutosave);
    form.addEventListener("change", scheduleAutosave);
  });
  document.getElementById("simulation-playback-speed").addEventListener("change", scheduleAutosave);

  restoreAutosave();
})();
