"use strict";

(function () {
  // 기본값은 설명용 중립값이며, 실제 의학 자료를 뜻하지 않습니다.
  const DEFAULT_PROBABILITY_PERCENT = Object.freeze({
    red: 50,
    yellow: 80,
    green: 95,
    black: 0,
    white: 50,
  });
  const probabilities = { red: 0.5, yellow: 0.8, green: 0.95, black: 0, white: 0.5 };
  const probabilityForm = document.getElementById("survival-probability-form");
  const probabilityStatus = document.getElementById("probability-status");
  const survivalTypes = [
    { key: "red", label: "Red" },
    { key: "yellow", label: "Yellow" },
    { key: "green", label: "Green" },
    { key: "black", label: "Black" },
    { key: "white", label: "White" },
  ];
  const editableProbabilityTypes = survivalTypes.filter((type) => type.key !== "black");
  const situationRadiusMeters = window.RescueSimSituations.radiusMeters;
  const situationAreaSquareMeters = Math.PI * situationRadiusMeters ** 2;

  // 한 Situation의 인원 비율, 면적, 밀집도와 가상 확률을 계산합니다.
  function calculateSituationMetrics(situation) {
    const total = survivalTypes.reduce((sum, type) => sum + situation.counts[type.key], 0);
    const composition = {};
    const configuredProbabilities = {};
    survivalTypes.forEach(function (type) {
      composition[type.key] = total === 0 ? 0 : situation.counts[type.key] / total;
      configuredProbabilities[type.key] = probabilities[type.key];
    });

    return {
      id: situation.id,
      counts: situation.counts,
      total: total,
      composition: composition,
      areaSquareMeters: situationAreaSquareMeters,
      densityPerSquareMeter: total / situationAreaSquareMeters,
      densityPerThousandSquareMeters: (total / situationAreaSquareMeters) * 1000,
      probabilities: configuredProbabilities,
    };
  }

  // 현재 적용된 Situation·Station·로봇에서 전체 자원 통계를 만듭니다.
  function getSnapshot() {
    const situations = window.RescueSimSituations.getAll();
    const stationSummary = window.RescueSimStations.getSummary();
    const casualtyTotals = Object.fromEntries(
      survivalTypes.map((type) => [type.key, 0]),
    );
    situations.forEach(function (situation) {
      survivalTypes.forEach(function (type) {
        casualtyTotals[type.key] += situation.counts[type.key];
      });
    });

    const totalCasualties = survivalTypes.reduce(
      (sum, type) => sum + casualtyTotals[type.key],
      0,
    );
    const confirmedCasualties =
      casualtyTotals.red + casualtyTotals.yellow + casualtyTotals.green + casualtyTotals.black;
    const unknownCasualties = casualtyTotals.white;
    const totalSituationArea = situations.length * situationAreaSquareMeters;
    const capacityRatio = totalCasualties === 0
      ? 0
      : (stationSummary.capacity / totalCasualties) * 100;

    return {
      situations: situations,
      situationCount: situations.length,
      casualtyTotals: casualtyTotals,
      totalCasualties: totalCasualties,
      confirmedCasualties: confirmedCasualties,
      unknownCasualties: unknownCasualties,
      confirmedRate: totalCasualties === 0 ? null : confirmedCasualties / totalCasualties,
      unknownRate: totalCasualties === 0 ? null : unknownCasualties / totalCasualties,
      totalDensityPerSquareMeter: totalSituationArea === 0
        ? null
        : totalCasualties / totalSituationArea,
      totalDensityPerThousandSquareMeters: totalSituationArea === 0
        ? null
        : (totalCasualties / totalSituationArea) * 1000,
      stationCount: stationSummary.stationCount,
      robotCounts: stationSummary.robotCounts,
      totalRobots: stationSummary.totalRobots,
      capacity: stationSummary.capacity,
      capacityRatio: capacityRatio,
      capacityDeficit: Math.max(0, totalCasualties - stationSummary.capacity),
    };
  }

  // Situation 카드에 색상별 비율과 가상 확률을 함께 표시합니다.
  function updateSituationDetails(snapshot) {
    snapshot.situations.forEach(function (situation) {
      const card = document.querySelector(`[data-situation-id="${situation.id}"]`);
      if (!card) {
        return;
      }

      const metrics = calculateSituationMetrics(situation);
      const colorRows = survivalTypes.map(function (type) {
        return (
          `<span class="situation-stat-${type.key}">${type.label} ${metrics.counts[type.key].toLocaleString()}명 ` +
          `(${(metrics.composition[type.key] * 100).toFixed(1)}%)</span>`
        );
      }).join("");
      const probabilityRows = survivalTypes.map(function (type) {
        return (
          `<span class="situation-stat-${type.key}">${type.label} ${(metrics.probabilities[type.key] * 100).toFixed(1)}%</span>`
        );
      }).join("");

      card.querySelector(".situation-statistics").innerHTML =
        `<div class="situation-stat-row">${colorRows}</div>` +
        `<div class="situation-stat-total">전체 ${metrics.total.toLocaleString()}명</div>` +
        `<div class="situation-stat-density">면적 ${metrics.areaSquareMeters.toFixed(2)}m² · ` +
        `${metrics.densityPerSquareMeter.toFixed(6)}명/m² · ` +
        `${metrics.densityPerThousandSquareMeters.toFixed(2)}명/1,000m²</div>` +
        `<div class="situation-stat-probability"><b>가상 생존확률</b>${probabilityRows}</div>`;
    });
  }

  // 상단 자원 패널에서 적용된 상황, 1회 용량, 부족 인원을 갱신합니다.
  function updateResourceSummary(snapshot) {
    document.getElementById("total-situations").textContent = snapshot.situationCount.toLocaleString();
    document.getElementById("capacity-total").textContent = snapshot.capacity.toLocaleString();
    document.getElementById("capacity-ratio").textContent = `${snapshot.capacityRatio.toFixed(1)}%`;
    document.getElementById("capacity-deficit").textContent = snapshot.capacityDeficit.toLocaleString();
  }

  // 계산 결과를 화면에 반영하고 그래프 모듈에 변경을 알립니다.
  function refresh() {
    const snapshot = getSnapshot();
    updateSituationDetails(snapshot);
    updateResourceSummary(snapshot);
    window.dispatchEvent(new Event("rescue-sim-analysis-updated"));
  }

  // Black은 0% 고정이며 나머지 네 가상 확률 입력을 검사합니다.
  function readProbabilityInputs() {
    const values = {};
    for (const type of editableProbabilityTypes) {
      const input = probabilityForm.elements.namedItem(type.key);
      const rawValue = input.value.trim();
      const value = Number(rawValue);
      if (rawValue === "" || !Number.isFinite(value) || value < 0 || value > 100) {
        return { error: `${type.label} 그룹 확률은 0~100% 사이의 숫자로 입력해 주세요.` };
      }
      values[type.key] = value;
    }
    return { values: values };
  }

  // 유효한 백분율을 0~1 값으로 변환해 Situation 통계와 그래프를 갱신합니다.
  function updateProbabilities() {
    const result = readProbabilityInputs();
    if (result.error) {
      probabilityStatus.textContent = result.error;
      probabilityStatus.dataset.state = "error";
      editableProbabilityTypes.forEach(function (type) {
        const input = probabilityForm.elements.namedItem(type.key);
        input.setAttribute("aria-invalid", input.value.trim() === "" ||
          !Number.isFinite(Number(input.value)) ||
          Number(input.value) < 0 ||
          Number(input.value) > 100 ? "true" : "false");
      });
      return;
    }

    editableProbabilityTypes.forEach(function (type) {
      probabilities[type.key] = result.values[type.key] / 100;
      probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
    });
    probabilityStatus.textContent = "가상 확률을 적용했습니다. 내부 값은 0~1 범위입니다.";
    probabilityStatus.dataset.state = "success";
    refresh();
  }

  // 사용자가 확인한 경우 Situation, Station, 로봇과 확률을 기본 상태로 초기화합니다.
  function resetExperiment() {
    if (!window.confirm("모든 Situation, Station, 로봇과 가상 확률 설정을 초기화할까요?")) {
      return;
    }

    window.RescueSimSituations.clearAll();
    window.RescueSimStations.clearAll();
    editableProbabilityTypes.forEach(function (type) {
      const defaultPercent = DEFAULT_PROBABILITY_PERCENT[type.key];
      probabilities[type.key] = defaultPercent / 100;
      probabilityForm.elements.namedItem(type.key).value = String(defaultPercent);
      probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
    });
    probabilityStatus.textContent = "기본 가상 확률을 적용했습니다. 내부 값은 0~1 범위입니다.";
    probabilityStatus.dataset.state = "";
    refresh();
    window.RescueSimMap.setStatus(
      "가상 실험 데이터를 초기화했습니다. 지도 중심과 분석 범위는 유지했습니다.",
      "success",
    );
  }

  // 그래프와 계산기에서 재사용할 읽기 전용 형태의 분석 API를 제공합니다.
  window.RescueSimAnalysis = {
    getSnapshot: getSnapshot,
    getProbabilities: function () {
      return Object.assign({}, probabilities);
    },
    setProbabilities: function (values) {
      for (const type of editableProbabilityTypes) {
        const value = values[type.key];
        if (!Number.isFinite(value) || value < 0 || value > 1) {
          return false;
        }
      }
      if (values.black !== 0) {
        return false;
      }
      editableProbabilityTypes.forEach(function (type) {
        probabilities[type.key] = values[type.key];
        probabilityForm.elements.namedItem(type.key).value =
          String(values[type.key] * 100);
        probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
      });
      probabilityStatus.textContent = "시나리오의 가상 확률을 적용했습니다.";
      probabilityStatus.dataset.state = "success";
      refresh();
      return true;
    },
    calculateSituationMetrics: calculateSituationMetrics,
    refresh: refresh,
  };

  probabilityForm.addEventListener("input", updateProbabilities);
  window.addEventListener("rescue-sim-data-changed", refresh);
  document.getElementById("reset-analysis").addEventListener("click", resetExperiment);
  refresh();
})();
