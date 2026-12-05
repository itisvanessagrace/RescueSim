"use strict";

(function () {
  const robotApi = window.RescueSimRobots;
  const kinematics = window.RescueSimKinematics;
  const robotVisuals = window.RescueSimRobotVisuals;
  const motionView = document.getElementById("motion-test-view");
  const motionForm = document.getElementById("motion-test-form");
  const motionStatus = document.getElementById("motion-status");
  const motionCanvas = document.getElementById("motion-canvas");
  const motionContext = motionCanvas.getContext("2d");
  const motionHistory = [];
  const velocitySamples = [];
  const scenarioLabels = {
    straight: "직선",
    curve: "곡선",
    turn90: "방향 전환",
    uturn: "U턴",
    inPlace: "제자리 회전",
  };
  let activeTrial = null;
  let animationFrameId = null;
  let motionState = "idle";
  let resultChart = null;
  let velocityChart = null;
  let lastVelocitySampleSeconds = -Infinity;
  let resizeObserver = null;

  // 제원 입력을 유한한 범위의 양수로 읽고 오류를 명시합니다.
  function readPositive(form, fieldName, label, minimum, maximum) {
    const input = form.elements.namedItem(fieldName);
    const rawValue = input.value.trim();
    const value = Number(rawValue);
    if (
      rawValue === "" ||
      !Number.isFinite(value) ||
      value < minimum ||
      value > maximum
    ) {
      return {
        error: `${label} 값은 ${minimum}~${maximum} 범위의 유한한 숫자로 입력해 주세요.`,
      };
    }
    return { value: value };
  }

  // 유형별 제원을 입력 카드에 표시합니다.
  function fillSpecificationForm(form) {
    const type = form.dataset.type;
    const specification = robotApi.getTypeSpecifications(type);
    form.elements.namedItem("maxSpeedMps").value = String(specification.maxSpeedMps);
    form.elements.namedItem("accelerationMps2").value = String(specification.accelerationMps2);
    form.elements.namedItem("decelerationMps2").value = String(specification.decelerationMps2);
    form.elements.namedItem("turnRateDegPerSec").value = String(specification.turnRateDegPerSec);
    form.elements.namedItem("minimumTurnRadiusMeters").value =
      String(specification.minimumTurnRadiusMeters);
    form.elements.namedItem("canRotateInPlace").checked =
      specification.canRotateInPlace;
  }

  // 유효한 제원만 현재 유형 설정과 해당 유형의 기존 로봇에 반영합니다.
  function applySpecification(form) {
    const type = form.dataset.type;
    const ranges = [
      ["maxSpeedMps", "최대 이동속도", 0.01, 100],
      ["accelerationMps2", "가속도", 0.01, 20],
      ["decelerationMps2", "감속도 크기", 0.01, 20],
      ["turnRateDegPerSec", "회전 각속도", 0.1, 360],
      ["minimumTurnRadiusMeters", "최소 회전반경", 0.05, 100],
    ];
    const specification = {};
    for (const [fieldName, label, minimum, maximum] of ranges) {
      const result = readPositive(form, fieldName, label, minimum, maximum);
      if (result.error) {
        showSpecificationMessage(form, result.error, "error");
        return;
      }
      specification[fieldName] = result.value;
    }
    specification.canRotateInPlace =
      form.elements.namedItem("canRotateInPlace").checked;

    const modelError = kinematics.validateSpecification(specification);
    if (modelError || !robotApi.setTypeSpecifications(type, specification)) {
      showSpecificationMessage(
        form,
        modelError || "로봇 제원을 적용하지 못했습니다.",
        "error",
      );
      return;
    }

    showSpecificationMessage(
      form,
      `${type === "A" ? "Type A" : `Type ${type}`} 제원과 기존 로봇을 갱신했습니다.`,
      "success",
    );
    window.dispatchEvent(new Event("rescue-sim-data-changed"));
    if (motionForm.elements.namedItem("robotType").value === type) {
      drawPreview();
    }
  }

  // 제원 카드에 성공·오류 상태를 표시합니다.
  function showSpecificationMessage(form, message, state) {
    const status = form.querySelector(".motion-spec-status");
    status.textContent = message;
    status.dataset.state = state;
  }

  // 시험 유형에 맞춰 사용 가능한 거리·각도·반경 입력을 갱신합니다.
  function updateScenarioInputs() {
    const scenario = motionForm.elements.namedItem("scenario").value;
    const distanceInput = motionForm.elements.namedItem("distanceMeters");
    const angleInput = motionForm.elements.namedItem("turnAngleDegrees");
    const radiusInput = motionForm.elements.namedItem("turnRadiusMeters");
    const defaultAngles = {
      straight: 0,
      curve: 90,
      turn90: 90,
      uturn: 180,
      inPlace: 90,
    };

    angleInput.value = String(defaultAngles[scenario]);
    distanceInput.disabled = scenario !== "straight";
    angleInput.disabled = scenario === "straight";
    radiusInput.disabled = scenario === "straight" || scenario === "inPlace";
    drawPreview();
  }

  // 폼에서 필요한 조건만 읽어 운동학 모듈의 계산 결과를 생성합니다.
  function readTrialConfiguration() {
    const type = motionForm.elements.namedItem("robotType").value;
    const scenario = motionForm.elements.namedItem("scenario").value;
    const specification = robotApi.getTypeSpecifications(type);
    const distanceResult = scenario === "straight"
      ? readPositive(motionForm, "distanceMeters", "직선 거리", 0, kinematics.maxDistanceMeters)
      : { value: 0 };
    if (distanceResult.error) {
      return distanceResult;
    }

    const angleResult = scenario === "straight"
      ? { value: 0 }
      : readPositive(motionForm, "turnAngleDegrees", "회전 각도", 0.01, kinematics.maxAngleDegrees);
    if (angleResult.error) {
      return angleResult;
    }

    const usesRadius = !["straight", "inPlace"].includes(scenario);
    const radiusResult = usesRadius
      ? readPositive(motionForm, "turnRadiusMeters", "회전반경", 0.01, kinematics.maxRadiusMeters)
      : { value: 0 };
    if (radiusResult.error) {
      return radiusResult;
    }

    const trial = kinematics.buildTrial(specification, scenario, {
      distanceMeters: distanceResult.value,
      turnAngleDegrees: angleResult.value,
      turnRadiusMeters: radiusResult.value,
    });
    if (trial.error) {
      return trial;
    }

    return {
      type: type,
      scenario: scenario,
      specification: specification,
      trial: trial,
    };
  }

  // 상태 알림을 화면에 표시하고 색상을 구분합니다.
  function setMotionStatus(message, state) {
    motionStatus.textContent = message;
    motionStatus.dataset.state = state || "";
  }

  // 시험 결과 통계와 진행 중인 속도 시계열을 Chart.js에 반영합니다.
  function renderCharts() {
    const chartStatus = document.getElementById("motion-chart-status");
    if (!window.Chart) {
      document.getElementById("motion-result-chart").hidden = true;
      document.getElementById("motion-velocity-chart").hidden = true;
      chartStatus.textContent =
        "Chart.js를 불러오지 못했습니다. 제원 계산과 주행 애니메이션은 계속 사용할 수 있습니다.";
      chartStatus.dataset.state = "error";
      return;
    }

    const resultLabels = motionHistory.map(function (entry) {
      return `${entry.typeLabel} · ${entry.scenarioLabel}`;
    });
    const resultData = {
      labels: resultLabels,
      datasets: [
        {
          label: "예상 소요시간 (s)",
          data: motionHistory.map((entry) => entry.expectedTimeSeconds),
          backgroundColor: "#6be0b2",
          borderRadius: 4,
        },
        {
          label: "시뮬레이션 경과시간 (s)",
          data: motionHistory.map((entry) => entry.elapsedSeconds),
          backgroundColor: "#62a7e8",
          borderRadius: 4,
        },
      ],
    };
    const timeChartOptions = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: "#c0cbcc", usePointStyle: true, boxWidth: 8 },
        },
      },
      scales: {
        x: {
          ticks: { color: "#c0cbcc", maxRotation: 45, minRotation: 0 },
          grid: { color: "rgba(130, 145, 151, 0.18)" },
        },
        y: {
          beginAtZero: true,
          ticks: { color: "#c0cbcc" },
          grid: { color: "rgba(130, 145, 151, 0.18)" },
          title: { display: true, text: "시간 (초)", color: "#c0cbcc" },
        },
      },
    };
    if (resultChart) {
      resultChart.data = resultData;
      resultChart.update("none");
    } else {
      resultChart = new window.Chart(
        document.getElementById("motion-result-chart"),
        { type: "bar", data: resultData, options: timeChartOptions },
      );
    }

    const selectedType = activeTrial
      ? activeTrial.type
      : motionForm.elements.namedItem("robotType").value;
    const velocityData = {
      datasets: [{
        label: `Type ${selectedType} 속도 (m/s)`,
        data: velocitySamples,
        borderColor: robotVisuals.get(selectedType).color,
        backgroundColor: `${robotVisuals.get(selectedType).color}33`,
        pointRadius: 0,
        borderWidth: 2,
        tension: 0.15,
        fill: false,
      }],
    };
    const velocityOptions = {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      parsing: false,
      plugins: {
        legend: {
          labels: { color: "#c0cbcc", usePointStyle: true, boxWidth: 8 },
        },
      },
      scales: {
        x: {
          type: "linear",
          min: 0,
          title: { display: true, text: "경과 시간 (초)", color: "#c0cbcc" },
          ticks: { color: "#c0cbcc" },
          grid: { color: "rgba(130, 145, 151, 0.18)" },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: "속도 (m/s)", color: "#c0cbcc" },
          ticks: { color: "#c0cbcc" },
          grid: { color: "rgba(130, 145, 151, 0.18)" },
        },
      },
    };
    if (velocityChart) {
      velocityChart.data = velocityData;
      velocityChart.options = velocityOptions;
      velocityChart.update("none");
    } else {
      velocityChart = new window.Chart(
        document.getElementById("motion-velocity-chart"),
        { type: "line", data: velocityData, options: velocityOptions },
      );
    }

    chartStatus.textContent = motionHistory.length === 0
      ? "완료된 시험이 없습니다. 시험을 마치면 유형별 결과가 기록됩니다."
      : `${motionHistory.length}개 완료 시험을 표시 중입니다. 측정값은 이 브라우저 세션에만 유지됩니다.`;
    chartStatus.dataset.state = "";
  }

  // 현재 시험의 거리·속도·각도·예상 및 경과 시간을 화면에 표시합니다.
  function updateReadout(sample, elapsedSeconds) {
    if (!activeTrial) {
      return;
    }
    document.getElementById("motion-distance").textContent =
      `${sample.distanceMeters.toFixed(2)} m`;
    document.getElementById("motion-current-speed").textContent =
      `${sample.speedMps.toFixed(2)} m/s`;
    document.getElementById("motion-max-speed").textContent =
      `${activeTrial.trial.configuredMaxSpeedMps.toFixed(2)} m/s`;
    document.getElementById("motion-effective-max-speed").textContent =
      `${activeTrial.trial.effectiveMaxSpeedMps.toFixed(2)} m/s`;
    document.getElementById("motion-angle").textContent =
      `${sample.turnAngleDegrees.toFixed(1)}°`;
    document.getElementById("motion-current-turn-rate").textContent =
      `${sample.angularRateDegPerSec.toFixed(1)}°/s`;
    document.getElementById("motion-expected-time").textContent =
      `${activeTrial.trial.expectedTimeSeconds.toFixed(2)} s`;
    document.getElementById("motion-elapsed-time").textContent =
      `${elapsedSeconds.toFixed(2)} s`;
  }

  // Canvas 크기에 맞춰 개략 경로와 현재 진행 위치·방향을 그립니다.
  function drawScene(trialRecord, sample) {
    const bounds = motionCanvas.getBoundingClientRect();
    const width = bounds.width;
    const height = bounds.height;
    if (width <= 0 || height <= 0) {
      return;
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.round(width * pixelRatio);
    const targetHeight = Math.round(height * pixelRatio);
    if (motionCanvas.width !== targetWidth || motionCanvas.height !== targetHeight) {
      motionCanvas.width = targetWidth;
      motionCanvas.height = targetHeight;
    }
    motionContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    motionContext.clearRect(0, 0, width, height);

    motionContext.strokeStyle = "rgba(117, 140, 146, 0.12)";
    motionContext.lineWidth = 1;
    for (let x = 20; x < width; x += 32) {
      motionContext.beginPath();
      motionContext.moveTo(x, 0);
      motionContext.lineTo(x, height);
      motionContext.stroke();
    }
    for (let y = 20; y < height; y += 32) {
      motionContext.beginPath();
      motionContext.moveTo(0, y);
      motionContext.lineTo(width, y);
      motionContext.stroke();
    }

    const scenario = trialRecord ? trialRecord.scenario :
      motionForm.elements.namedItem("scenario").value;
    const type = trialRecord ? trialRecord.type :
      motionForm.elements.namedItem("robotType").value;
    const progress = trialRecord && trialRecord.trial.expectedTimeSeconds > 0
      ? Math.min(1, (trialRecord.elapsedSeconds || 0) /
        trialRecord.trial.expectedTimeSeconds)
      : 0;
    const color = robotVisuals.get(type).color;
    let positionX;
    let positionY;
    let heading;

    if (scenario === "straight") {
      const startX = Math.min(58, width * 0.15);
      const endX = width - startX;
      const lineY = height * 0.55;
      motionContext.setLineDash([8, 7]);
      motionContext.strokeStyle = "rgba(107, 224, 178, 0.55)";
      motionContext.lineWidth = 3;
      motionContext.beginPath();
      motionContext.moveTo(startX, lineY);
      motionContext.lineTo(endX, lineY);
      motionContext.stroke();
      motionContext.setLineDash([]);
      positionX = startX + (endX - startX) * progress;
      positionY = lineY;
      heading = 0;
      drawEndpoint(startX, lineY, "#829197");
      drawEndpoint(endX, lineY, "#6be0b2");
    } else if (scenario === "inPlace") {
      positionX = width / 2;
      positionY = height * 0.55;
      const angle = trialRecord && sample
        ? sample.turnAngleDegrees
        : 0;
      heading = -Math.PI / 2 + angle * Math.PI / 180;
      motionContext.setLineDash([6, 6]);
      motionContext.strokeStyle = "rgba(107, 224, 178, 0.45)";
      motionContext.beginPath();
      motionContext.arc(positionX, positionY, Math.min(62, height * 0.22), 0, Math.PI * 2);
      motionContext.stroke();
      motionContext.setLineDash([]);
    } else {
      const centerX = width / 2;
      const centerY = height * 0.53;
      const radius = Math.max(25, Math.min(width * 0.25, height * 0.33));
      const angleDegrees = trialRecord
        ? trialRecord.trial.turnAngleDegrees
        : Number(motionForm.elements.namedItem("turnAngleDegrees").value) || 90;
      const angle = angleDegrees * Math.PI / 180;
      const startAngle = -Math.PI / 2;
      motionContext.setLineDash([8, 7]);
      motionContext.strokeStyle = "rgba(107, 224, 178, 0.55)";
      motionContext.lineWidth = 3;
      motionContext.beginPath();
      motionContext.arc(centerX, centerY, radius, startAngle, startAngle + angle);
      motionContext.stroke();
      motionContext.setLineDash([]);
      const currentAngle = startAngle + angle * progress;
      positionX = centerX + radius * Math.cos(currentAngle);
      positionY = centerY + radius * Math.sin(currentAngle);
      heading = currentAngle + Math.PI / 2;
      drawEndpoint(
        centerX + radius * Math.cos(startAngle),
        centerY + radius * Math.sin(startAngle),
        "#829197",
      );
      drawEndpoint(
        centerX + radius * Math.cos(startAngle + angle),
        centerY + radius * Math.sin(startAngle + angle),
        "#6be0b2",
      );
    }

    robotVisuals.drawTriangle(motionContext, positionX, positionY, heading, type);
    motionContext.fillStyle = "#a9b8ba";
    motionContext.font = '11px "DM Mono", monospace';
    motionContext.fillText(`TYPE ${type}`, 14, 20);
    motionContext.fillText(
      trialRecord && sample
        ? `${sample.speedMps.toFixed(2)} m/s · ${(trialRecord.elapsedSeconds || 0).toFixed(2)} s`
        : "READY",
      14,
      38,
    );
  }

  // Canvas 경로의 시작·끝 위치를 표시합니다.
  function drawEndpoint(x, y, color) {
    motionContext.beginPath();
    motionContext.arc(x, y, 4, 0, Math.PI * 2);
    motionContext.fillStyle = color;
    motionContext.fill();
  }

  // 선택된 입력을 미리보기 경로로 표시합니다.
  function drawPreview() {
    drawScene(null, null);
  }

  // 매 프레임 속도 프로필을 샘플링하고 Canvas·숫자·차트를 갱신합니다.
  function updateMotionFrame(timestamp) {
    if (motionState !== "running" || !activeTrial) {
      return;
    }
    const actualElapsedSeconds = Math.max(
      0,
      (timestamp - activeTrial.startTimestamp) / 1000,
    );
    const elapsedSeconds = Math.min(
      activeTrial.trial.expectedTimeSeconds,
      actualElapsedSeconds,
    );
    activeTrial.elapsedSeconds = actualElapsedSeconds;
    const sample = kinematics.sampleTrial(activeTrial.trial, elapsedSeconds);
    updateReadout(sample, actualElapsedSeconds);
    drawScene(activeTrial, sample);

    if (
      elapsedSeconds - lastVelocitySampleSeconds >= 0.15 ||
      elapsedSeconds >= activeTrial.trial.expectedTimeSeconds
    ) {
      velocitySamples.push({ x: elapsedSeconds, y: sample.speedMps });
      lastVelocitySampleSeconds = elapsedSeconds;
      renderCharts();
    }

    if (elapsedSeconds >= activeTrial.trial.expectedTimeSeconds) {
      completeTrial();
      return;
    }
    animationFrameId = window.requestAnimationFrame(updateMotionFrame);
  }

  // 시험 완료 시 결과를 기록하고 비교 그래프에 추가합니다.
  function completeTrial() {
    motionState = "completed";
    animationFrameId = null;
    document.getElementById("start-motion").disabled = false;
    document.getElementById("stop-motion").disabled = true;
    motionForm.querySelectorAll("input, select").forEach((input) => {
      input.disabled = false;
    });
    motionHistory.push({
      type: activeTrial.type,
      typeLabel: `Type ${activeTrial.type}`,
      scenario: activeTrial.scenario,
      scenarioLabel: scenarioLabels[activeTrial.scenario],
      distanceMeters: activeTrial.trial.distanceMeters,
      turnAngleDegrees: activeTrial.trial.turnAngleDegrees,
      expectedTimeSeconds: activeTrial.trial.expectedTimeSeconds,
      elapsedSeconds: activeTrial.elapsedSeconds,
    });
    setMotionStatus("시험이 완료되어 결과 기록에 추가했습니다.", "success");
    renderCharts();
    window.dispatchEvent(new Event("rescue-sim-motion-history-updated"));
  }

  // 신규 시험을 검증해 시작하거나 정지된 시험을 이어서 진행합니다.
  function startTrial() {
    if (motionState === "running") {
      return;
    }
    if (!activeTrial || motionState === "completed" || motionState === "idle") {
      const configuration = readTrialConfiguration();
      if (configuration.error) {
        setMotionStatus(configuration.error, "error");
        return;
      }
      activeTrial = {
        type: configuration.type,
        scenario: configuration.scenario,
        specification: configuration.specification,
        trial: configuration.trial,
        elapsedSeconds: 0,
        startTimestamp: 0,
      };
      velocitySamples.splice(0, velocitySamples.length);
      lastVelocitySampleSeconds = -Infinity;
      updateReadout(kinematics.sampleTrial(activeTrial.trial, 0), 0);
      renderCharts();
    }

    activeTrial.startTimestamp =
      performance.now() - activeTrial.elapsedSeconds * 1000;
    motionState = "running";
    document.getElementById("start-motion").disabled = true;
    document.getElementById("stop-motion").disabled = false;
    motionForm.querySelectorAll("input, select").forEach((input) => {
      input.disabled = true;
    });
    setMotionStatus("가상 주행 시험을 진행하고 있습니다.", "");
    if (activeTrial.trial.expectedTimeSeconds === 0) {
      activeTrial.elapsedSeconds = 0;
      const sample = kinematics.sampleTrial(activeTrial.trial, 0);
      velocitySamples.push({ x: 0, y: sample.speedMps });
      updateReadout(sample, 0);
      drawScene(activeTrial, sample);
      completeTrial();
      return;
    }
    animationFrameId = window.requestAnimationFrame(updateMotionFrame);
  }

  // 시험을 일시 정지하고 진행 위치와 경과 시간을 보존합니다.
  function stopTrial() {
    if (motionState !== "running") {
      return;
    }
    motionState = "stopped";
    if (animationFrameId !== null) {
      window.cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    document.getElementById("start-motion").disabled = false;
    document.getElementById("stop-motion").disabled = true;
    setMotionStatus("시험을 정지했습니다. 시작 버튼으로 이어서 진행할 수 있습니다.", "");
  }

  // 현재 시험을 초기화하고 결과 이력은 유지합니다.
  function resetTrial() {
    if (animationFrameId !== null) {
      window.cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    activeTrial = null;
    motionState = "idle";
    velocitySamples.splice(0, velocitySamples.length);
    lastVelocitySampleSeconds = -Infinity;
    document.getElementById("start-motion").disabled = false;
    document.getElementById("stop-motion").disabled = true;
    motionForm.querySelectorAll("input, select").forEach((input) => {
      input.disabled = false;
    });
    [
      ["motion-distance", "0.00 m"],
      ["motion-current-speed", "0.00 m/s"],
      ["motion-max-speed", "0.00 m/s"],
      ["motion-effective-max-speed", "0.00 m/s"],
      ["motion-angle", "0.0°"],
      ["motion-current-turn-rate", "0.0°/s"],
      ["motion-expected-time", "0.00 s"],
      ["motion-elapsed-time", "0.00 s"],
    ].forEach(([id, value]) => {
      document.getElementById(id).textContent = value;
    });
    setMotionStatus("현재 시험을 초기화했습니다. 완료된 결과 기록은 유지됩니다.", "");
    drawPreview();
    renderCharts();
  }

  // 완료 이력을 지우고 유형별 비교 그래프를 초기화합니다.
  function clearHistory() {
    motionHistory.splice(0, motionHistory.length);
    renderCharts();
    window.dispatchEvent(new Event("rescue-sim-motion-history-updated"));
  }

  // 저장된 완료 시험 이력을 유효성 검사 후 결과 그래프에 복원합니다.
  function replaceHistory(records) {
    const valid = Array.isArray(records) && records.every(function (entry) {
      return entry &&
        ["A", "B", "C"].includes(entry.type) &&
        typeof entry.typeLabel === "string" &&
        typeof entry.scenarioLabel === "string" &&
        ["straight", "curve", "turn90", "uturn", "inPlace"].includes(entry.scenario) &&
        ["distanceMeters", "turnAngleDegrees", "expectedTimeSeconds", "elapsedSeconds"]
          .every((field) => Number.isFinite(entry[field]) && entry[field] >= 0);
    });
    if (!valid) {
      return false;
    }
    motionHistory.splice(0, motionHistory.length, ...records.map((entry) =>
      Object.assign({}, entry),
    ));
    renderCharts();
    window.dispatchEvent(new Event("rescue-sim-motion-history-updated"));
    return true;
  }

  // 차트와 Canvas가 탭·뷰포트 크기에 맞게 다시 렌더링되도록 예약합니다.
  function resizeCharts() {
    if (resultChart) {
      resultChart.resize();
    }
    if (velocityChart) {
      velocityChart.resize();
    }
    drawPreview();
  }

  // 제원 폼, 시험 제어, 탭 및 반응형 차트 관찰기를 연결합니다.
  document.querySelectorAll(".motion-spec-card").forEach(function (form) {
    fillSpecificationForm(form);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      applySpecification(form);
    });
  });

  updateScenarioInputs();
  motionForm.elements.namedItem("scenario").addEventListener(
    "change",
    updateScenarioInputs,
  );
  motionForm.elements.namedItem("robotType").addEventListener("change", function () {
    drawPreview();
    renderCharts();
  });
  motionForm.addEventListener("input", drawPreview);
  document.getElementById("start-motion").addEventListener("click", startTrial);
  document.getElementById("stop-motion").addEventListener("click", stopTrial);
  document.getElementById("reset-motion").addEventListener("click", resetTrial);
  document.getElementById("clear-motion-history").addEventListener("click", clearHistory);
  window.addEventListener("resize", resizeCharts);
  if ("ResizeObserver" in window) {
    resizeObserver = new ResizeObserver(resizeCharts);
    resizeObserver.observe(document.querySelector(".motion-chart-grid"));
    resizeObserver.observe(document.querySelector(".motion-canvas-wrap"));
  }

  // 브라우저 검증과 결과 확인을 위한 읽기 전용 시험 요약 API입니다.
  window.RescueSimMotionTest = {
    getHistory: function () {
      return motionHistory.map((entry) => Object.assign({}, entry));
    },
    replaceHistory: replaceHistory,
    reset: resetTrial,
    refreshSpecifications: function () {
      document.querySelectorAll(".motion-spec-card").forEach(fillSpecificationForm);
      drawPreview();
    },
    getConfiguration: function () {
      return {
        type: motionForm.elements.namedItem("robotType").value,
        scenario: motionForm.elements.namedItem("scenario").value,
        distanceMeters: motionForm.elements.namedItem("distanceMeters").value,
        turnAngleDegrees: motionForm.elements.namedItem("turnAngleDegrees").value,
        turnRadiusMeters: motionForm.elements.namedItem("turnRadiusMeters").value,
      };
    },
    setConfiguration: function (configuration) {
      if (motionState === "running" || !configuration ||
        !["A", "B", "C"].includes(configuration.type) ||
        !["straight", "curve", "turn90", "uturn", "inPlace"].includes(configuration.scenario)) {
        return false;
      }
      motionForm.elements.namedItem("robotType").value = configuration.type;
      motionForm.elements.namedItem("scenario").value = configuration.scenario;
      updateScenarioInputs();
      ["distanceMeters", "turnAngleDegrees", "turnRadiusMeters"].forEach(function (field) {
        motionForm.elements.namedItem(field).value = String(configuration[field]);
      });
      drawPreview();
      renderCharts();
      return true;
    },
    resize: resizeCharts,
    getState: function () {
      return motionState;
    },
    getActiveTrial: function () {
      if (!activeTrial) {
        return null;
      }
      return {
        type: activeTrial.type,
        scenario: activeTrial.scenario,
        distanceMeters: activeTrial.trial.distanceMeters,
        turnAngleDegrees: activeTrial.trial.turnAngleDegrees,
        expectedTimeSeconds: activeTrial.trial.expectedTimeSeconds,
        elapsedSeconds: activeTrial.elapsedSeconds,
      };
    },
  };

  drawPreview();
  renderCharts();
})();
