"use strict";

(function () {
  const charts = {};
  const chartInputs = new Map();
  let renderedResult = null;
  const resultCharts = {};
  const chartStatus = document.getElementById("chart-status");
  const robotVisuals = window.RescueSimRobotVisuals;
  const groupColors = {
    red: "#ff625f",
    yellow: "#f4c84e",
    green: "#56d69a",
    black: "#050709",
    white: "#f5f8f8",
  };
  const robotColors = {
    A: robotVisuals.get("A").color,
    B: robotVisuals.get("B").color,
    C: robotVisuals.get("C").color,
  };
  const textColor = "#c0cbcc";
  const gridColor = "rgba(130, 145, 151, 0.18)";
  let resizeTimer = null;

  // 화면이나 차트 그리드 폭이 바뀐 뒤 캔버스 크기를 다시 측정합니다.
  function scheduleChartResize() {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(function () {
      Object.keys(charts).forEach(function (key) {
        charts[key].resize();
      });
      Object.keys(resultCharts).forEach(function (key) {
        resultCharts[key].resize();
      });
    }, 120);
  }

  // 기존 차트 인스턴스를 재사용해 새 분석 결과를 반영합니다.
  function renderChart(key, canvasId, type, data, options) {
    const canvas = document.getElementById(canvasId);
    if (!window.Chart) {
      canvas.hidden = true;
      chartStatus.textContent = "Chart.js를 불러오지 못했습니다. 인터넷 연결을 확인하세요. 계산과 통계는 계속 사용할 수 있습니다.";
      chartStatus.dataset.state = "error";
      return;
    }

    canvas.hidden = false;
    const signature = JSON.stringify([data, options]);
    if (chartInputs.get(key) === signature) {
      return;
    }
    if (charts[key]) {
      charts[key].data = data;
      charts[key].options = options;
      charts[key].update();
    } else {
      charts[key] = new window.Chart(canvas, {
        type: type,
        data: data,
        options: options,
      });
    }
    chartInputs.set(key, signature);
  }

  function axisOptions(yTitle) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: textColor, usePointStyle: true, boxWidth: 8 },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor },
          grid: { color: gridColor },
        },
        y: {
          beginAtZero: true,
          ticks: { color: textColor, precision: 0 },
          grid: { color: gridColor },
          title: { display: true, text: yTitle, color: textColor },
        },
      },
    };
  }

  // 적용된 Situation·부상자·로봇 수용 통계를 다섯 개 그래프에 연결합니다.
  function updateCharts() {
    const snapshot = window.RescueSimAnalysis.getSnapshot();
    const metrics = snapshot.situations.map(window.RescueSimAnalysis.calculateSituationMetrics);
    const labels = metrics.map(item => item.id);
    const totals = metrics.map(item => item.total);

    for (const [id, field, label, unit, upperLimit] of [
      ["expectation", "expectedSurvivors", "가상 기대 생존자", "명"],
      ["survival", "averageSurvivalPercent", "평균 가상 생존확률", "%", 100],
      ["density", "densityPerThousandSquareMeters", "가상 부상자 밀집도", "명/1,000m²"],
    ]) {
      const options = axisOptions(unit);
      if (upperLimit) {
        options.scales.y.max = upperLimit;
      }
      renderChart(id, `situation-${id}-chart`, "bar", {
        labels,
        datasets: [{ label, data: metrics.map(item => item[field]), backgroundColor: "#6be0b2" }],
      }, options);
    }

    renderChart(
      "situationTotals",
      "situation-total-chart",
      "bar",
      {
        labels: labels,
        datasets: [{
          label: "가상 부상자 (명)",
          data: totals,
          backgroundColor: "#6be0b2",
          borderRadius: 4,
        }],
      },
      axisOptions("인원 (명)"),
    );

    const stackedOptions = axisOptions("인원 (명)");
    stackedOptions.scales.x.stacked = true;
    stackedOptions.scales.y.stacked = true;
    renderChart(
      "situationComposition",
      "situation-composition-chart",
      "bar",
      {
        labels: labels,
        datasets: [
          { label: "Red", data: snapshot.situations.map((item) => item.counts.red), backgroundColor: groupColors.red },
          { label: "Yellow", data: snapshot.situations.map((item) => item.counts.yellow), backgroundColor: groupColors.yellow },
          { label: "Green", data: snapshot.situations.map((item) => item.counts.green), backgroundColor: groupColors.green },
          { label: "Black", data: snapshot.situations.map((item) => item.counts.black), backgroundColor: groupColors.black, borderColor: "#f5f8f8", borderWidth: 1 },
          { label: "White", data: snapshot.situations.map((item) => item.counts.white), backgroundColor: groupColors.white, borderColor: "#172127", borderWidth: 1 },
        ],
      },
      stackedOptions,
    );

    renderChart(
      "casualtyComposition",
      "casualty-composition-chart",
      "pie",
      {
        labels: ["Red", "Yellow", "Green", "Black", "White"],
        datasets: [{
          data: [
            snapshot.casualtyTotals.red,
            snapshot.casualtyTotals.yellow,
            snapshot.casualtyTotals.green,
            snapshot.casualtyTotals.black,
            snapshot.casualtyTotals.white,
          ],
          backgroundColor: [
            groupColors.red,
            groupColors.yellow,
            groupColors.green,
            groupColors.black,
            groupColors.white,
          ],
          hoverOffset: 6,
          borderColor: ["#11191e", "#11191e", "#11191e", "#f5f8f8", "#172127"],
          borderWidth: 2,
        }],
      },
      {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: textColor, usePointStyle: true, boxWidth: 8 },
          },
        },
      },
    );

    renderChart(
      "robotTypes",
      "robot-type-chart",
      "bar",
      {
        labels: ["Type A", "Type B", "Type C"],
        datasets: [{
          label: "가상 로봇 (대)",
          data: [
            snapshot.robotCounts.A,
            snapshot.robotCounts.B,
            snapshot.robotCounts.C,
          ],
          backgroundColor: ["#6eace8", "#4b8dcc", "#326da5"],
          borderRadius: 4,
        }],
      },
      axisOptions("로봇 (대)"),
    );

    renderChart(
      "capacityComparison",
      "capacity-comparison-chart",
      "bar",
      {
        labels: ["전체 분석 범위"],
        datasets: [
          {
            label: "전체 가상 부상자 (명)",
            data: [snapshot.totalCasualties],
            backgroundColor: "#f4c84e",
            borderRadius: 4,
          },
          {
            label: "가상 1회 최대 수용 능력 (명)",
            data: [snapshot.capacity],
            backgroundColor: "#6be0b2",
            borderRadius: 4,
          },
        ],
      },
      axisOptions("인원 (명)"),
    );

    if (!window.Chart) {
      chartStatus.textContent = "Chart.js를 불러오지 못했습니다. 인터넷 연결을 확인하세요. 계산과 통계는 계속 사용할 수 있습니다.";
      chartStatus.dataset.state = "error";
    } else {
      chartStatus.textContent = snapshot.situationCount === 0
        ? "그래프를 보려면 Situation과 Station을 적용하세요. 수용 능력은 실제 후송 완료 인원이 아닙니다."
        : "적용된 가상 데이터 기준 그래프입니다. 수용 능력은 실제 후송 완료 인원이 아닙니다.";
      chartStatus.dataset.state = "";
    }
  }

  // 저장된 실험 스냅샷과 실제 기록 시계열만 Results 그래프에 표시합니다.
  function updateResultCharts() {
    const status = document.getElementById("results-chart-status");
    const canvases = [
      "result-classification-chart",
      "result-status-ratio-chart",
      "result-capacity-chart",
      "result-station-robots-chart",
      "result-completion-chart",
      "result-velocity-chart",
    ];
    if (!window.RescueSimResults) {
      canvases.forEach((id) => { document.getElementById(id).hidden = true; });
      status.textContent = "실험 실행 전에는 저장된 결과 그래프가 없습니다.";
      status.dataset.state = "";
      return;
    }
    const latest = window.RescueSimResults.getLatest();
    if (!latest) {
      renderedResult = null;
      canvases.forEach((id) => { document.getElementById(id).hidden = true; });
      status.textContent = "실험 실행 전에는 저장된 결과 그래프가 없습니다.";
      status.dataset.state = "";
      return;
    }

    if (!window.Chart) {
      canvases.forEach((id) => { document.getElementById(id).hidden = true; });
      status.textContent = "Chart.js를 불러오지 못했습니다. 저장된 수치와 표는 계속 확인할 수 있습니다.";
      status.dataset.state = "error";
      return;
    }
    if (renderedResult === latest) {
      return;
    }
    canvases.forEach((id) => { document.getElementById(id).hidden = false; });

    const analysis = latest.inputSnapshot.analysis;
    const counts = analysis.casualtyTotals;
    const stations = latest.inputSnapshot.stations || [];
    const total = analysis.totalCasualties;
    const confirmed = analysis.confirmedCasualties;
    const unknown = analysis.unknownCasualties;
    const timeline = latest.virtualTimeline || [];
    const commonOptions = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: textColor, usePointStyle: true, boxWidth: 8 },
        },
      },
    };
    const resultDefinitions = [
      {
        key: "classification",
        id: "result-classification-chart",
        type: "doughnut",
        data: {
          labels: ["Red", "Yellow", "Green", "Black", "White"],
          datasets: [{
            data: [counts.red, counts.yellow, counts.green, counts.black, counts.white],
            backgroundColor: [
              groupColors.red, groupColors.yellow, groupColors.green,
              groupColors.black, groupColors.white,
            ],
            borderColor: ["#11191e", "#11191e", "#11191e", "#f5f8f8", "#172127"],
            borderWidth: 2,
          }],
        },
      },
      {
        key: "statusRatio",
        id: "result-status-ratio-chart",
        type: "doughnut",
        data: {
          labels: ["상태 확인 (Black 포함)", "상태 미확인 (White)"],
          datasets: [{
            data: total === 0 ? [0, 0] : [confirmed, unknown],
            backgroundColor: ["#6be0b2", "#f5f8f8"],
            borderColor: ["#11191e", "#172127"],
            borderWidth: 2,
          }],
        },
      },
      {
        key: "capacity",
        id: "result-capacity-chart",
        type: "bar",
        data: {
          labels: ["저장된 실험 입력"],
          datasets: [
            {
              label: "전체 가상 사상자 (명)",
              data: [total],
              backgroundColor: "#f4c84e",
              borderRadius: 4,
            },
            {
              label: "가상 1회 최대 수용 능력 (명)",
              data: [latest.capacity],
              backgroundColor: "#6be0b2",
              borderRadius: 4,
            },
          ],
        },
      },
      {
        key: "stationRobots",
        id: "result-station-robots-chart",
        type: "bar",
        data: {
          labels: stations.map((station) => `${station.id} · ${station.name || station.id}`),
          datasets: [
            {
              label: "Type A",
              data: stations.map((station) => station.counts.A),
              backgroundColor: robotColors.A,
              borderRadius: 4,
            },
            {
              label: "Type B",
              data: stations.map((station) => station.counts.B),
              backgroundColor: robotColors.B,
              borderRadius: 4,
            },
            {
              label: "Type C",
              data: stations.map((station) => station.counts.C),
              backgroundColor: robotColors.C,
              borderRadius: 4,
            },
          ],
        },
      },
      {
        key: "completion",
        id: "result-completion-chart",
        type: "line",
        data: {
          datasets: [{
            label: "실험 완료 로봇 (대)",
            data: timeline.map((sample) => ({
              x: sample.virtualElapsedSeconds,
              y: sample.completedRobotCount,
            })),
            borderColor: "#6be0b2",
            backgroundColor: "rgba(107, 224, 178, 0.18)",
            pointRadius: 2,
            stepped: true,
          }],
        },
      },
      {
        key: "velocity",
        id: "result-velocity-chart",
        type: "line",
        data: {
          datasets: [{
            label: latest.mode === "fleet"
              ? "참여 로봇 평균 속도 (m/s)"
              : `${latest.selectedRobotId} 속도 (m/s)`,
            data: timeline.map((sample) => ({
              x: sample.virtualElapsedSeconds,
              y: sample.speedMps,
            })),
            borderColor: "#62a7e8",
            backgroundColor: "rgba(98, 167, 232, 0.18)",
            pointRadius: 0,
            borderWidth: 2,
          }],
        },
      },
    ];

    resultDefinitions.forEach(function (definition) {
      const options = Object.assign({}, commonOptions);
      if (definition.key === "completion" || definition.key === "velocity") {
        options.animation = false;
        options.parsing = false;
        options.scales = {
          x: {
            type: "linear",
            beginAtZero: true,
            title: { display: true, text: "가상 경과시간 (s)", color: textColor },
            ticks: { color: textColor },
            grid: { color: gridColor },
          },
          y: {
            beginAtZero: true,
            title: {
              display: true,
              text: definition.key === "completion" ? "완료 로봇 (대)" : "속도 (m/s)",
              color: textColor,
            },
            ticks: { color: textColor, precision: definition.key === "completion" ? 0 : undefined },
            grid: { color: gridColor },
          },
        };
        if (definition.key === "completion") {
          options.scales.y.max = Math.max(1, latest.totalRobotCount);
        }
      } else if (definition.key === "capacity") {
        options.scales = {
          x: { ticks: { color: textColor }, grid: { color: gridColor } },
          y: {
            beginAtZero: true,
            ticks: { color: textColor, precision: 0 },
            grid: { color: gridColor },
            title: { display: true, text: "인원 (명)", color: textColor },
          },
        };
      } else if (definition.key === "stationRobots") {
        options.plugins.legend.position = "bottom";
        options.scales = {
          x: {
            stacked: true,
            ticks: { color: textColor },
            grid: { color: gridColor },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            ticks: { color: textColor, precision: 0 },
            grid: { color: gridColor },
            title: { display: true, text: "로봇 보유 대수", color: textColor },
          },
        };
      } else {
        options.plugins.legend.position = "bottom";
      }

      const canvas = document.getElementById(definition.id);
      if (resultCharts[definition.key]) {
        resultCharts[definition.key].data = definition.data;
        resultCharts[definition.key].options = options;
        resultCharts[definition.key].update("none");
      } else {
        resultCharts[definition.key] = new window.Chart(canvas, {
          type: definition.type,
          data: definition.data,
          options: options,
        });
      }
    });
    renderedResult = latest;
    status.textContent = total === 0
      ? "분류 수치는 0명입니다. 상태 확인·미확인 비율은 계산 불가입니다."
      : `실험 ${latest.experimentId}의 입력 스냅샷 및 기록된 가상시간 시계열입니다.`;
    status.dataset.state = "";
  }

  window.addEventListener("rescue-sim-analysis-updated", updateCharts);
  window.addEventListener("rescue-sim-results-updated", updateResultCharts);
  window.addEventListener("rescue-sim-results-ready", updateResultCharts);
  window.addEventListener("rescue-sim-tab-changed", scheduleChartResize);
  window.addEventListener("resize", scheduleChartResize);
  window.RescueSimCharts = {
    resize: scheduleChartResize,
    refreshResults: updateResultCharts,
  };
  if ("ResizeObserver" in window) {
    const chartGridObserver = new ResizeObserver(scheduleChartResize);
    chartGridObserver.observe(document.querySelector(".chart-grid"));
    chartGridObserver.observe(document.querySelector(".results-chart-grid"));
  }
  updateCharts();
  updateResultCharts();
})();
