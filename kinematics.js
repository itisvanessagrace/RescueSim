"use strict";

(function () {
  const MAX_DISTANCE_METERS = 100000;
  const MAX_RADIUS_METERS = 10000;
  const MAX_ANGLE_DEGREES = 720;

  // 유형 제원에 필요한 양수 값과 제자리 회전 설정을 검증합니다.
  function validateSpecification(specification) {
    const positiveFields = [
      "maxSpeedMps",
      "accelerationMps2",
      "decelerationMps2",
      "turnRateDegPerSec",
      "minimumTurnRadiusMeters",
    ];
    for (const field of positiveFields) {
      if (!Number.isFinite(specification[field]) || specification[field] <= 0) {
        return `로봇 제원 ${field}은 유한한 양수여야 합니다.`;
      }
    }
    if (typeof specification.canRotateInPlace !== "boolean") {
      return "제자리 회전 가능 여부를 선택해 주세요.";
    }
    return "";
  }

  // 가속·등속·감속 구간으로 주행 거리와 예상 시간을 계산합니다.
  function calculateTravelProfile(distanceMeters, speedLimitMps, accelerationMps2, decelerationMps2) {
    if (distanceMeters === 0) {
      return {
        distanceMeters: 0,
        peakSpeedMps: 0,
        accelerationTimeSeconds: 0,
        cruiseTimeSeconds: 0,
        decelerationTimeSeconds: 0,
        accelerationDistanceMeters: 0,
        cruiseDistanceMeters: 0,
        expectedTimeSeconds: 0,
      };
    }

    const accelerationDistance = (speedLimitMps ** 2) / (2 * accelerationMps2);
    const decelerationDistance = (speedLimitMps ** 2) / (2 * decelerationMps2);
    let peakSpeed = speedLimitMps;
    let accelerationDistanceUsed = accelerationDistance;
    let decelerationDistanceUsed = decelerationDistance;
    let cruiseDistance = distanceMeters - accelerationDistance - decelerationDistance;

    if (cruiseDistance < 0) {
      peakSpeed = Math.sqrt(
        (2 * distanceMeters) /
          ((1 / accelerationMps2) + (1 / decelerationMps2)),
      );
      accelerationDistanceUsed = (peakSpeed ** 2) / (2 * accelerationMps2);
      decelerationDistanceUsed = (peakSpeed ** 2) / (2 * decelerationMps2);
      cruiseDistance = 0;
    }

    const accelerationTime = peakSpeed / accelerationMps2;
    const cruiseTime = cruiseDistance / peakSpeed;
    const decelerationTime = peakSpeed / decelerationMps2;
    return {
      distanceMeters: distanceMeters,
      peakSpeedMps: peakSpeed,
      accelerationTimeSeconds: accelerationTime,
      cruiseTimeSeconds: cruiseTime,
      decelerationTimeSeconds: decelerationTime,
      accelerationDistanceMeters: accelerationDistanceUsed,
      cruiseDistanceMeters: cruiseDistance,
      decelerationDistanceMeters: decelerationDistanceUsed,
      expectedTimeSeconds: accelerationTime + cruiseTime + decelerationTime,
    };
  }

  // 입력 형식에 맞춰 직선·원호·제자리 회전의 주행 조건을 구성합니다.
  function buildTrial(specification, scenario, values) {
    const specificationError = validateSpecification(specification);
    if (specificationError) {
      return { error: specificationError };
    }

    const validScenarios = ["straight", "curve", "turn90", "uturn", "inPlace"];
    if (!validScenarios.includes(scenario)) {
      return { error: "지원하지 않는 주행 시험 유형입니다." };
    }

    const distanceMeters = values.distanceMeters;
    const turnAngleDegrees = Math.abs(values.turnAngleDegrees);
    const requestedRadiusMeters = values.turnRadiusMeters;
    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters < 0 ||
      distanceMeters > MAX_DISTANCE_METERS
    ) {
      return { error: `주행 거리는 0~${MAX_DISTANCE_METERS.toLocaleString()}m 범위의 유한한 숫자여야 합니다.` };
    }
    if (
      !Number.isFinite(turnAngleDegrees) ||
      turnAngleDegrees < 0 ||
      turnAngleDegrees > MAX_ANGLE_DEGREES
    ) {
      return { error: `회전 각도는 0~${MAX_ANGLE_DEGREES}° 범위의 유한한 숫자여야 합니다.` };
    }

    if (scenario === "inPlace") {
      if (!specification.canRotateInPlace) {
        return {
          error: "이 유형은 현재 제자리 회전이 불가능하도록 설정되어 있습니다. 로봇 제원에서 허용하거나 다른 시험 유형을 선택하세요.",
        };
      }
      if (turnAngleDegrees === 0) {
        return { error: "제자리 회전 각도는 0°보다 커야 합니다." };
      }
      const expectedTimeSeconds =
        turnAngleDegrees / specification.turnRateDegPerSec;
      return {
        scenario: scenario,
        distanceMeters: 0,
        turnAngleDegrees: turnAngleDegrees,
        turnRadiusMeters: 0,
        configuredMaxSpeedMps: specification.maxSpeedMps,
        effectiveMaxSpeedMps: 0,
        angularRateDegPerSec: specification.turnRateDegPerSec,
        travelProfile: null,
        expectedTimeSeconds: expectedTimeSeconds,
      };
    }

    let movementDistanceMeters = distanceMeters;
    let effectiveMaxSpeedMps = specification.maxSpeedMps;
    let turnRadiusMeters = 0;
    let angle = 0;
    if (scenario !== "straight") {
      if (
        !Number.isFinite(requestedRadiusMeters) ||
        requestedRadiusMeters <= 0 ||
        requestedRadiusMeters > MAX_RADIUS_METERS
      ) {
        return { error: `회전반경은 0보다 크고 ${MAX_RADIUS_METERS.toLocaleString()}m 이하여야 합니다.` };
      }
      if (requestedRadiusMeters < specification.minimumTurnRadiusMeters) {
        return {
          error: `설정한 회전반경은 ${specification.minimumTurnRadiusMeters}m보다 작을 수 없습니다.`,
        };
      }
      if (turnAngleDegrees === 0) {
        return { error: "곡선 주행 및 방향 전환 각도는 0°보다 커야 합니다." };
      }

      turnRadiusMeters = requestedRadiusMeters;
      angle = (turnAngleDegrees * Math.PI) / 180;
      movementDistanceMeters = turnRadiusMeters * angle;
      const turnSpeedLimit =
        (specification.turnRateDegPerSec * Math.PI / 180) * turnRadiusMeters;
      effectiveMaxSpeedMps = Math.min(
        specification.maxSpeedMps,
        turnSpeedLimit,
      );
    }

    const travelProfile = calculateTravelProfile(
      movementDistanceMeters,
      effectiveMaxSpeedMps,
      specification.accelerationMps2,
      specification.decelerationMps2,
    );
    if (!Number.isFinite(travelProfile.expectedTimeSeconds)) {
      return { error: "입력값으로 계산한 예상 시간이 유효한 숫자 범위를 벗어났습니다." };
    }

    return {
      scenario: scenario,
      distanceMeters: movementDistanceMeters,
      turnAngleDegrees: scenario === "straight" ? 0 : turnAngleDegrees,
      turnRadiusMeters: turnRadiusMeters,
      configuredMaxSpeedMps: specification.maxSpeedMps,
      effectiveMaxSpeedMps: effectiveMaxSpeedMps,
      angularRateDegPerSec: specification.turnRateDegPerSec,
      travelProfile: travelProfile,
      expectedTimeSeconds: travelProfile.expectedTimeSeconds,
    };
  }

  // 경과 시간에 해당하는 이동 거리·속도·회전각을 삼각/사다리꼴 모델에서 구합니다.
  function sampleTrial(trial, elapsedSeconds) {
    const time = Math.max(0, Math.min(elapsedSeconds, trial.expectedTimeSeconds));
    if (trial.scenario === "inPlace") {
      return {
        distanceMeters: 0,
        speedMps: 0,
        turnAngleDegrees: Math.min(
          trial.turnAngleDegrees,
          time * trial.angularRateDegPerSec,
        ),
        angularRateDegPerSec:
          time < trial.expectedTimeSeconds ? trial.angularRateDegPerSec : 0,
      };
    }

    const profile = trial.travelProfile;
    if (profile.distanceMeters === 0 || profile.expectedTimeSeconds === 0) {
      return {
        distanceMeters: 0,
        speedMps: 0,
        turnAngleDegrees: 0,
        angularRateDegPerSec: 0,
      };
    }
    const accelerationEnd = profile.accelerationTimeSeconds;
    const cruiseEnd = accelerationEnd + profile.cruiseTimeSeconds;
    let distance = 0;
    let speed = 0;
    if (time <= accelerationEnd) {
      speed = profile.peakSpeedMps === 0 ? 0 : time *
        (profile.peakSpeedMps / profile.accelerationTimeSeconds);
      distance = 0.5 * (profile.peakSpeedMps / profile.accelerationTimeSeconds) *
        time ** 2;
    } else if (time <= cruiseEnd) {
      speed = profile.peakSpeedMps;
      distance = profile.accelerationDistanceMeters +
        speed * (time - accelerationEnd);
    } else {
      const decelerationElapsed = time - cruiseEnd;
      const deceleration = profile.decelerationTimeSeconds === 0
        ? 0
        : profile.peakSpeedMps / profile.decelerationTimeSeconds;
      speed = Math.max(0, profile.peakSpeedMps - deceleration * decelerationElapsed);
      distance = profile.accelerationDistanceMeters +
        profile.cruiseDistanceMeters +
        profile.peakSpeedMps * decelerationElapsed -
        0.5 * deceleration * decelerationElapsed ** 2;
    }
    distance = Math.min(trial.distanceMeters, Math.max(0, distance));
    const progress = trial.distanceMeters === 0 ? 1 : distance / trial.distanceMeters;
    return {
      distanceMeters: distance,
      speedMps: Math.max(0, speed),
      turnAngleDegrees: trial.turnAngleDegrees * progress,
      angularRateDegPerSec: trial.turnRadiusMeters > 0
        ? (speed / trial.turnRadiusMeters) * 180 / Math.PI
        : 0,
    };
  }

  // 시험 설정과 계산 함수를 다른 화면 모듈에서 재사용할 수 있도록 공개합니다.
  window.RescueSimKinematics = {
    maxDistanceMeters: MAX_DISTANCE_METERS,
    maxRadiusMeters: MAX_RADIUS_METERS,
    maxAngleDegrees: MAX_ANGLE_DEGREES,
    validateSpecification: validateSpecification,
    calculateTravelProfile: calculateTravelProfile,
    buildTrial: buildTrial,
    sampleTrial: sampleTrial,
  };
})();
