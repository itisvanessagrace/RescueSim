"use strict";

(function () {
  const canvas = document.getElementById("simulation-canvas");
  const context = canvas.getContext("2d");
  const canvasWrap = document.querySelector(".simulation-canvas-wrap");
  const kinematics = window.RescueSimKinematics;
  const robotVisuals = window.RescueSimRobotVisuals;
  const fleetControls = document.getElementById("simulation-fleet-controls");
  const fleetTypeControls = Array.from(
    document.querySelectorAll("[data-fleet-type-filter]"),
  );
  const fleetIdControl = document.getElementById("simulation-fleet-show-ids");
  const fleetPreviousButton = document.getElementById("simulation-fleet-previous-page");
  const fleetNextButton = document.getElementById("simulation-fleet-next-page");
  const fleetPageStatus = document.getElementById("simulation-fleet-page-status");
  const fleetTypeVisibility = { A: true, B: true, C: true };
  const fleetPageSize = 10;
  const statusLabels = {
    IDLE: "대기",
    MOVING: "이동 중",
    TURNING: "회전 중",
    ARRIVED: "도착",
    FINISHED: "실험 종료",
  };
  const statusColors = {
    IDLE: "#a9b8ba",
    MOVING: "#86d5f1",
    TURNING: "#86d5f1",
    ARRIVED: "#6be0b2",
    FINISHED: "#f4c84e",
  };
  let latestState = null;
  let latestPreview = null;
  let latestFleetState = null;
  let fleetPage = 0;
  const emptyFleet = [];
  let filteredFleetSource = null;
  let visibleRobots = [];
  let showFleetIds = true;

  // Canvas의 해상도를 화면 밀도에 맞추고 경로 배경을 그립니다.
  function prepareCanvas() {
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return null;
    }

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(bounds.width * ratio);
    const height = Math.round(bounds.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, bounds.width, bounds.height);
    context.fillStyle = "#0e1519";
    context.fillRect(0, 0, bounds.width, bounds.height);
    context.strokeStyle = "rgba(130, 145, 151, 0.13)";
    context.lineWidth = 1;
    context.beginPath();
    for (let x = 20; x < bounds.width; x += 32) {
      context.moveTo(x, 0);
      context.lineTo(x, bounds.height);
    }
    for (let y = 20; y < bounds.height; y += 32) {
      context.moveTo(0, y);
      context.lineTo(bounds.width, y);
    }
    context.stroke();
    return { width: bounds.width, height: bounds.height };
  }

  // 경로 시작·종료점과 유형별 삼각형 로봇을 그립니다.
  function drawEndpoint(x, y, color) {
    context.beginPath();
    context.arc(x, y, 5, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  }

  // 사용자가 고른 운동학 환경을 지도와 분리된 개략 경로로 애니메이션합니다.
  function draw(state, preview) {
    latestFleetState = null;
    latestState = state || null;
    latestPreview = preview || null;
    fleetControls.hidden = true;
    const bounds = prepareCanvas();
    if (!bounds) {
      return;
    }

    const { width, height } = bounds;
    const trial = state ? state.trial : preview && preview.trial;
    const robot = state ? state.robot : preview && preview.robot;
    const elapsed = state ? state.virtualElapsedSeconds : 0;
    const realElapsed = state ? state.realExecutionSeconds : 0;
    const status = state ? state.status : "IDLE";
    if (!trial || !robot) {
      context.fillStyle = "#a9b8ba";
      context.font = '12px "DM Sans", sans-serif';
      context.fillText(
        "로봇과 운동학 조건을 설정하면 가상 경로를 표시합니다.",
        18,
        Math.max(28, height / 2),
      );
      return;
    }

    const sample = kinematics.sampleTrial(trial, elapsed);
    const progress = trial.expectedTimeSeconds === 0
      ? (state ? 1 : 0)
      : Math.min(1, elapsed / trial.expectedTimeSeconds);
    let x;
    let y;
    let heading = 0;
    const lineY = height * 0.57;
    const startX = Math.min(55, width * 0.15);
    const endX = width - startX;

    context.setLineDash([8, 7]);
    context.strokeStyle = "rgba(107, 224, 178, 0.58)";
    context.lineWidth = 3;
    context.beginPath();
    if (trial.scenario === "straight") {
      context.moveTo(startX, lineY);
      context.lineTo(endX, lineY);
      x = startX + (endX - startX) * progress;
      y = lineY;
    } else if (trial.scenario === "inPlace") {
      const radius = Math.max(25, Math.min(54, height * 0.22));
      x = width / 2;
      y = lineY;
      context.arc(x, y, radius, 0, Math.PI * 2);
      heading = -Math.PI / 2 + sample.turnAngleDegrees * Math.PI / 180;
    } else {
      const centerX = width / 2;
      const centerY = height * 0.55;
      const radius = Math.max(24, Math.min(width * 0.24, height * 0.32));
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + trial.turnAngleDegrees * Math.PI / 180;
      const sampleProgress = trial.distanceMeters === 0
        ? progress
        : Math.min(1, sample.distanceMeters / trial.distanceMeters);
      const angle = startAngle + (endAngle - startAngle) * sampleProgress;
      context.arc(centerX, centerY, radius, startAngle, endAngle);
      x = centerX + radius * Math.cos(angle);
      y = centerY + radius * Math.sin(angle);
      heading = angle + Math.PI / 2;
      drawEndpoint(
        centerX + radius * Math.cos(startAngle),
        centerY + radius * Math.sin(startAngle),
        "#829197",
      );
      drawEndpoint(
        centerX + radius * Math.cos(endAngle),
        centerY + radius * Math.sin(endAngle),
        "#6be0b2",
      );
    }
    context.stroke();
    context.setLineDash([]);

    if (trial.scenario === "straight") {
      drawEndpoint(startX, lineY, "#829197");
      drawEndpoint(endX, lineY, "#6be0b2");
    }
    robotVisuals.drawTriangle(context, x, y, heading, robot.type);

    context.fillStyle = "#dce5e5";
    context.font = '11px "DM Mono", monospace';
    context.fillText(`${robot.id} · TYPE ${robot.type}`, 14, 20);
    context.fillStyle = "#a9b8ba";
    context.fillText(
      `${statusLabels[status] || status} · ${sample.speedMps.toFixed(2)} m/s`,
      14,
      38,
    );
    context.fillText(
      `가상 ${elapsed.toFixed(2)} s · 실제 ${realElapsed.toFixed(2)} s`,
      14,
      56,
    );
  }

  function drawFleet(state) {
    latestFleetState = state || null;
    latestState = null;
    latestPreview = null;
    fleetControls.hidden = false;
    const bounds = prepareCanvas();
    if (!bounds) {
      return;
    }

    const robots = state && Array.isArray(state.robots) ? state.robots : emptyFleet;
    if (robots.length === 0) {
      fleetPage = 0;
      fleetPreviousButton.disabled = true;
      fleetNextButton.disabled = true;
      fleetPageStatus.textContent = "표시 0대";
      context.fillStyle = "#a9b8ba";
      context.font = '12px "DM Sans", sans-serif';
      context.fillText("통합 실험에 참여할 로봇이 없습니다.", 18, Math.max(28, bounds.height / 2));
      return;
    }

    const width = bounds.width;
    const height = bounds.height;
    if (filteredFleetSource !== robots) {
      visibleRobots = robots.filter((robot) => fleetTypeVisibility[robot.type]);
      filteredFleetSource = robots;
    }
    const pageCount = Math.max(1, Math.ceil(visibleRobots.length / fleetPageSize));
    fleetPage = Math.min(fleetPage, pageCount - 1);
    const pageRobots = visibleRobots.slice(
      fleetPage * fleetPageSize,
      (fleetPage + 1) * fleetPageSize,
    );
    fleetPreviousButton.disabled = fleetPage === 0;
    fleetNextButton.disabled = fleetPage >= pageCount - 1;
    const pageStatus = visibleRobots.length > 0
      ? `${fleetPage + 1}/${pageCount} 페이지 · ${fleetPage * fleetPageSize + 1}–${fleetPage * fleetPageSize + pageRobots.length}/${visibleRobots.length}대`
      : "표시 0대";
    if (fleetPageStatus.textContent !== pageStatus) {
      fleetPageStatus.textContent = pageStatus;
    }

    const startX = Math.min(155, width * 0.34);
    const endX = Math.max(startX + 30, width - Math.min(125, width * 0.28));
    const top = 92;
    const bottom = height - 24;
    const laneGap = pageRobots.length > 1
      ? (bottom - top) / (pageRobots.length - 1)
      : 0;
    context.fillStyle = "#dce5e5";
    context.font = '11px "DM Mono", monospace';
    context.fillText(
      `Fleet ${robots.length.toLocaleString()}대 · 표시 ${visibleRobots.length.toLocaleString()}대 · 공통 가상 ${state.virtualElapsedSeconds.toFixed(2)} s`,
      14,
      20,
      Math.max(100, width - 28),
    );
    context.fillStyle = "#a9b8ba";
    context.fillText(
      `실제 실행 ${state.realExecutionSeconds.toFixed(2)} s · 페이지 ${fleetPage + 1}/${pageCount} · 화면은 GIS 경로가 아닌 가상 진행도`,
      14,
      39,
      Math.max(100, width - 28),
    );

    if (pageRobots.length === 0) {
      context.fillStyle = "#a9b8ba";
      context.font = '12px "DM Sans", sans-serif';
      context.fillText("선택한 유형의 로봇이 없습니다.", 18, Math.max(70, height / 2));
      return;
    }

    for (let lane = 0; lane < pageRobots.length; lane += 1) {
      const y = top + lane * laneGap;
      context.setLineDash([7, 6]);
      context.strokeStyle = "rgba(107, 224, 178, 0.42)";
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(startX, y);
      context.lineTo(endX, y);
      context.stroke();
      context.setLineDash([]);
      drawEndpoint(startX, y, "#829197");
      drawEndpoint(endX, y, "#6be0b2");
    }

    pageRobots.forEach(function (robot, index) {
      const y = top + index * laneGap;
      const duration = robot.expectedMotionSeconds ?? robot.expectedTimeSeconds;
      const progress = duration === 0 ? 1 : Math.min(1, robot.virtualElapsedSeconds / duration);
      const turnAngleDegrees = robot.turnAngleDegrees ??
        kinematics.sampleTrial(robot.trial, robot.virtualElapsedSeconds).turnAngleDegrees;
      const x = startX + (endX - startX) * progress;
      context.globalAlpha = robot.status === "ARRIVED" || robot.status === "FINISHED" ? 0.72 : 1;
      robotVisuals.drawTriangle(
        context,
        x,
        y,
        turnAngleDegrees * Math.PI / 180,
        robot.type,
      );
      context.globalAlpha = 1;
      context.fillStyle = statusColors[robot.status] || "#c0cbcc";
      context.font = '10px "DM Mono", monospace';
      context.fillText(
        `${showFleetIds ? `${robot.robotId ?? robot.id} · ` : ""}${robot.type} · ${statusLabels[robot.status] || robot.status}`,
        12,
        y - 10,
        Math.max(50, startX - 20),
      );
      context.fillStyle = "#c0cbcc";
      context.textAlign = "right";
      context.fillText(
        width < 390 ? `${(progress * 100).toFixed(0)}%` : `${robot.scenarioLabel} · ${(progress * 100).toFixed(0)}%`,
        width - 12,
        y - 10,
        Math.max(50, width - endX - 20),
      );
      context.textAlign = "left";
    });
  }

  function redrawLatestState() {
    if (latestFleetState) {
      drawFleet(latestFleetState);
    }
  }

  fleetTypeControls.forEach(function (control) {
    control.addEventListener("change", function () {
      fleetTypeVisibility[control.dataset.fleetTypeFilter] = control.checked;
      filteredFleetSource = null;
      fleetPage = 0;
      redrawLatestState();
    });
  });
  fleetIdControl.addEventListener("change", function () {
    showFleetIds = fleetIdControl.checked;
    redrawLatestState();
  });
  fleetPreviousButton.addEventListener("click", function () {
    fleetPage = Math.max(0, fleetPage - 1);
    redrawLatestState();
  });
  fleetNextButton.addEventListener("click", function () {
    fleetPage += 1;
    redrawLatestState();
  });

  window.addEventListener("resize", function () {
    if (latestFleetState) {
      drawFleet(latestFleetState);
    } else {
      draw(latestState, latestPreview);
    }
  });
  if ("ResizeObserver" in window) {
    new ResizeObserver(function () {
      if (latestFleetState) {
        drawFleet(latestFleetState);
      } else {
        draw(latestState, latestPreview);
      }
    }).observe(canvasWrap);
  }

  window.RescueSimSimulationView = {
    draw: draw,
    drawFleet: drawFleet,
  };
})();
