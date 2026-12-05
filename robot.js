"use strict";

(function () {
  // 로봇 유형별 수용 인원과 운동학 준비용 가상 초기값입니다.
  const ROBOT_TYPES = Object.freeze({
    A: Object.freeze({ label: "Type A", capacity: 1 }),
    B: Object.freeze({ label: "Type B", capacity: 2 }),
    C: Object.freeze({ label: "Type C", capacity: 4 }),
  });
  const VIRTUAL_MOTION_DEFAULTS = Object.freeze({
    speedMps: 1.0,
    accelerationMps2: 0.5,
    decelerationMps2: 0.5,
    turnRateDegPerSec: 45,
    minimumTurnRadiusMeters: 1.0,
    canRotateInPlace: true,
  });
  const MAX_ROBOTS = 10000;
  const robots = new Map();
  const robotsByStation = new Map();
  const typeSpecifications = {};
  let nextRobotNumber = 1;

  Object.keys(ROBOT_TYPES).forEach(function (type) {
    typeSpecifications[type] = {
      maxSpeedMps: VIRTUAL_MOTION_DEFAULTS.speedMps,
      accelerationMps2: VIRTUAL_MOTION_DEFAULTS.accelerationMps2,
      decelerationMps2: VIRTUAL_MOTION_DEFAULTS.decelerationMps2,
      turnRateDegPerSec: VIRTUAL_MOTION_DEFAULTS.turnRateDegPerSec,
      minimumTurnRadiusMeters: VIRTUAL_MOTION_DEFAULTS.minimumTurnRadiusMeters,
      canRotateInPlace: VIRTUAL_MOTION_DEFAULTS.canRotateInPlace,
    };
  });

  // 유형별 제원을 개별 로봇의 운동학 속성에 반영합니다.
  function applySpecification(robot, specification) {
    robot.maxSpeedMps = specification.maxSpeedMps;
    robot.speedMps = specification.maxSpeedMps;
    robot.accelerationMps2 = specification.accelerationMps2;
    robot.decelerationMps2 = specification.decelerationMps2;
    robot.turnRateDegPerSec = specification.turnRateDegPerSec;
    robot.minimumTurnRadiusMeters = specification.minimumTurnRadiusMeters;
    robot.canRotateInPlace = specification.canRotateInPlace;
  }

  function registerRobot(robot) {
    robots.set(robot.id, robot);
    if (!robotsByStation.has(robot.stationId)) {
      robotsByStation.set(robot.stationId, new Set());
    }
    robotsByStation.get(robot.stationId).add(robot);
  }

  // Station 소속의 독립적인 가상 로봇 객체를 생성합니다.
  function createRobot(stationId, type, position, stationName) {
    const specification = ROBOT_TYPES[type];
    const robot = {
      id: `RB${String(nextRobotNumber).padStart(4, "0")}`,
      stationId: stationId,
      stationName: stationName,
      type: type,
      latitude: position.lat,
      longitude: position.lng,
      capacity: specification.capacity,
      onboardPassengers: 0,
      speedMps: VIRTUAL_MOTION_DEFAULTS.speedMps,
      accelerationMps2: VIRTUAL_MOTION_DEFAULTS.accelerationMps2,
      decelerationMps2: VIRTUAL_MOTION_DEFAULTS.decelerationMps2,
      turnRateDegPerSec: VIRTUAL_MOTION_DEFAULTS.turnRateDegPerSec,
      minimumTurnRadiusMeters: VIRTUAL_MOTION_DEFAULTS.minimumTurnRadiusMeters,
      headingDeg: 0,
      currentStatus: "IDLE",
    };
    applySpecification(robot, typeSpecifications[type]);
    nextRobotNumber += 1;
    registerRobot(robot);
    return robot;
  }

  // Station 설정 수정 시 기존 로봇 ID를 보존하며 필요한 수만큼 동기화합니다.
  function syncStationRobots(stationId, position, counts, stationName) {
    const robotsByType = { A: [], B: [], C: [] };
    for (const robot of getStationRobots(stationId)) {
      robotsByType[robot.type].push(robot);
    }

    Object.keys(ROBOT_TYPES).forEach(function (type) {
      const matchingRobots = robotsByType[type];

      while (matchingRobots.length > counts[type]) {
        const removedRobot = matchingRobots.pop();
        robots.delete(removedRobot.id);
        robotsByStation.get(stationId).delete(removedRobot);
      }

      while (matchingRobots.length < counts[type]) {
        matchingRobots.push(createRobot(stationId, type, position, stationName));
      }

      matchingRobots.forEach(function (robot) {
        robot.latitude = position.lat;
        robot.longitude = position.lng;
        robot.stationName = stationName;
      });
    });

    if (robotsByStation.get(stationId)?.size === 0) {
      robotsByStation.delete(stationId);
    }
    return getStationRobots(stationId);
  }

  // 삭제된 Station에 속한 로봇 객체를 모두 제거합니다.
  function removeStationRobots(stationId) {
    for (const robot of getStationRobots(stationId)) {
      robots.delete(robot.id);
    }
    robotsByStation.delete(stationId);
  }

  // Station 하나 또는 전체에 속한 로봇 목록을 반환합니다.
  function getStationRobots(stationId) {
    return Array.from(robotsByStation.get(stationId) || []);
  }

  function getAllRobots() {
    return Array.from(robots.values());
  }

  // 저장된 개별 ID와 좌표를 현재 Station별 로봇 객체에 복원합니다.
  function restoreRobots(records) {
    if (!Array.isArray(records) || records.length !== robots.size) {
      return false;
    }

    const available = new Map();
    robots.forEach(function (robot) {
      const key = `${robot.stationId}:${robot.type}`;
      if (!available.has(key)) {
        available.set(key, { robots: [], next: 0 });
      }
      available.get(key).robots.push(robot);
    });

    const restored = new Map();
    const usedIds = new Set();
    let maximumNumber = 0;
    for (const record of records) {
      if (!record || typeof record.id !== "string" ||
        !/^RB\d{4,}$/.test(record.id) || usedIds.has(record.id) ||
        !ROBOT_TYPES[record.type] || !Number.isFinite(record.latitude) ||
        !Number.isFinite(record.longitude) ||
        record.capacity !== ROBOT_TYPES[record.type].capacity) {
        return false;
      }
      const key = `${record.stationId}:${record.type}`;
      const matching = available.get(key);
      if (!matching || matching.next === matching.robots.length) {
        return false;
      }
      const robot = { ...matching.robots[matching.next] };
      matching.next += 1;
      robot.id = record.id;
      robot.latitude = record.latitude;
      robot.longitude = record.longitude;
      robot.stationName = typeof record.stationName === "string"
        ? record.stationName
        : robot.stationName;
      applySpecification(robot, typeSpecifications[robot.type]);
      robot.headingDeg = Number.isFinite(record.headingDeg) ? record.headingDeg : 0;
      robot.onboardPassengers = Number.isSafeInteger(record.onboardPassengers) &&
        record.onboardPassengers >= 0
        ? record.onboardPassengers
        : 0;
      robot.currentStatus = ["IDLE", "MOVING", "TURNING", "ARRIVED", "FINISHED"]
        .includes(record.currentStatus)
        ? record.currentStatus
        : "IDLE";
      robot.speedMps = Number.isFinite(record.speedMps) && record.speedMps >= 0
        ? record.speedMps
        : 0;
      restored.set(robot.id, robot);
      usedIds.add(robot.id);
      maximumNumber = Math.max(maximumNumber, Number(record.id.slice(2)));
    }
    robots.clear();
    robotsByStation.clear();
    restored.forEach(registerRobot);
    nextRobotNumber = maximumNumber + 1;
    return true;
  }

  // 시뮬레이션 중인 가상 로봇의 런타임 상태만 갱신합니다.
  function updateRuntimeState(robotId, state) {
    const robot = robots.get(robotId);
    if (!robot) {
      return false;
    }

    robot.currentStatus = state.status;
    robot.latitude = state.latitude;
    robot.longitude = state.longitude;
    robot.speedMps = state.speedMps;
    robot.headingDeg = state.headingDeg;
    return true;
  }

  // 진행 중인 가상 주행을 초기화하되 현재 좌표와 유형별 제원은 유지합니다.
  function resetRuntimeStates() {
    robots.forEach(function (robot) {
      robot.currentStatus = "IDLE";
      robot.speedMps = 0;
    });
  }

  // 유형별 가상 제원을 검증하고 이미 생성된 로봇까지 함께 갱신합니다.
  function setTypeSpecifications(type, specification) {
    if (!ROBOT_TYPES[type]) {
      return false;
    }

    const positiveFields = [
      "maxSpeedMps",
      "accelerationMps2",
      "decelerationMps2",
      "turnRateDegPerSec",
      "minimumTurnRadiusMeters",
    ];
    if (
      positiveFields.some(function (field) {
        return !Number.isFinite(specification[field]) || specification[field] <= 0;
      }) ||
      typeof specification.canRotateInPlace !== "boolean"
    ) {
      return false;
    }

    typeSpecifications[type] = {
      maxSpeedMps: specification.maxSpeedMps,
      accelerationMps2: specification.accelerationMps2,
      decelerationMps2: specification.decelerationMps2,
      turnRateDegPerSec: specification.turnRateDegPerSec,
      minimumTurnRadiusMeters: specification.minimumTurnRadiusMeters,
      canRotateInPlace: specification.canRotateInPlace,
    };
    robots.forEach(function (robot) {
      if (robot.type === type) {
        applySpecification(robot, typeSpecifications[type]);
      }
    });
    return true;
  }

  // 입력 폼과 시험 계산에 사용할 방어적 복사본을 제공합니다.
  function getTypeSpecifications(type) {
    if (!ROBOT_TYPES[type]) {
      return null;
    }
    return Object.assign({}, typeSpecifications[type]);
  }

  // 전체 실험 데이터를 초기화할 때 로봇 목록과 ID 순번을 복원합니다.
  function resetAll() {
    robots.clear();
    robotsByStation.clear();
    nextRobotNumber = 1;
  }

  function getSummary() {
    const summary = { A: 0, B: 0, C: 0, total: robots.size, capacity: 0 };
    robots.forEach(function (robot) {
      summary[robot.type] += 1;
      summary.capacity += robot.capacity;
    });
    return summary;
  }

  // Station 모듈이 사용할 로봇 유형 정보와 생성·집계 함수를 공개합니다.
  window.RescueSimRobots = {
    types: ROBOT_TYPES,
    motionDefaults: VIRTUAL_MOTION_DEFAULTS,
    maxRobots: MAX_ROBOTS,
    syncStationRobots: syncStationRobots,
    removeStationRobots: removeStationRobots,
    getStationRobots: getStationRobots,
    getAllRobots: getAllRobots,
    restoreRobots: restoreRobots,
    updateRuntimeState: updateRuntimeState,
    resetRuntimeStates: resetRuntimeStates,
    setTypeSpecifications: setTypeSpecifications,
    getTypeSpecifications: getTypeSpecifications,
    resetAll: resetAll,
    getSummary: getSummary,
  };
})();
